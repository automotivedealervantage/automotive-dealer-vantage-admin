"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import type { FormValues } from "@/lib/forms";
import type { EmployeeDesignation } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { deleteRecords, fail, getOwned, guarded, parseForm, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { employeeSections } from "./employees";

function data(v: FormValues) {
  return {
    name: v.name.replace(/\s+/g, " "),
    designation: v.designation as EmployeeDesignation,
    employeeCode: v.employeeCode,
    mobile: v.mobile,
    active: v.active !== "Inactive",
  };
}

/** Same name + designation, or same employee code, in one branch is a duplicate. */
async function duplicate(branchId: string, d: ReturnType<typeof data>, exceptId?: string): Promise<Record<string, string>> {
  const list = (await getStore().list("employees", { branchId })).filter((e) => e.id !== exceptId);
  if (d.employeeCode && list.some((e) => e.employeeCode === d.employeeCode)) return { employeeCode: "This employee code is already used in the branch." };
  if (list.some((e) => e.name.toLowerCase() === d.name.toLowerCase() && e.designation === d.designation)) return { name: `A ${d.designation.toLowerCase()} with this name already exists in the branch.` };
  return {};
}

export async function createEmployeeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("employees");
    const parsed = parseForm(employeeSections, formData);
    if ("state" in parsed) return parsed.state;
    const { dealer, branch } = await writeScope(user, formData);
    const d = data(parsed.values);
    const dup = await duplicate(branch.id, d);
    if (Object.keys(dup).length) return fail(dup);
    const e = await getStore().create("employees", { dealerId: dealer.id, branchId: branch.id, ...d });
    await audit(user, "create", "employee", e.id, `${d.name} (${d.designation}), ${branch.name}`, { dealerId: dealer.id, branchId: branch.id });
    return { ok: true };
  });
  if (result.ok) redirect("/employees?saved=1");
  return result;
}

export async function updateEmployeeAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("employees");
    const e = await getOwned(user, "employees", id);
    const parsed = parseForm(employeeSections, formData);
    if ("state" in parsed) return parsed.state;
    const d = data(parsed.values);
    const dup = await duplicate(e.branchId, d, e.id);
    if (Object.keys(dup).length) return fail(dup);
    await getStore().update("employees", id, d);
    await audit(user, "update", "employee", id, `${e.name}: ${changedFields(e, d)}`, { dealerId: e.dealerId, branchId: e.branchId });
    return { ok: true, message: "Employee saved." };
  });
}

export async function deleteEmployeesAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("employees", ids, "employee", (e) => `${e.name} (${e.designation})`);
}
