"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { num, type FormValues } from "@/lib/forms";
import type { Employee, EmployeeDepartment, EmployeeDesignation } from "@/lib/types";
import { canAccess, canGrantManager } from "@/lib/permissions";
import { assertModule } from "@/server/auth/dal";
import { hashPassword, passwordProblem } from "@/server/auth/password";
import { audit, changedFields } from "@/server/audit";
import { deleteRecords, fail, getOwned, guarded, parseForm, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { actorName } from "./attendance";
import { canSeeSalary, employeeCode, employeeSections, employeeSerial, freeEmployeeCode, reserveEmployeeId, takenEmployeeCodes } from "./employees";

/** Form values -> employee fields; salary only when the user may set it (else it is left unchanged). */
function data(v: FormValues, withSalary: boolean) {
  return {
    name: v.name.replace(/\s+/g, " ").trim(),
    department: v.department as EmployeeDepartment,
    designation: v.designation as EmployeeDesignation,
    mobile: v.mobile,
    joiningDate: v.joiningDate ?? "",
    ...(withSalary ? { salary: String(v.salary ?? "").trim() === "" ? null : num(v.salary) } : {}),
    active: v.active !== "Inactive",
  };
}

/** Same name + designation, or same mobile, in one branch is a duplicate. */
function duplicate(list: Employee[], d: { name: string; mobile: string; designation: EmployeeDesignation }, exceptId?: string): Record<string, string> {
  const others = list.filter((e) => e.id !== exceptId);
  if (d.mobile && others.some((e) => e.mobile === d.mobile)) return { mobile: "Another employee of the branch has this mobile number." };
  if (others.some((e) => e.name.toLowerCase() === d.name.toLowerCase() && e.designation === d.designation)) return { name: `A ${d.designation.toLowerCase()} with this name already exists in the branch.` };
  return {};
}

export async function createEmployeeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let target = "/employees?saved=1";
  const result = await guarded(async () => {
    const user = await assertModule("employees");
    const salary = canSeeSalary(user);
    // the app login can be created here only by users who manage employee logins (dealer Admin, Super Admin)
    const manageLogin = canAccess(user, "attendanceManage");
    // the Employee Manager role is given here, when the employee is created (dealer Admin, Super Admin)
    const grantManager = manageLogin && canGrantManager(user);
    const parsed = parseForm(employeeSections("create", { salary, login: manageLogin, manager: grantManager }), formData);
    if ("state" in parsed) return parsed.state;
    const { dealer, branch } = await writeScope(user, formData);
    const d = data(parsed.values, salary);
    const loginChoice = manageLogin ? parsed.values.appLogin : "Not now";
    const isManager = grantManager && parsed.values.role === "Employee Manager";
    if (isManager && loginChoice === "Not now") return fail({ appLogin: "An Employee Manager needs a login. Choose a password option." });
    if (isManager && !d.active) return fail({ active: "An Employee Manager must be Active." });
    const managerAccess = isManager ? { branchIds: [branch.id], payroll: parsed.values.managerPayroll === "Yes", grantedBy: actorName(user), grantedAt: new Date().toISOString() } : null;
    let login: { passwordHash: string; passwordSetAt: string; passwordSetBy: string } | undefined;
    if (loginChoice === "Set a password") {
      const problem = passwordProblem(parsed.values.appPassword ?? "");
      if (problem) return { error: problem, fieldErrors: { appPassword: problem } };
    }
    if (loginChoice === "Mobile number as password" || loginChoice === "Set a password") {
      // the mobile number is only a first-login password: the employee must change it before using the app
      const plain = loginChoice === "Set a password" ? parsed.values.appPassword : d.mobile;
      login = { passwordHash: await hashPassword(plain), passwordSetAt: new Date().toISOString(), passwordSetBy: actorName(user) };
    }
    const taken = await takenEmployeeCodes();
    // the running number and the Employee ID are taken inside a transaction, so two saves at once never get the same code
    const outcome = await getStore().transaction(async (tx) => {
      const list = await tx.list("employees", { branchId: branch.id });
      const dup = duplicate(list, d);
      if (Object.keys(dup).length) return { dup };
      const next = list.reduce((m, e) => Math.max(m, employeeSerial(e)), 0) + 1;
      const { code, serial } = await freeEmployeeCode(tx, d.name, next, taken);
      const e = await tx.create("employees", { dealerId: dealer.id, branchId: branch.id, salary: null, ...d, employeeCode: code, codeSerial: serial, ...(managerAccess ? { managerAccess } : {}) });
      await reserveEmployeeId(tx, e, login);
      return { e };
    });
    if ("dup" in outcome) return fail(outcome.dup!);
    const e = outcome.e!;
    await audit(user, "create", "employee", e.id, `${e.employeeCode} ${d.name} (${d.department}, ${d.designation}), ${branch.name}`, { dealerId: dealer.id, branchId: branch.id });
    if (login) await audit(user, "password", "employee login", e.id, `App login created for ${e.employeeCode} ${d.name} (${loginChoice === "Set a password" ? "temporary password" : "mobile number as temporary password"})`, { dealerId: dealer.id, branchId: branch.id });
    if (managerAccess) {
      await audit(user, "update", "employee manager access", e.id, `${e.employeeCode} ${d.name} created as Employee Manager of ${branch.name}${managerAccess.payroll ? " + payroll" : ""}`, { dealerId: dealer.id, branchId: branch.id });
      target = `/employees/${e.id}?created=manager`;
    }
    return { ok: true };
  });
  if (result.ok) redirect(target);
  return result;
}

export async function updateEmployeeAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("employees");
    const e = await getOwned(user, "employees", id);
    // an Employee Manager cannot change their own record (salary, status ...)
    if (user.managerEmployeeId === e.id) return { error: "You cannot change your own employee record. Ask the dealer Admin." };
    const salary = canSeeSalary(user);
    const parsed = parseForm(employeeSections("edit", { salary }), formData);
    if ("state" in parsed) return parsed.state;
    const d = data(parsed.values, salary);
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
