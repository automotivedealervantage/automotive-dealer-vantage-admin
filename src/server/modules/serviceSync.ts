import "server-only";
import { formatDate } from "@/lib/dates";
import { normalizeFrame } from "@/lib/format";
import { serviceLabel } from "@/lib/rules";
import type { JobCard, ServiceEntry, ServiceVehicle } from "@/lib/types";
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
  const entries = await tx.list("serviceEntries", { vehicleId: sv.id });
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
    nextDueService: nextDue(entries, entry.id),
    remarks: "",
  });
  return { result: "completed", detail: "" };
}
