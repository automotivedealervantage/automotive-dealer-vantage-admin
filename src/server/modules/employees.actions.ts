"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { num, type FormValues } from "@/lib/forms";
import type { Employee, EmployeeDepartment, EmployeeDesignation } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { deleteRecords, fail, getOwned, guarded, parseForm, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { employeeCode, employeeSections, employeeSerial } from "./employees";

function data(v: FormValues) {
  return {
    name: v.name.replace(/\s+/g, " ").trim(),
    department: v.department as EmployeeDepartment,
    designation: v.designation as EmployeeDesignation,
    mobile: v.mobile,
    salary: String(v.salary ?? "").trim() === "" ? null : num(v.salary),
    active: v.active !== "Inactive",
  };
}

/** Same name + designation, or same mobile, in one branch is a duplicate. */
function duplicate(list: Employee[], d: ReturnType<typeof data>, exceptId?: string): Record<string, string> {
  const others = list.filter((e) => e.id !== exceptId);
  if (d.mobile && others.some((e) => e.mobile === d.mobile)) return { mobile: "Another employee of the branch has this mobile number." };
  if (others.some((e) => e.name.toLowerCase() === d.name.toLowerCase() && e.designation === d.designation)) return { name: `A ${d.designation.toLowerCase()} with this name already exists in the branch.` };
  return {};
}

export async function createEmployeeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("employees");
    const parsed = parseForm(employeeSections("create"), formData);
    if ("state" in parsed) return parsed.state;
    const { dealer, branch } = await writeScope(user, formData);
    const d = data(parsed.values);
    // the running number is taken inside a transaction, so two saves at once never get the same code
    const outcome = await getStore().transaction(async (tx) => {
      const list = await tx.list("employees", { branchId: branch.id });
      const dup = duplicate(list, d);
      if (Object.keys(dup).length) return { dup };
      const serial = list.reduce((m, e) => Math.max(m, employeeSerial(e)), 0) + 1;
      const e = await tx.create("employees", { dealerId: dealer.id, branchId: branch.id, ...d, employeeCode: employeeCode(d.name, serial), codeSerial: serial });
      return { e };
    });
    if ("dup" in outcome) return fail(outcome.dup!);
    const e = outcome.e!;
    await audit(user, "create", "employee", e.id, `${e.employeeCode} ${d.name} (${d.department}, ${d.designation}), ${branch.name}`, { dealerId: dealer.id, branchId: branch.id });
    return { ok: true };
  });
  if (result.ok) redirect("/employees?saved=1");
  return result;
}

export async function updateEmployeeAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("employees");
    const e = await getOwned(user, "employees", id);
    const parsed = parseForm(employeeSections("edit"), formData);
    if ("state" in parsed) return parsed.state;
    const d = data(parsed.values);
    const dup = duplicate(await getStore().list("employees", { branchId: e.branchId }), d, e.id);
    if (Object.keys(dup).length) return fail(dup);
    // the code stays as given (it is printed on job cards); an old record without one gets it now
    const next = e.employeeCode ? d : { ...d, employeeCode: employeeCode(d.name, employeeSerial(e) || 1), codeSerial: employeeSerial(e) || 1 };
    await getStore().update("employees", id, next);
    await audit(user, "update", "employee", id, `${e.employeeCode || e.name}: ${changedFields(e, next)}`, { dealerId: e.dealerId, branchId: e.branchId });
    return { ok: true, message: "Employee saved." };
  });
}

export async function deleteEmployeesAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("employees", ids, "employee", (e) => `${e.employeeCode} ${e.name} (${e.designation})`);
}
