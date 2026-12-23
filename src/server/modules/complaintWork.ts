import "server-only";
import type { ActionState } from "@/lib/action-state";
import { MAX_DESCRIPTION, MAX_MESSAGE, startClock, stopClock } from "@/lib/complaints";
import type { SessionUser } from "@/lib/permissions";
import type { Complaint, Employee } from "@/lib/types";
import { audit } from "@/server/audit";
import { fail, RuleError } from "@/server/common";
import { getStore, type DataStore } from "@/server/store";
import { addComplaintEvent, complaintEmployee, complaintEntity, ownedComplaint, workClock } from "./complaints";

/**
 * Work on a complaint, from the DMS or from the employee app. `own` = the
 * employee of the app: only complaints assigned to that employee.
 */

export const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
export const scopeOf = (c: Complaint) => ({ dealerId: c.dealerId, branchId: c.branchId });

export function beingWorkedOn(c: Complaint) {
  if (c.status === "Closed") throw new RuleError("The customer has closed this complaint. It can no longer be changed.");
  if (c.status === "Resolved") throw new RuleError("This complaint is already Resolved. It opens again only if the customer says it is not resolved.");
}

/** The complaint, when this login (and, in the employee app, this employee) may work on it. */
async function workable(user: SessionUser, id: string, own: Employee | undefined, tx: DataStore = getStore()): Promise<Complaint> {
  const c = await ownedComplaint(user, id, tx);
  if (own && c.assignedId !== own.id) throw new RuleError("This complaint is no longer assigned to you.");
  return c;
}

/** Open -> In Process. */
export async function startComplaint(user: SessionUser, id: string, own?: Employee): Promise<ActionState> {
  await getStore().transaction(async (tx) => {
    const c = await workable(user, id, own, tx);
    if (c.status !== "Open") throw new RuleError(`This complaint is already ${c.status}.`);
    await tx.update("complaints", id, { status: "In Process", work: startClock({ since: "", ms: 0 }, new Date().toISOString()) });
    await addComplaintEvent(tx, c, user, { type: "In Process", visibility: "PUBLIC", text: "", before: c.status, after: "In Process" });
    await audit(user, "status", complaintEntity(c), id, `${c.ticketNo}: Open → In Process`, scopeOf(c), tx);
  });
  return { ok: true, message: "Marked In Process. The customer can see it." };
}

/** A reply the customer sees, or a remark only the DMS sees. Two separate actions, so one can never be sent as the other. */
export async function addMessage(user: SessionUser, id: string, formData: FormData, visibility: "PUBLIC" | "INTERNAL", own?: Employee): Promise<ActionState> {
  const message = text(formData, "message");
  if (!message) return fail({ message: "Write the message." });
  if (message.length > MAX_MESSAGE) return fail({ message: `At most ${MAX_MESSAGE} characters.` });
  const isPublic = visibility === "PUBLIC";
  await getStore().transaction(async (tx) => {
    const c = await workable(user, id, own, tx);
    if (c.status === "Closed") throw new RuleError("The customer has closed this complaint. It can no longer be changed.");
    await addComplaintEvent(tx, c, user, { type: isPublic ? "Public reply" : "Internal remark", visibility, text: message });
    await audit(user, "update", complaintEntity(c), id, `${c.ticketNo}: ${isPublic ? "public reply" : "internal remark"} added`, scopeOf(c), tx);
  });
  return { ok: true, message: isPublic ? "Reply sent. The customer sees it in Track Complaint." : "Internal remark saved. The customer cannot see it." };
}

/** In Process -> Resolved. Only the customer can close it after that. */
export async function resolveComplaint(user: SessionUser, id: string, formData: FormData, own?: Employee): Promise<ActionState> {
  const remarks = text(formData, "remarks");
  const employeeId = text(formData, "employeeId");
  const before = await workable(user, id, own);
  if (!remarks) return fail({ remarks: "Write what was done. The customer sees this." });
  if (remarks.length > MAX_DESCRIPTION) return fail({ remarks: `At most ${MAX_DESCRIPTION} characters.` });
  // a central complaint may be solved by Super Admin without an employee
  const employee = own ?? (before.central && !employeeId ? null : await complaintEmployee(user, before, employeeId));
  const name = employee?.name ?? "Central Support";
  await getStore().transaction(async (tx) => {
    const c = await workable(user, id, own, tx);
    beingWorkedOn(c);
    if (c.status !== "In Process") throw new RuleError("Mark the complaint In Process first.");
    const now = new Date().toISOString();
    const work = await workClock(c, tx);
    await tx.update("complaints", id, { ...(work && { work: stopClock(work, now) }), status: "Resolved", resolvedById: employee?.id ?? "", resolvedByName: name, resolvedByUser: user.username, resolvedAt: now, resolutionRemarks: remarks });
    await addComplaintEvent(tx, c, user, { type: "Resolved", visibility: "PUBLIC", text: remarks, before: c.status, after: name, employeeId: employee?.id ?? "" });
    await audit(user, "status", complaintEntity(c), id, `${c.ticketNo}: In Process → Resolved by ${name}`, scopeOf(c), tx);
  });
  return { ok: true, message: "Marked Resolved. The customer can now rate and close it, or reopen it." };
}
