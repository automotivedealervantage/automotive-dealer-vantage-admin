"use server";

import type { ActionState } from "@/lib/action-state";
import { assertModule } from "@/server/auth/dal";
import { hashPassword, passwordProblem } from "@/server/auth/password";
import { audit } from "@/server/audit";
import { getOwned, guarded, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import { actorName } from "./attendance";

/**
 * Employee app login, managed by an authorised admin (attendanceManage):
 * the admin sets a temporary password (stored only as a bcrypt hash), the
 * employee can be made to change it at first login, and every change ends
 * the employee's open sessions (sessionVersion).
 */
export async function setEmployeePasswordAction(employeeId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async (): Promise<ActionState> => {
    const user = await assertModule("attendanceManage");
    const e = await getOwned(user, "employees", employeeId);
    if (!e.employeeCode) return { error: "This employee has no Employee ID yet. Save the employee once first." };
    const password = String(formData.get("password") ?? "");
    const confirm = String(formData.get("confirm") ?? "");
    const problem = passwordProblem(password);
    if (problem) return { error: problem, fieldErrors: { password: problem } };
    if (password !== confirm) return { error: "Passwords do not match.", fieldErrors: { confirm: "Passwords do not match." } };
    const mustChange = formData.get("mustChange") === "on";
    const hash = await hashPassword(password);
    const now = new Date().toISOString();
    await getStore().transaction(async (tx) => {
      const login = await tx.get("employeeLogins", e.employeeCode);
      if (login && login.employeeId !== e.id) throw new RuleError(`Employee ID ${e.employeeCode} is already used by another employee. Contact Super Admin.`);
      const fields = { passwordHash: hash, mustChangePassword: mustChange, passwordSetAt: now, passwordSetBy: actorName(user) };
      if (login) await tx.update("employeeLogins", login.id, { ...fields, sessionVersion: (login.sessionVersion ?? 0) + 1 });
      else await tx.create("employeeLogins", { id: e.employeeCode, employeeId: e.id, dealerId: e.dealerId, branchId: e.branchId, ...fields, sessionVersion: 1, lastLoginAt: "" });
    });
    await audit(user, "password", "employee login", e.id, `App password ${mustChange ? "(temporary) " : ""}set for ${e.employeeCode} ${e.name}`, { dealerId: e.dealerId, branchId: e.branchId });
    return { ok: true, message: `Password set. ${e.name} logs in to the attendance app with Employee ID ${e.employeeCode}${mustChange ? " and must change it at first login" : ""}.` };
  });
}

/** Logs the employee out of every device (password stays). */
export async function endEmployeeSessionsAction(employeeId: string): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("attendanceManage");
    const e = await getOwned(user, "employees", employeeId);
    const login = e.employeeCode ? await getStore().get("employeeLogins", e.employeeCode) : null;
    if (!login || login.employeeId !== e.id || !login.passwordHash) return { error: "This employee has no app login." };
    await getStore().update("employeeLogins", login.id, { sessionVersion: (login.sessionVersion ?? 0) + 1 });
    await audit(user, "update", "employee login", e.id, `Signed ${e.employeeCode} out of the attendance app on all devices`, { dealerId: e.dealerId, branchId: e.branchId });
    return { ok: true, message: "Signed out on all devices." };
  });
}

/** Removes the app password (the employee can no longer log in until a new one is set). */
export async function removeEmployeePasswordAction(employeeId: string): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("attendanceManage");
    const e = await getOwned(user, "employees", employeeId);
    const login = e.employeeCode ? await getStore().get("employeeLogins", e.employeeCode) : null;
    if (!login || login.employeeId !== e.id || !login.passwordHash) return { error: "This employee has no app login." };
    await getStore().update("employeeLogins", login.id, { passwordHash: null, sessionVersion: (login.sessionVersion ?? 0) + 1 });
    await audit(user, "password", "employee login", e.id, `App login removed for ${e.employeeCode} ${e.name}`, { dealerId: e.dealerId, branchId: e.branchId });
    return { ok: true, message: "App login removed." };
  });
}

/** Sets the employee's mobile number as a temporary password (must be changed at first login). */
export async function setMobilePasswordAction(employeeId: string): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("attendanceManage");
    const e = await getOwned(user, "employees", employeeId);
    if (!e.employeeCode) return { error: "This employee has no Employee ID yet. Save the employee once first." };
    if (!/^\d{10}$/.test(e.mobile ?? "")) return { error: "The employee has no valid 10-digit mobile number. Set a password instead." };
    const hash = await hashPassword(e.mobile);
    const now = new Date().toISOString();
    await getStore().transaction(async (tx) => {
      const login = await tx.get("employeeLogins", e.employeeCode);
      if (login && login.employeeId !== e.id) throw new RuleError(`Employee ID ${e.employeeCode} is already used by another employee. Contact Super Admin.`);
      const fields = { passwordHash: hash, mustChangePassword: true, passwordSetAt: now, passwordSetBy: actorName(user) };
      if (login) await tx.update("employeeLogins", login.id, { ...fields, sessionVersion: (login.sessionVersion ?? 0) + 1 });
      else await tx.create("employeeLogins", { id: e.employeeCode, employeeId: e.id, dealerId: e.dealerId, branchId: e.branchId, ...fields, sessionVersion: 1, lastLoginAt: "" });
    });
    await audit(user, "password", "employee login", e.id, `Mobile number set as temporary app password for ${e.employeeCode} ${e.name}`, { dealerId: e.dealerId, branchId: e.branchId });
    return { ok: true, message: `Login ready. ${e.name} logs in with Employee ID ${e.employeeCode} and the mobile number as password, and must change it at first login.` };
  });
}
