import "server-only";
import { formatDate, isValidDate } from "@/lib/dates";
import { normalizeFrame } from "@/lib/format";
import { LAST_SERVICE, serviceDueDates, serviceLabel, serviceType } from "@/lib/rules";
import type { SessionUser } from "@/lib/permissions";
import type { JobCard, ServiceEntry, ServiceVehicle } from "@/lib/types";
import { audit } from "@/server/audit";
import { getStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";
import type { DataStore } from "@/server/store/types";

/**
 * Service Tracker sync: when a job card reaches final Closed, the matching
 * scheduled service of the vehicle's ORIGINAL Service Tracker (any dealer) is
 * completed, with one Service Update History event. The tracker stays with its
 * owner; the servicing dealer appears only on that event. Nothing is created for
 * the servicing dealer, and unrelated jobs never touch the tracker.
 */

/** Scheduled service number of a job type: "2nd Free Service" -> 2, "5th Paid Service" -> 5; others none. */
export function scheduledServiceNo(jobType: string): number | null {
  const m = /^(\d+)(st|nd|rd|th) (Free|Paid) Service$/.exec(jobType.trim());
  return m ? Number(m[1]) : null;
}

export type SyncResult = "completed" | "already" | "not-scheduled" | "no-tracker" | "conflict" | "none";

async function findTracker(tx: DataStore, j: JobCard, global: boolean): Promise<ServiceVehicle[]> {
  // the source Vehicle Master link (Global Vehicle Lookup) points straight at the tracker
  if (j.masterVehicleId) {
    const byLink = await tx.list("serviceVehicles", { sourceVehicleId: j.masterVehicleId });
    if (byLink.length) return byLink;
  }
  const frame = normalizeFrame(j.frameNo ?? "");
  if (!frame) return [];
  const own = await tx.list("serviceVehicles", { dealerId: j.dealerId, frameNo: frame });
  if (own.length || !global) return own;
  const branches = await tx.list("branches");
  const all: ServiceVehicle[] = [];
  for (const b of branches) if (b.dealerId !== j.dealerId) all.push(...(await tx.list("serviceVehicles", { branchId: b.id, frameNo: frame })));
  return all;
}

type TrackerRef = Pick<ServiceVehicle, "id" | "dealerId" | "branchId" | "saleDate">;

/** Adds one scheduled service; its due window is always counted from the sale date. */
export function createServiceEntry(tx: DataStore, sv: TrackerRef, serviceNo: number): Promise<ServiceEntry> {
  return tx.create("serviceEntries", {
    dealerId: sv.dealerId,
    branchId: sv.branchId,
    vehicleId: sv.id,
    serviceNo,
    ...serviceDueDates(sv.saleDate, serviceNo),
    serviceType: serviceType(serviceNo),
    appointmentDate: "",
    completedDate: "",
    billAmount: 0,
    paymentStatus: "Pending",
    serviceInvoiceNo: "",
    serviceCenter: "",
    advisorName: "",
    remarks: "",
  });
}

/**
 * The schedule never ends: once the last service of a vehicle is completed, the
 * next paid one (7th, 8th, ...) is added. Call it after a completion, with the
 * vehicle's current services; returns them with the added one.
 */
export async function scheduleNextService(tx: DataStore, sv: TrackerRef, entries: ServiceEntry[]): Promise<ServiceEntry[]> {
  const no = missingServiceNo(sv, entries);
  return no ? [...entries, await createServiceEntry(tx, sv, no)] : entries;
}

/** Service number to add when the last scheduled service is completed, else 0. */
function missingServiceNo(sv: TrackerRef, entries: ServiceEntry[]): number {
  const last = [...entries].sort((a, b) => b.serviceNo - a.serviceNo)[0];
  return last?.completedDate && last.serviceNo < LAST_SERVICE && isValidDate(sv.saleDate) ? last.serviceNo + 1 : 0;
}

/** Vehicles caught up in one page load (the next load continues), and how many at the same time. */
const CATCH_UP_MAX = 200;
const CATCH_UP_PARALLEL = 20;
/** two lists of the same page share one catch-up per vehicle */
const catchingUp = new Map<string, Promise<CaughtUp>>();

interface CaughtUp {
  entries: ServiceEntry[];
  added: boolean;
}

async function catchUpOne(vehicleId: string): Promise<CaughtUp> {
  return getStore().transaction(async (tx) => {
    // read again inside the transaction: only a vehicle that still has no next service gets one
    const sv = await tx.get("serviceVehicles", vehicleId);
    if (!sv) return { entries: [], added: false };
    const entries = await tx.list("serviceEntries", { vehicleId });
    const after = await scheduleNextService(tx, sv, entries);
    return { entries: after, added: after.length > entries.length };
  });
}

/**
 * Vehicles whose last service was completed before the schedule went on after
 * the 6th: adds their next paid service, once. Existing services are never
 * changed. Returns the services the caller's list does not have yet (added now, or
 * just before by another list of the same page); a failure only leaves the list as it was.
 */
export async function catchUpSchedules(user: SessionUser, vehicles: ServiceVehicle[], entriesOf: (vehicleId: string) => ServiceEntry[]): Promise<ServiceEntry[]> {
  const behind = vehicles.filter((v) => missingServiceNo(v, entriesOf(v.id))).slice(0, CATCH_UP_MAX);
  const added: ServiceEntry[] = [];
  const byBranch = new Map<string, ServiceVehicle[]>();
  try {
    for (let i = 0; i < behind.length; i += CATCH_UP_PARALLEL) {
      await Promise.all(
        behind.slice(i, i + CATCH_UP_PARALLEL).map(async (v) => {
          const shared = catchingUp.get(v.id);
          const run = shared ?? catchUpOne(v.id).finally(() => catchingUp.delete(v.id));
          if (!shared) catchingUp.set(v.id, run);
          const result = await run;
          const known = new Set(entriesOf(v.id).map((e) => e.id));
          added.push(...result.entries.filter((e) => !known.has(e.id)));
          if (result.added && !shared) byBranch.set(v.branchId, [...(byBranch.get(v.branchId) ?? []), v]);
        }),
      );
    }
  } catch (e) {
    console.error(e);
  }
  for (const [branchId, list] of byBranch) {
    const frames = list.slice(0, 10).map((v) => v.frameNo).join(", ");
    await audit(user, "create", "service", "", `Next paid service scheduled automatically for ${list.length} vehicle(s): ${frames}${list.length > 10 ? ", ..." : ""}`, { dealerId: list[0].dealerId, branchId }).catch(console.error);
  }
  return added;
}

/** The next open service after `doneId` is completed, as text for the history entry. */
export function nextDue(entries: ServiceEntry[], doneId: string): string {
  const next = entries.filter((e) => e.id !== doneId && !e.completedDate).sort((a, b) => a.serviceNo - b.serviceNo)[0];
  return next ? `${serviceLabel(next.serviceNo)} (due ${formatDate(next.dueStartDate)} to ${formatDate(next.dueEndDate)})` : "No further service scheduled";
}

/**
 * Runs inside the job card's own transaction. Returns what happened; conflicts
 * and missing trackers are reported to the caller for the Super Admin audit log.
 */
export async function syncServiceTracker(tx: DataStore, j: JobCard, actor: string, opts: { global?: boolean } = {}): Promise<{ result: SyncResult; detail: string }> {
  if (j.status !== "Closed" || !j.closedDate) return { result: "none", detail: "" };
  const no = scheduledServiceNo(j.jobType);
  if (!no) return { result: "not-scheduled", detail: "" };
  const eventId = (trackerBranchId: string) => branchRecordId(trackerBranchId, "stu", j.id);
  const trackers = await findTracker(tx, j, opts.global !== false);
  if (!trackers.length) return { result: "no-tracker", detail: `Job card ${j.jobCardNo} (${j.jobType}, frame ${j.frameNo || "—"}) closed, but the vehicle has no Service Tracker.` };
  if (trackers.length > 1) return { result: "conflict", detail: `Job card ${j.jobCardNo}: frame ${j.frameNo} has ${trackers.length} Service Trackers; none was updated.` };
  const sv = trackers[0];
  // one event per source job card: a retry stops here
  if (await tx.get("serviceUpdates", eventId(sv.branchId))) return { result: "already", detail: "" };
  const entries = await scheduleNextService(tx, sv, await tx.list("serviceEntries", { vehicleId: sv.id }));
  const entry = entries.find((e) => e.serviceNo === no);
  if (!entry) return { result: "conflict", detail: `Job card ${j.jobCardNo} (${j.jobType}): the Service Tracker of ${sv.frameNo} has no ${serviceLabel(no)}.` };
  if (entry.completedByJobCardId === j.id) return { result: "already", detail: "" };
  if (entry.completedDate) return { result: "conflict", detail: `Job card ${j.jobCardNo} (${j.jobType}): ${serviceLabel(no)} of ${sv.frameNo} is already completed (${formatDate(entry.completedDate)}${entry.completedByJobCardId ? ", by another job card" : ""}); not updated again.` };

  const [dealer, branch] = await Promise.all([tx.get("dealers", j.dealerId), tx.get("branches", j.branchId)]);
  await tx.update("serviceEntries", entry.id, {
    completedDate: j.closedDate,
    serviceInvoiceNo: entry.serviceInvoiceNo || j.invoiceNo || j.jobCardNo,
    completedByJobCardId: j.id,
    updateSource: "Job Card - Auto Update",
  });
  const schedule = await scheduleNextService(tx, sv, await tx.list("serviceEntries", { vehicleId: sv.id }));
  await tx.create("serviceUpdates", {
    id: eventId(sv.branchId),
    dealerId: sv.dealerId,
    branchId: sv.branchId,
    vehicleId: sv.id,
    serviceId: entry.id,
    serviceNo: no,
    serviceName: serviceLabel(no),
    status: "Completed",
    serviceDate: j.closedDate,
    sourceJobCardId: j.id,
    sourceJobCardNo: j.jobCardNo,
    updateSource: "Job Card - Auto Update",
    servicingDealerId: j.dealerId,
    servicingDealerCode: dealer?.code ?? "",
    servicingDealerName: dealer?.name ?? "",
    servicingBranchId: j.branchId,
    servicingBranchName: branch?.name ?? "",
    updatedBy: `system (${actor})`,
    nextDueService: nextDue(schedule, entry.id),
    remarks: "",
  });
  return { result: "completed", detail: "" };
}
