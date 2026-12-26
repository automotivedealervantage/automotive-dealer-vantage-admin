"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { todayIST } from "@/lib/dates";
import { warrantyLetterNo } from "@/lib/warrantyLetter";
import { parseDueKm, REJECTION_BATCH } from "@/lib/warrantyRejection";
import { fyOf } from "@/lib/wpr";
import { audit, changedFields } from "@/server/audit";
import { assertModule } from "@/server/auth/dal";
import { fail, getOwned, guarded, parseForm, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import { canEditMasters } from "./vehicleBilling";
import { letterDealerId } from "./warrantyLetters";
import { configSections, idList, noticeDraft, rejectionConfig, rejectionConfigId } from "./warrantyRejections";

/** Contact and policy of the dealer. Notices already issued keep the values they were made with. */
export async function saveRejectionConfigAction(dealerId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("warrantyRejections");
    if (!canEditMasters(user)) throw new RuleError("Only the dealer login can change these settings.");
    await letterDealerId(user, dealerId);
    const parsed = parseForm(configSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (!Number.isInteger(Number(v.graceDays))) return fail({ graceDays: "Enter whole days." });
    const dueKm = v.dueKm.trim();
    if (dueKm && (!/^[\d\s,]+$/.test(dueKm) || parseDueKm(dueKm).some((n) => n <= 0))) return fail({ dueKm: "Enter numbers separated by commas, e.g. 1000, 5000, 10000 (no commas inside a number)." });
    const before = await rejectionConfig(dealerId);
    const values = { contactName: v.contactName, contactMobile: v.contactMobile, graceDays: Number(v.graceDays), dueKm, decisionText: v.decisionText };
    const next = { ...values, approvedBy: user.username, approvedAt: new Date().toISOString() };
    const store = getStore();
    const id = rejectionConfigId(dealerId);
    if (await store.get("settings", id)) await store.update("settings", id, { warrantyRejection: next, updatedBy: user.username });
    else await store.create("settings", { id, warrantyRejection: next, updatedBy: user.username });
    await audit(user, "update", "warranty rejection settings", id, `Approved. ${changedFields(before, values)}`, { dealerId });
    return { ok: true, message: "Settings saved. New notices use them." };
  });
}

/** Selected vehicles of the list: open the review page. */
export async function reviewSelectedAction(ids: string[]): Promise<ActionState> {
  await assertModule("warrantyRejections");
  const list = Array.isArray(ids) ? ids : [];
  if (list.length > REJECTION_BATCH) return { error: `Select up to ${REJECTION_BATCH} vehicles at a time (${list.length} selected).` };
  redirect(`/warranty-rejections/issue?ids=${idList(list.join(",")).join(",")}`);
}

/**
 * Issues the notice of ONE vehicle (a batch calls this per vehicle, so one failure never stops the
 * others). `reviewed` is what the user saw: if the records changed since, nothing is issued.
 */
export async function issueNoticeAction(vehicleId: string, reviewed: string, confirmed: boolean, reissueReason: string): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("warrantyRejections");
    if (confirmed !== true) throw new RuleError("Confirm that you have checked the vehicle, its service history and the policy.");
    const d = await noticeDraft(user, vehicleId);
    if (d.problems.length) throw new RuleError(d.problems.join(" "));
    if (d.reviewed !== reviewed) throw new RuleError("The records of this vehicle changed after you opened this page. Reload and check it again.");
    const reason = String(reissueReason ?? "").trim().slice(0, 300);
    const store = getStore();
    const fy = fyOf(todayIST());
    const seriesId = `warrantyRejectionSeries_${d.dealerId}_${fy}`;
    const { letter, old } = await store.transaction(async (tx) => {
      const live = (await tx.list("rejectionLetters", { vehicleId: d.vehicleId })).filter((l) => l.status === "Issued");
      if (live.length && !reason) throw new RuleError(`${live[0].letterNo} is already issued for this vehicle. Give a reason to issue a new one.`);
      const series = await tx.get("settings", seriesId);
      const serial = (series?.lastRejectionSerial ?? 0) + 1;
      if (series) await tx.update("settings", seriesId, { lastRejectionSerial: serial });
      else await tx.create("settings", { id: seriesId, lastRejectionSerial: serial });
      const letterNo = warrantyLetterNo("WNR", fy, serial);
      for (const l of live) await tx.update("rejectionLetters", l.id, { status: "Replaced", closedBy: user.username, closedAt: new Date().toISOString(), closedReason: `Replaced by ${letterNo}: ${reason}` });
      const made = await tx.create("rejectionLetters", { dealerId: d.dealerId, branchId: d.branchId, ...d.view, letterNo, fy, status: "Issued", ...(live.length ? { reissueOf: live[0].letterNo, reissueReason: reason } : {}) });
      return { letter: made, old: live };
    });
    await audit(user, "create", "warranty rejection notice", letter.id, `${letter.letterNo} issued for ${letter.frameNo} (${letter.overdueCount} overdue services)${old.length ? `, replacing ${old.map((l) => l.letterNo).join(", ")}: ${reason}` : ""}`, { dealerId: d.dealerId, branchId: d.branchId });
    // no `ok`: guarded() would then load the whole review page again for every letter of a batch
    return { data: { id: letter.id, letterNo: letter.letterNo } };
  });
}

/** Cancels an issued notice; it stays in the history and prints with a CANCELLED mark. */
export async function cancelNoticeAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("warrantyRejections");
    const l = await getOwned(user, "rejectionLetters", id);
    const reason = String(formData.get("reason") ?? "").trim().slice(0, 300);
    if (!reason) return fail({ reason: "Give the reason." });
    await getStore().transaction(async (tx) => {
      if ((await tx.get("rejectionLetters", id))?.status !== "Issued") throw new RuleError("Only an issued notice can be cancelled.");
      await tx.update("rejectionLetters", id, { status: "Cancelled", closedBy: user.username, closedAt: new Date().toISOString(), closedReason: reason });
    });
    await audit(user, "status", "warranty rejection notice", id, `${l.letterNo} cancelled: ${reason}`, { dealerId: l.dealerId, branchId: l.branchId });
    return { ok: true, message: "Notice cancelled." };
  });
}
