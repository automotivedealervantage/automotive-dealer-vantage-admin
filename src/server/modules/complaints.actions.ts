"use server";

import type { ActionState } from "@/lib/action-state";
import { audit } from "@/server/audit";
import { assertModule } from "@/server/auth/dal";
import { guarded, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import { addComplaintEvent, complaintEmployee, complaintEntity, ownedComplaint } from "./complaints";
import { addMessage, beingWorkedOn, resolveComplaint, scopeOf, startComplaint, text } from "./complaintWork";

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

export async function publicReplyAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => addMessage(await assertModule("complaints"), id, formData, "PUBLIC"));
}

export async function internalRemarkAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => addMessage(await assertModule("complaints"), id, formData, "INTERNAL"));
}

/** Open -> In Process. */
export async function startComplaintAction(id: string): Promise<ActionState> {
  return guarded(async () => startComplaint(await assertModule("complaints"), id));
}

/** In Process -> Resolved. Only the customer can close it after that. */
export async function resolveComplaintAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => resolveComplaint(await assertModule("complaints"), id, formData));
}
