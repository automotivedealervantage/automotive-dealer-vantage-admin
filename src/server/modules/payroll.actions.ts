"use server";

import type { ActionState } from "@/lib/action-state";
import { FORMULA_VERSION, isMonth, monthName } from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import { assertModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { getOwned, guarded, RuleError } from "@/server/common";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { actorName, salarySlipId } from "./attendance";
import { payrollLines, slipSnapshot } from "./payroll";

/**
 * Finalise the month's salary of the selected employees. Each slip is
 * recalculated inside a transaction from the attendance at that moment and
 * saved only if every date is resolved (no unmarked / pending day).
 */
export async function finalizeSalaryAction(branchId: string, month: string, employeeIds: string[]): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("payroll");
    if (!isMonth(month) || month >= todayIST().slice(0, 7)) throw new RuleError("Only a completed month can be finalised.");
    const store = getStore();
    const branch = await store.get("branches", branchId);
    if (!branch || !userCanSee(user, { dealerId: branch.dealerId, branchId: branch.id })) throw new RuleError("Branch not found, or you do not have access to it.");
    const dealer = await store.get("dealers", branch.dealerId);
    if (!dealer) throw new RuleError("Dealer not found.");
    const wanted = new Set((Array.isArray(employeeIds) ? employeeIds : []).map(String).slice(0, 500));
    if (!wanted.size) throw new RuleError("Select the employees to finalise.");
    const actor = actorName(user);
    let done = 0;
    const skipped: string[] = [];
    for (const id of wanted) {
      const ok = await store.transaction(async (tx) => {
        const fresh = await tx.get("branches", branch.id);
        const line = (await payrollLines(fresh ?? branch, month, tx)).find((l) => l.employee.id === id);
        if (!line) return `${id}: not in this branch's payroll`;
        const e = line.employee;
        if (line.slip?.status === "Final") return `${e.employeeCode}: already final`;
        if (line.problems.length || !line.calc) return `${e.employeeCode}: ${line.problems[0] ?? "cannot be calculated"}`;
        const now = new Date().toISOString();
        const fields = { ...slipSnapshot(e, dealer, fresh ?? branch, month, line.calc), formulaVersion: FORMULA_VERSION, status: "Final" as const, finalizedBy: actor, finalizedAt: now };
        if (line.slip) await tx.update("salarySlips", line.slip.id, fields);
        else await tx.create("salarySlips", { id: salarySlipId(branch.id, e.id, month), ...fields, reopenedBy: "", reopenedAt: "", reopenReason: "", history: [] });
        return "";
      });
      if (ok) skipped.push(ok);
      else done++;
    }
    if (done) await audit(user, "status", "salary slip", `${branch.id}|${month}`, `Salary finalised for ${done} employee(s), ${branch.name}, ${monthName(month)}`, { dealerId: branch.dealerId, branchId: branch.id });
    if (!done) return { error: skipped[0] ?? "Nothing was finalised." };
    return { ok: true, message: `${done} salary slip(s) finalised for ${monthName(month)}.${skipped.length ? ` Not finalised: ${skipped.slice(0, 3).join("; ")}${skipped.length > 3 ? " …" : ""}` : ""}` };
  });
}

/** Reopen a final slip (reason required). The finalised figures are kept in the slip's history. */
export async function reopenSalaryAction(slipId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("payroll");
    const reason = String(formData.get("reason") ?? "").trim();
    if (reason.length < 3) return { error: "A reason is required to reopen a salary slip.", fieldErrors: { reason: "Required." } };
    if (reason.length > 500) return { error: "Keep the reason under 500 characters.", fieldErrors: { reason: "Too long." } };
    const slip = await getOwned(user, "salarySlips", slipId);
    const actor = actorName(user);
    const now = new Date().toISOString();
    await getStore().transaction(async (tx) => {
      const s = await tx.get("salarySlips", slip.id);
      if (!s || s.status !== "Final") throw new RuleError("This slip is not final.");
      const history = [
        ...(s.history ?? []),
        { finalizedAt: s.finalizedAt, finalizedBy: s.finalizedBy, netSalary: s.netSalary, deductionDays: s.deductionDays, reopenedAt: now, reopenedBy: actor, reopenReason: reason },
      ].slice(-50);
      await tx.update("salarySlips", s.id, { status: "Reopened", reopenedBy: actor, reopenedAt: now, reopenReason: reason, history });
    });
    await audit(user, "status", "salary slip", slip.id, `Salary slip reopened: ${slip.employeeCode} ${slip.employeeName}, ${monthName(slip.month)}. Reason: ${reason}`, {
      dealerId: slip.dealerId,
      branchId: slip.branchId,
    });
    return { ok: true, message: "Slip reopened. Correct the attendance or salary, then finalise it again from Salary / Payroll." };
  });
}
