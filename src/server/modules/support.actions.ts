"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { canRaiseTicket, roleLabel } from "@/lib/permissions";
import { nextTicketNumber } from "@/lib/rules";
import type { TicketStatus } from "@/lib/types";
import { assertModule, assertSuperAdmin } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { deleteRecords, getOwned, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { commentSections, responseSections, ticketSections } from "./support";

export async function createTicketAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("support");
    if (!canRaiseTicket(user)) throw new RuleError("Support tickets are raised by dealers and branches. Super Admin responds to them.");
    const parsed = parseForm(ticketSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const { dealer, branch } = await writeScope(user, formData);
    await getStore().transaction(async (tx) => {
      const ticketNo = nextTicketNumber((await tx.list("supportTickets")).map((t) => t.ticketNo));
      const t = await tx.create("supportTickets", {
        dealerId: dealer.id,
        branchId: branch.id,
        ticketNo,
        raisedBy: user.username,
        raisedByRole: roleLabel(user),
        department: user.department ?? "",
        issueCategory: v.issueCategory,
        subject: v.subject,
        description: v.description,
        priority: v.priority,
        ccEmails: v.ccEmails,
        contactPersonName: v.contactPersonName,
        contactMobile: v.contactMobile,
        status: "Open",
        superAdminResponse: "",
        resolutionDetails: "",
        resolvedAt: "",
        emailStatus: "Not sent (email not configured)",
      });
      id = t.id;
      await tx.create("ticketActivity", { ticketId: t.id, dealerId: dealer.id, branchId: branch.id, actionType: "created", message: v.description, oldValue: "", newValue: "Open", actorUsername: user.username, actorRole: roleLabel(user) });
      await audit(user, "create", "support ticket", t.id, `${ticketNo}: ${v.subject}`, { dealerId: dealer.id, branchId: branch.id }, tx);
    });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/support/${id}?saved=1`);
  return result;
}

export async function respondTicketAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const parsed = parseForm(responseSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    await getStore().transaction(async (tx) => {
      const t = await getOwned(user, "supportTickets", id, tx);
      const status = v.status as TicketStatus;
      const done = status === "Resolved" || status === "Closed";
      await tx.update("supportTickets", id, {
        status,
        superAdminResponse: v.superAdminResponse,
        resolutionDetails: v.resolutionDetails,
        resolvedAt: done ? t.resolvedAt || new Date().toISOString() : "",
      });
      const base = { ticketId: id, dealerId: t.dealerId, branchId: t.branchId, actorUsername: user.username, actorRole: "Super Admin" };
      if (status !== t.status) await tx.create("ticketActivity", { ...base, actionType: "status", message: `Status changed to ${status}`, oldValue: t.status, newValue: status });
      if (v.superAdminResponse && v.superAdminResponse !== t.superAdminResponse) await tx.create("ticketActivity", { ...base, actionType: "response", message: v.superAdminResponse, oldValue: "", newValue: "" });
      if (v.resolutionDetails && v.resolutionDetails !== t.resolutionDetails) await tx.create("ticketActivity", { ...base, actionType: "resolution", message: v.resolutionDetails, oldValue: "", newValue: "" });
      await audit(user, status !== t.status ? "status" : "update", "support ticket", id, `${t.ticketNo}: ${t.status} → ${status}`, { dealerId: t.dealerId, branchId: t.branchId }, tx);
    });
    return { ok: true, message: "Response saved." };
  });
}

/** Dealer/branch follow-up message. A message on a resolved ticket reopens it. */
export async function commentTicketAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("support");
    const parsed = parseForm(commentSections, formData);
    if ("state" in parsed) return parsed.state;
    let reopened = false;
    await getStore().transaction(async (tx) => {
      const t = await getOwned(user, "supportTickets", id, tx);
      if (t.status === "Closed") throw new RuleError("This ticket is closed. Raise a new ticket if the issue continues.");
      const base = { ticketId: id, dealerId: t.dealerId, branchId: t.branchId, actorUsername: user.username, actorRole: roleLabel(user) };
      await tx.create("ticketActivity", { ...base, actionType: "comment", message: parsed.values.message, oldValue: "", newValue: "" });
      if (t.status === "Resolved" && user.role !== "SUPER_ADMIN") {
        reopened = true;
        await tx.update("supportTickets", id, { status: "Open", resolvedAt: "" });
        await tx.create("ticketActivity", { ...base, actionType: "status", message: "Reopened by the dealer/branch", oldValue: "Resolved", newValue: "Open" });
      }
      await audit(user, "update", "support ticket", id, `${t.ticketNo}: message added${reopened ? " (reopened)" : ""}`, { dealerId: t.dealerId, branchId: t.branchId }, tx);
    });
    return { ok: true, message: reopened ? "Message added and the ticket was reopened." : "Message added." };
  });
}

export async function deleteTicketsAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("supportTickets", ids, "support ticket", (t) => t.ticketNo, async (t, tx) => {
    for (const a of await tx.list("ticketActivity", { ticketId: t.id })) await tx.remove("ticketActivity", a.id);
  });
}
