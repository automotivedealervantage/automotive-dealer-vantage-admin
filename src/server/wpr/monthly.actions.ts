"use server";

import type { ActionState } from "@/lib/action-state";
import { todayIST } from "@/lib/dates";
import { money, round2 } from "@/lib/format";
import type { ManualValueChange, WprSourceKey } from "@/lib/types";
import { fyMonths, isFy, monthLabel, monthOf } from "@/lib/wpr";
import { assertModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { fail, guarded, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";

const VALUE_FIELDS = [
  ["warrantyPartsLabour", "Warranty parts labour"],
  ["otherLabour", "Other labour"],
  ["incentive", "Incentive"],
] as const;

const NIL_SOURCES: [WprSourceKey, string][] = [
  ["jobCards", "No job cards"],
  ["workshopInvoices", "No job card invoices"],
  ["counterInvoices", "No counter invoices"],
  ["fscClaims", "No FSC claims"],
  ["warrantyClaims", "No warranty claims"],
];

function readValue(raw: FormDataEntryValue | null): number | null | "invalid" {
  const s = typeof raw === "string" ? raw.replace(/[₹,\s]/g, "") : "";
  if (s === "") return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) return "invalid";
  return round2(n);
}

/**
 * Saves the manual monthly values of one branch + month (spec section 8).
 * Blank stays "Not entered" (never zero). Changing a value that was already
 * entered needs a reason, and every change is kept in the entry's history.
 * A save based on an older copy of the entry is refused (no silent overwrite).
 */
export async function saveMonthlyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("workshopReport");
    const fy = String(formData.get("fy") ?? "");
    const month = String(formData.get("month") ?? "");
    if (!isFy(fy) || !fyMonths(fy).includes(month)) return { error: "Select a valid month." };
    if (month > monthOf(todayIST())) return { error: "Values can be entered only for the current or past months." };
    const { dealer, branch } = await writeScope(user, formData);

    const next: Record<string, number | null> = {};
    const errors: Record<string, string> = {};
    for (const [k, label] of VALUE_FIELDS) {
      const v = readValue(formData.get(k));
      if (v === "invalid") errors[k] = `${label} must be a number from 0 to 1,00,00,00,000.`;
      else next[k] = v;
    }
    if (Object.keys(errors).length) return fail(errors);
    const nil: Partial<Record<WprSourceKey, boolean>> = {};
    for (const [k] of NIL_SOURCES) nil[k] = formData.get(`nil_${k}`) === "on";
    const reason = String(formData.get("reason") ?? "").trim().slice(0, 300);
    const note = String(formData.get("note") ?? "").trim().slice(0, 500);
    const expected = String(formData.get("updatedAt") ?? "");

    const id = branchRecordId(branch.id, "wprm", month);
    const at = new Date().toISOString();
    const outcome = await getStore().transaction(async (tx) => {
      const current = await tx.get("wprMonthly", id);
      if ((current?.updatedAt ?? "") !== expected) return { stale: true as const };
      const changes: ManualValueChange[] = [];
      for (const [k, label] of VALUE_FIELDS) {
        const from = current?.[k] ?? null;
        if (from !== next[k]) changes.push({ at, by: user.username, field: label, from, to: next[k], reason });
      }
      for (const [k, label] of NIL_SOURCES) {
        const from = !!current?.nil?.[k];
        if (from !== !!nil[k]) changes.push({ at, by: user.username, field: `Confirmed: ${label.toLowerCase()}`, from: from ? 1 : 0, to: nil[k] ? 1 : 0, reason });
      }
      const overwrites = changes.some((c) => c.from !== null && !c.field.startsWith("Confirmed"));
      if (overwrites && reason.length < 5) return { needReason: true as const };
      if (!changes.length && (current?.note ?? "") === note) return { changes };
      const values = { warrantyPartsLabour: next.warrantyPartsLabour, otherLabour: next.otherLabour, incentive: next.incentive, nil, note };
      if (current) {
        await tx.update("wprMonthly", id, { ...values, history: [...(current.history ?? []), ...changes].slice(-200) });
      } else {
        await tx.create("wprMonthly", { id, dealerId: dealer.id, branchId: branch.id, fy, month, ...values, history: changes });
      }
      const summary = changes.map((c) => (c.field.startsWith("Confirmed") ? `${c.field}: ${c.to ? "yes" : "no"}` : `${c.field}: ${c.from === null ? "not entered" : money(c.from)} → ${c.to === null ? "not entered" : money(c.to)}`));
      await audit(user, current ? "update" : "create", "workshop monthly values", id, `${branch.name} ${monthLabel(month, true)}: ${summary.join("; ") || "note"}${reason ? ` (reason: ${reason})` : ""}`, { dealerId: dealer.id, branchId: branch.id }, tx);
      return { changes };
    });
    if ("stale" in outcome) return { error: "These values were changed by someone else after you opened them. Reload the page to see the latest values, then save again." };
    if ("needReason" in outcome) return fail({ reason: "Give a reason for changing values that were already entered (at least 5 characters)." });
    return { ok: true, message: outcome.changes.length ? `${monthLabel(month, true)} saved (${outcome.changes.length} change${outcome.changes.length === 1 ? "" : "s"}).` : "No changes to save." };
  });
}
