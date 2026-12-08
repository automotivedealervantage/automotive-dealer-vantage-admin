"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { roleLabel } from "@/lib/permissions";
import type { EmailLogClaim } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { fail, guarded, parseForm, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import { canEditEmailSettings, emailSettingsSections, emailTotals, pendingClaims } from "./email";

function resolveDealerId(user: Awaited<ReturnType<typeof assertModule>>, requested: string): string {
  if (user.role === "SUPER_ADMIN") {
    if (!requested) throw new RuleError("Select the dealer first.");
    return requested;
  }
  return user.dealerId ?? "";
}

export async function saveEmailSettingsAction(dealerIdInput: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("emailFollowups");
    if (!canEditEmailSettings(user)) throw new RuleError("Only Super Admin or the dealer's Admin login can change email recipients.");
    const dealerId = resolveDealerId(user, dealerIdInput);
    const store = getStore();
    const dealer = await store.get("dealers", dealerId);
    if (!dealer) throw new RuleError("Dealer not found.");
    const parsed = parseForm(emailSettingsSections, formData);
    if ("state" in parsed) return parsed.state;
    const { toEmails, ccEmails } = parsed.values;
    const existing = (await store.list("emailSettings", { dealerId }))[0];
    if (existing) await store.update("emailSettings", existing.id, { toEmails, ccEmails });
    else await store.create("emailSettings", { dealerId, toEmails, ccEmails });
    await audit(user, "update", "email settings", dealerId, `${dealer.code}: To ${toEmails}${ccEmails ? `; CC ${ccEmails}` : ""}`, { dealerId, branchId: "" });
    return { ok: true, message: "Email recipients saved." };
  });
}

export async function queueEmailAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("emailFollowups");
    const dealerId = resolveDealerId(user, String(formData.get("dealerId") ?? ""));
    const store = getStore();
    const dealer = await store.get("dealers", dealerId);
    if (!dealer || !dealer.active) throw new RuleError("Select an active dealer.");
    const subject = String(formData.get("subject") ?? "").trim().slice(0, 200);
    const note = String(formData.get("note") ?? "").trim().slice(0, 2000);
    if (!subject) return fail({ subject: "Enter the email subject." });
    const keys = new Set(formData.getAll("claim").map(String).slice(0, 500));
    if (!keys.size) throw new RuleError("Select at least one pending claim.");

    // Re-read the claims on the server: only visible, still-pending claims of this dealer are included.
    const available = await pendingClaims(user, { dealer: user.role === "SUPER_ADMIN" ? dealerId : undefined });
    const chosen = available.filter((c) => keys.has(`${c.module}:${c.id}`));
    if (chosen.length !== keys.size) throw new RuleError("Some selected claims are no longer pending or not available. Refresh the page and try again.");
    const settings = (await store.list("emailSettings", { dealerId }))[0];
    if (!settings?.toEmails) throw new RuleError("Set the email recipients for this dealer first (Email settings).");

    const branches = new Set(chosen.map((c) => c.branchId));
    // full details are kept with the email, so it reads the same later even if a claim changes
    const claims: EmailLogClaim[] = chosen.map((c) => ({
      module: c.module,
      id: c.id,
      number: c.number,
      claimValue: c.claimValue,
      creditValue: c.creditValue,
      rejectionValue: c.rejectionValue,
      pendingValue: c.pendingValue,
      date: c.date,
      branch: c.branch,
      claimType: c.claimType ?? "",
      sapRsoNo: c.sapRsoNo ?? "",
      lrNo: c.lrNo ?? "",
      lrDate: c.lrDate ?? "",
      courierName: c.courierName ?? "",
      deliveryStatus: c.deliveryStatus ?? "",
      status: c.status ?? "",
      preSettlement: !!c.preSettlement,
      remark: c.remark ?? "",
    }));
    const totals = emailTotals(claims);
    const log = await store.create("emailLogs", {
      dealerId,
      branchId: user.role === "BRANCH" ? user.branchId ?? "" : branches.size === 1 ? [...branches][0] : "",
      sentBy: user.username,
      sentByRole: roleLabel(user),
      toEmails: settings.toEmails,
      ccEmails: settings.ccEmails,
      subject,
      note,
      claims,
      totalPending: totals.pendingValue,
      totalValue: totals.totalValue,
      preSettlementValue: totals.preSettlementValue,
      // Email delivery (SMTP) is connected later; until then the email is kept as Queued.
      status: "Queued",
      error: "Email delivery is not connected yet.",
    });
    id = log.id;
    await audit(user, "email", "claim follow-up", log.id, `${claims.length} claim(s), total ${totals.totalValue}, pending ${totals.pendingValue}, pre-settlement ${totals.preSettlementValue}, to ${settings.toEmails}`, { dealerId, branchId: log.branchId });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/email-followups/history/${id}?saved=1`);
  return result;
}
