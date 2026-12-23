import "server-only";
import { todayIST } from "@/lib/dates";
import { num, type FormValues } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import type { JobCard } from "@/lib/types";
import { audit, changedFields } from "@/server/audit";
import type { DataStore } from "@/server/store";
import { syncPsf } from "./psf";
import { syncServiceTracker } from "./serviceSync";

export const INVOICE_NO_RE = /^[A-Z0-9/_.-]+$/;

/**
 * Work progress of a job card, used by the DMS form and the employee app.
 * Only the invoice and the status are entered: the job complete and closed
 * dates are the day of the change. Closed = the vehicle is delivered.
 */
export function progress(v: FormValues, jobCardDate: string, technician: string, current: Partial<Pick<JobCard, "jobCompletedDate" | "closedDate">> = {}) {
  const today = todayIST();
  const closing = v.workStatus === "Closed";
  const invoiceNo = v.invoiceNo ?? "";
  const invoiceDate = v.invoiceDate ?? "";
  const p = {
    jobCompletedDate: v.workStatus || invoiceNo ? current.jobCompletedDate || invoiceDate || today : "",
    invoiceNo,
    invoiceDate,
    invoiceValue: v.invoiceValue ? num(v.invoiceValue) : null,
    closedDate: closing ? current.closedDate || today : "",
    cancelReason: (v.cancelReason ?? "").trim(),
  };
  const e: Record<string, string> = {};
  if ((v.workStatus || invoiceNo) && !technician) e.technicianId = "Assign a technician first.";
  if (invoiceNo && !invoiceDate) e.invoiceDate = "Enter the invoice date.";
  if (invoiceDate && !invoiceNo) e.invoiceNo = "Enter the invoice number.";
  if (p.invoiceValue !== null && !invoiceNo) e.invoiceNo = "Enter the invoice number.";
  if (invoiceNo && !INVOICE_NO_RE.test(invoiceNo)) e.invoiceNo = "Use letters, digits and / - _ . only.";
  if (invoiceDate && invoiceDate < jobCardDate) e.invoiceDate = "Cannot be before the job card date.";
  if (closing) {
    if (!invoiceNo) e.invoiceNo = "Enter the invoice number to close the job card.";
    if (!invoiceDate) e.invoiceDate = "Enter the invoice date to close the job card.";
    // a job card closed before the value was asked can still be corrected without it
    if (p.invoiceValue === null && !current.closedDate) e.invoiceValue = "Enter the invoice value (0 if nothing was charged).";
  }
  if (p.cancelReason && invoiceNo) e.cancelReason = "An invoiced job card cannot be cancelled.";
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
