import "server-only";
import ExcelJS from "exceljs";
import { formatDate, isValidDate } from "@/lib/dates";
import { dueServiceType, UNSUPPORTED_TYPE, type DueServiceRow, type DueServiceType } from "@/lib/dueServiceUpload";
import { normalizeFrame } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import { serviceLabel } from "@/lib/rules";
import type { ServiceEntry, ServiceVehicle } from "@/lib/types";
import { nextDue, scheduleNextService } from "@/server/modules/serviceSync";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { date, RowError, text, type SheetRow } from "./excel";

/**
 * Bulk Due Service Update. planDueServices() only reads (used for the preview and
 * again when the user confirms); applyDueServices() completes each matched
 * service in its own transaction, so one bad row never affects another.
 */

/** Vehicles read / services saved at the same time. */
const PARALLEL = 10;

type TrackerVehicle = Pick<ServiceVehicle, "id" | "dealerId" | "branchId" | "frameNo" | "saleDate">;

export interface PlannedRow extends DueServiceRow {
  /** only rows that will update */
  match?: { vehicle: TrackerVehicle; entryId: string; serviceNo: number };
}

async function inParallel<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += PARALLEL) await Promise.all(items.slice(i, i + PARALLEL).map(fn));
}

type Match = { entry: ServiceEntry } | { skip: string; review?: boolean };

/** The one due service a row means. Never picks one of several. */
function findService(entries: ServiceEntry[], type: DueServiceType, serviceDate: string): Match {
  const all = entries.filter((e) => e.serviceType === type.category && (type.serviceNo === null || e.serviceNo === type.serviceNo));
  if (!all.length) return { skip: `No matching Due Service: this vehicle has no ${type.label} in Service Tracker.` };
  if (type.serviceNo !== null) {
    if (all.length > 1) return { skip: `More than one ${type.label} on this vehicle. Manual review needed.`, review: true };
    return all[0].completedDate ? { skip: `${type.label} is already completed on ${formatDate(all[0].completedDate)}; not changed.` } : { entry: all[0] };
  }
  // "Paid Service" without a number: only when a single one is still open
  const sameDay = all.find((e) => e.completedDate === serviceDate);
  if (sameDay) return { skip: `${serviceLabel(sameDay.serviceNo)} is already completed on ${formatDate(serviceDate)}; not changed.` };
  const open = all.filter((e) => !e.completedDate).sort((a, b) => a.serviceNo - b.serviceNo);
  if (!open.length) return { skip: `Every ${type.label} of this vehicle is already completed; not changed.` };
  if (open.length > 1)
    return {
      skip: `${open.length} due services match "${type.label}" (${open.map((e) => serviceLabel(e.serviceNo)).join(", ")}). Write the service number, e.g. ${serviceLabel(open[0].serviceNo)}. Manual review needed.`,
      review: true,
    };
  return { entry: open[0] };
}

