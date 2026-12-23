import "server-only";
import { todayIST } from "@/lib/dates";
import type { FormValues } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import type { JobCard } from "@/lib/types";
import { audit, changedFields } from "@/server/audit";
import type { DataStore } from "@/server/store";
import { syncPsf } from "./psf";
import { syncServiceTracker } from "./serviceSync";

export const JOB_CARD_NO_RE = /^[A-Z0-9/_.-]+$/;

/**
 * Work progress of a job card, used by the DMS form and the employee app.
 * Only the status is entered: the job complete and closed dates are the day
 * of the change. Closed needs the technician and means the vehicle is delivered.
 * The invoice is not asked or shown (client, 23 Dec 2026); one saved earlier stays in the record.
 */
export function progress(v: FormValues, technician: string, current: Partial<Pick<JobCard, "jobCompletedDate" | "closedDate" | "invoiceNo">> = {}) {
  const today = todayIST();
  const p = {
    jobCompletedDate: v.workStatus || current.invoiceNo ? current.jobCompletedDate || today : "",
    closedDate: v.workStatus === "Closed" ? current.closedDate || today : "",
    cancelReason: (v.cancelReason ?? "").trim(),
  };
  const e: Record<string, string> = {};
  if (v.workStatus && !technician) e.technicianId = "Assign a technician first.";
  if (p.cancelReason && current.invoiceNo) e.cancelReason = "An invoiced job card cannot be cancelled.";
  if (p.cancelReason && p.cancelReason.length < 5) e.cancelReason = "Give the reason (at least 5 characters).";
  return { progress: p, errors: e };
}

/** Saves a change of a job card with everything that follows its status: PSF, Service Tracker and audit log. */
export async function saveJobCard(tx: DataStore, user: SessionUser, j: JobCard, patch: Partial<Omit<JobCard, "id" | "createdAt">>): Promise<JobCard> {
  const updated = await tx.update("jobCards", j.id, patch);
  const scope = { dealerId: j.dealerId, branchId: j.branchId };
  // finally Closed Free / Paid Service job card: its one PSF is created (or kept in step) in the same save
  await syncPsf(tx, updated, user.username);
  // matching scheduled service of the vehicle's original Service Tracker (any dealer)
  const st = await syncServiceTracker(tx, updated, user.username);
  if (st.result === "conflict" || st.result === "no-tracker") await audit(user, "status", "service tracker sync", j.id, st.detail, scope, tx);
  await audit(user, updated.status !== j.status ? "status" : "update", "job card", j.id, `${j.jobCardNo}: ${changedFields(j, patch)}`, scope, tx);
  return updated;
}
