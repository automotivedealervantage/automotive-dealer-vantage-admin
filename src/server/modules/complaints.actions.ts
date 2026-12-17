"use server";

import type { ActionState } from "@/lib/action-state";
import { MAX_DESCRIPTION, MAX_MESSAGE, startClock, stopClock } from "@/lib/complaints";
import type { Complaint } from "@/lib/types";
import { audit } from "@/server/audit";
import { assertModule } from "@/server/auth/dal";
import { fail, guarded, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import { addComplaintEvent, complaintEmployee, complaintEntity, ownedComplaint, workClock } from "./complaints";

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const scopeOf = (c: Complaint) => ({ dealerId: c.dealerId, branchId: c.branchId });

function beingWorkedOn(c: Complaint) {
  if (c.status === "Closed") throw new RuleError("The customer has closed this complaint. It can no longer be changed.");
  if (c.status === "Resolved") throw new RuleError("This complaint is already Resolved. It opens again only if the customer says it is not resolved.");
}

export async function assignComplaintAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("complaints");
    const before = await ownedComplaint(user, id);
    if (before.central) throw new RuleError("This complaint is handled centrally by Super Admin. It is not assigned to an employee.");
    const employee = await complaintEmployee(user, before, text(formData, "employeeId"));
    let changed = false;
    await getStore().transaction(async (tx) => {
      const c = await ownedComplaint(user, id, tx);
      beingWorkedOn(c);
      changed = c.assignedId !== employee.id;
      if (!changed) return;
      await tx.update("complaints", id, { assignedId: employee.id, assignedName: employee.name });
      await addComplaintEvent(tx, c, user, { type: c.assignedId ? "Reassigned" : "Assigned", visibility: "INTERNAL", text: c.department, before: c.assignedName, after: employee.name, employeeId: employee.id });
      await audit(user, "update", complaintEntity(c), id, `${c.ticketNo}: assigned ${c.assignedName || "—"} → ${employee.name} (${employee.employeeCode})`, scopeOf(c), tx);
    });
    return { ok: true, message: changed ? `Assigned to ${employee.name}.` : "This employee is already assigned." };
  });
}

/** Open -> In Process. */
export async function startComplaintAction(id: string): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("complaints");
    await getStore().transaction(async (tx) => {
      const c = await ownedComplaint(user, id, tx);
      if (c.status !== "Open") throw new RuleError(`This complaint is already ${c.status}.`);
      await tx.update("complaints", id, { status: "In Process", work: startClock({ since: "", ms: 0 }, new Date().toISOString()) });
      await addComplaintEvent(tx, c, user, { type: "In Process", visibility: "PUBLIC", text: "", before: c.status, after: "In Process" });
      await audit(user, "status", complaintEntity(c), id, `${c.ticketNo}: Open → In Process`, scopeOf(c), tx);
    });
    return { ok: true, message: "Marked In Process. The customer can see it." };
  });
}

/** A reply the customer sees, or a remark only the DMS sees. Two separate actions, so one can never be sent as the other. */
async function addMessage(id: string, formData: FormData, visibility: "PUBLIC" | "INTERNAL"): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("complaints");
    const message = text(formData, "message");
    if (!message) return fail({ message: "Write the message." });
    if (message.length > MAX_MESSAGE) return fail({ message: `At most ${MAX_MESSAGE} characters.` });
    const isPublic = visibility === "PUBLIC";
    await getStore().transaction(async (tx) => {
      const c = await ownedComplaint(user, id, tx);
      if (c.status === "Closed") throw new RuleError("The customer has closed this complaint. It can no longer be changed.");
      await addComplaintEvent(tx, c, user, { type: isPublic ? "Public reply" : "Internal remark", visibility, text: message });
      await audit(user, "update", complaintEntity(c), id, `${c.ticketNo}: ${isPublic ? "public reply" : "internal remark"} added`, scopeOf(c), tx);
    });
    return { ok: true, message: isPublic ? "Reply sent. The customer sees it in Track Complaint." : "Internal remark saved. The customer cannot see it." };
  });
}

export async function publicReplyAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return addMessage(id, formData, "PUBLIC");
}

export async function internalRemarkAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return addMessage(id, formData, "INTERNAL");
}

/** In Process -> Resolved. Only the customer can close it after that. */
export async function resolveComplaintAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("complaints");
    const remarks = text(formData, "remarks");
    const employeeId = text(formData, "employeeId");
    const before = await ownedComplaint(user, id);
    if (!remarks) return fail({ remarks: "Write what was done. The customer sees this." });
    if (remarks.length > MAX_DESCRIPTION) return fail({ remarks: `At most ${MAX_DESCRIPTION} characters.` });
    // a central complaint may be solved by Super Admin without an employee
    const employee = before.central && !employeeId ? null : await complaintEmployee(user, before, employeeId);
    const name = employee?.name ?? "Central Support";
    await getStore().transaction(async (tx) => {
      const c = await ownedComplaint(user, id, tx);
      beingWorkedOn(c);
      if (c.status !== "In Process") throw new RuleError("Mark the complaint In Process first.");
      const now = new Date().toISOString();
      const work = await workClock(c, tx);
      await tx.update("complaints", id, { ...(work && { work: stopClock(work, now) }), status: "Resolved", resolvedById: employee?.id ?? "", resolvedByName: name, resolvedByUser: user.username, resolvedAt: now, resolutionRemarks: remarks });
      await addComplaintEvent(tx, c, user, { type: "Resolved", visibility: "PUBLIC", text: remarks, before: c.status, after: name, employeeId: employee?.id ?? "" });
      await audit(user, "status", complaintEntity(c), id, `${c.ticketNo}: In Process → Resolved by ${name}`, scopeOf(c), tx);
    });
    return { ok: true, message: "Marked Resolved. The customer can now rate and close it, or reopen it." };
  });
}