export async function planDueServices(user: SessionUser, scope: { dealerId: string; branchId: string | null }, rows: SheetRow[]): Promise<PlannedRow[]> {
  const store = getStore();
  const where = scope.branchId ? { dealerId: scope.dealerId, branchId: scope.branchId } : { dealerId: scope.dealerId };
  const vehicles: TrackerVehicle[] = (await store.list("serviceVehicles", where, { fields: ["frameNo", "saleDate"] })).filter((v) => userCanSee(user, v));
  const byFrame = new Map<string, TrackerVehicle[]>();
  for (const v of vehicles) {
    const k = normalizeFrame(v.frameNo);
    if (k) byFrame.set(k, [...(byFrame.get(k) ?? []), v]);
  }

  // 1. each row on its own: required values and service type
  const checked = rows.map((r): { out: PlannedRow; type: DueServiceType | null } => {
    const frameNo = normalizeFrame(text(r.get("frameNo"), 60));
    const jobType = text(r.get("jobType"), 80);
    const out: PlannedRow = { row: r.row, frameNo, jobCardDate: text(r.get("jobCardDate"), 30), jobType, service: "", status: "Failed", reason: "" };
    try {
      const blank = [!frameNo && "Frame No", !out.jobCardDate && "Job Card Date", !jobType && "Job Type"].filter(Boolean);
      if (blank.length) throw new RowError(`${blank.join(", ")} ${blank.length > 1 ? "are" : "is"} blank.`);
      const type = dueServiceType(jobType);
      if (!type) throw new RowError(/\b(free|paid) service$/i.test(jobType) ? `${UNSUPPORTED_TYPE} "${jobType}" is not a service of the DMS schedule (1st-3rd Free Service, 4th onwards Paid Service).` : UNSUPPORTED_TYPE);
      out.jobCardDate = date(r.get("jobCardDate"), "Job Card Date", { required: true, notFuture: true });
      out.valid = true;
      return { out, type };
    } catch (e) {
      if (!(e instanceof RowError)) throw e;
      out.reason = e.message;
      return { out, type: null };
    }
  });

  // 2. the services of the vehicles in the file
  const needed = new Set<string>();
  for (const { out, type } of checked) {
    const found = type ? byFrame.get(out.frameNo) : undefined;
    if (found?.length === 1) needed.add(found[0].id);
  }
  const entriesOf = new Map<string, ServiceEntry[]>();
  await inParallel([...needed], async (id) => {
    entriesOf.set(id, await store.list("serviceEntries", { vehicleId: id }));
  });

  // the 7th, 8th, ... exist only after the one before is completed: rows of this file may complete them one after another
  for (const [id, entries] of entriesOf) {
    const rowsOf = checked.filter((c) => c.type && byFrame.get(c.out.frameNo)?.[0].id === id);
    const sale = vehicles.find((v) => v.id === id)?.saleDate ?? "";
    const asked = (no: number) => rowsOf.some((c) => c.type!.serviceNo === no && c.out.jobCardDate >= sale);
    let last = [...entries].sort((a, b) => b.serviceNo - a.serviceNo)[0];
    while (last && (last.completedDate || asked(last.serviceNo)) && asked(last.serviceNo + 1)) {
      last = { ...last, id: `${id}|${last.serviceNo + 1}`, serviceNo: last.serviceNo + 1, serviceType: "Paid", completedDate: "" };
      entries.push(last);
    }
  }

  // 3. match; rows of the same vehicle are independent, only exact repeats are dropped
  const firstRow = new Map<string, number>();
  const taken = new Map<string, PlannedRow>();
  for (const { out, type } of checked) {
    if (!type) continue;
    out.status = "Skipped";
    const key = `${out.frameNo}|${type.label}|${out.jobCardDate}`;
    const first = firstRow.get(key);
    if (first !== undefined) {
      out.duplicate = true;
      out.reason = `Duplicate of row ${first} (same frame, job type and date); processed only once.`;
      continue;
    }
    firstRow.set(key, out.row);
    const found = byFrame.get(out.frameNo) ?? [];
    if (!found.length) {
      out.reason = "Vehicle not found.";
      continue;
    }
    if (found.length > 1) {
      out.review = true;
      out.reason = `${found.length} Service Tracker vehicles have this frame number. Manual review needed.`;
      continue;
    }
    const vehicle = found[0];
    const m = findService(entriesOf.get(vehicle.id) ?? [], type, out.jobCardDate);
    if ("skip" in m) {
      out.reason = m.skip;
      out.review = m.review;
      continue;
    }
    out.service = serviceLabel(m.entry.serviceNo);
    if (vehicle.saleDate && out.jobCardDate < vehicle.saleDate) {
      out.status = "Failed";
      out.valid = false;
      out.reason = `Job Card Date is before the vehicle's sale date (${formatDate(vehicle.saleDate)}).`;
      continue;
    }
    const earlier = taken.get(m.entry.id);
    if (earlier) {
      out.reason = `Row ${earlier.row} already completes ${out.service} of this vehicle on ${formatDate(earlier.jobCardDate)}; not changed.`;
      continue;
    }
    taken.set(m.entry.id, out);
    out.status = "Updated";
    out.reason = `${out.service}: Completed, service date ${formatDate(out.jobCardDate)}.`;
    out.match = { vehicle, entryId: m.entry.id, serviceNo: m.entry.serviceNo };
  }
  return checked.map((c) => c.out);
}

/** Saves the rows planned as Updated; a row that cannot be saved is reported and changes nothing. */
export async function applyDueServices(user: SessionUser, planned: PlannedRow[], source: { fileName: string; batchId: string }): Promise<void> {
  const store = getStore();
  // services of one vehicle are saved one after another in service order, so each "next due" in the history is right
  const byVehicle = new Map<string, PlannedRow[]>();
  for (const r of planned) if (r.match) byVehicle.set(r.match.vehicle.id, [...(byVehicle.get(r.match.vehicle.id) ?? []), r]);
  await inParallel([...byVehicle.values()], async (list) => {
    for (const r of list.sort((a, b) => a.match!.serviceNo - b.match!.serviceNo)) {
      const { vehicle, serviceNo } = r.match!;
      try {
        const skip = await store.transaction(async (tx) => {
          const entries = await scheduleNextService(tx, vehicle, await tx.list("serviceEntries", { vehicleId: vehicle.id }));
          const entry = entries.find((e) => e.serviceNo === serviceNo);
          if (!entry) return "No matching Due Service: the service before it is not completed, or it was removed meanwhile.";
          if (entry.completedDate) return `${r.service} is already completed on ${formatDate(entry.completedDate)}; not changed.`;
          r.match!.entryId = entry.id;
          await tx.update("serviceEntries", entry.id, { completedDate: r.jobCardDate, updateSource: "Data Import / Migration" });
          const schedule = await scheduleNextService(tx, vehicle, await tx.list("serviceEntries", { vehicleId: vehicle.id }));
          await tx.create("serviceUpdates", {
            dealerId: vehicle.dealerId,
            branchId: vehicle.branchId,
            vehicleId: vehicle.id,
            serviceId: entry.id,
            serviceNo: entry.serviceNo,
            serviceName: serviceLabel(entry.serviceNo),
            status: "Completed",
            serviceDate: r.jobCardDate,
            sourceJobCardId: "",
            sourceJobCardNo: "",
            updateSource: "Data Import / Migration",
            servicingDealerId: "",
            servicingDealerCode: "",
            servicingDealerName: "",
            servicingBranchId: "",
            servicingBranchName: "",
            updatedBy: user.username,
            nextDueService: nextDue(schedule, entry.id),
            remarks: `Bulk Due Service Update: ${source.fileName}, Excel row ${r.row}, batch ${source.batchId}`,
          });
          return null;
        });
        if (skip) {
          r.status = "Skipped";
          r.reason = skip;
        }
      } catch (e) {
        console.error(e);
        r.status = "Failed";
        r.reason = "This row could not be saved; nothing was changed for it. Upload the file again: rows already updated are skipped.";
      }
    }
  });
}

/** Row outcomes for the audit log, e.g. "Failed - unsupported service type: rows 5-7, 12" (one audit entry per line). */
export function outcomeLines(rows: DueServiceRow[], max = 400): string[] {
  const kind = (r: DueServiceRow) => {
    if (r.status === "Updated") return "Updated";
    if (r.duplicate) return "Skipped - duplicate row";
    if (r.review) return "Skipped - needs manual review";
    if (r.reason.startsWith(UNSUPPORTED_TYPE)) return "Failed - unsupported service type";
    if (r.reason === "Vehicle not found.") return "Skipped - vehicle not found";
    return r.status === "Failed" ? "Failed - invalid value or not saved" : "Skipped - already completed or no matching service";
  };
  const groups = new Map<string, number[]>();
  for (const r of rows) groups.set(kind(r), [...(groups.get(kind(r)) ?? []), r.row]);
  const lines: string[] = [];
  for (const [k, nums] of groups) {
    let parts: string[] = [];
    for (let i = 0; i < nums.length; ) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      parts.push(i === j ? `${nums[i]}` : `${nums[i]}-${nums[j]}`);
      i = j + 1;
      if (parts.join(", ").length > max) {
        lines.push(`${k}: rows ${parts.join(", ")}`);
        parts = [];
      }
    }
    if (parts.length) lines.push(`${k}: rows ${parts.join(", ")}`);
  }
  return lines;
}

/** Row-wise report (base64 .xlsx) with the original Excel row numbers. */
export async function dueServiceReport(rows: DueServiceRow[], preview: boolean): Promise<string> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ADV DMS";
  const ws = wb.addWorksheet(preview ? "Preview" : "Result", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "Excel Row", key: "row", width: 12 },
    { header: "Frame No", key: "frameNo", width: 24 },
    { header: "Job Card Date", key: "jobCardDate", width: 16, style: { numFmt: "dd-mmm-yyyy" } },
    { header: "Job Type", key: "jobType", width: 24 },
    { header: "Due Service", key: "service", width: 20 },
    { header: "Result", key: "status", width: 14 },
    { header: "Reason", key: "reason", width: 80 },
  ];
  for (const r of rows) {
    ws.addRow({
      ...r,
      status: preview && r.status === "Updated" ? "Will update" : r.status,
      jobCardDate: isValidDate(r.jobCardDate) ? new Date(`${r.jobCardDate}T00:00:00Z`) : r.jobCardDate,
    });
  }
  ws.eachRow((row) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });
  });
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B2545" } };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 7 } };
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer).toString("base64");
}
