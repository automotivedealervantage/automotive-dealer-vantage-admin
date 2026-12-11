"use server";

import type { ActionState } from "@/lib/action-state";
import { canGrantManager, type SessionUser } from "@/lib/permissions";
import type { Employee } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { hashPassword, passwordProblem } from "@/server/auth/password";
import { audit } from "@/server/audit";
import { getOwned, guarded, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import { actorName } from "./attendance";

/**
 * The login of an Employee Manager (and a manager's own login) is changed only by
 * Super Admin or the dealer Admin: otherwise a branch login or another manager
 * could reset it and take over that manager's access.
 */
function assertLoginControl(user: SessionUser, e: Employee): void {
  if (canGrantManager(user)) return;
  if (user.managerEmployeeId === e.id) throw new RuleError("You cannot change your own login here. Use My account to change your password.");
  if (e.managerAccess?.branchIds.length) throw new RuleError("This employee is an Employee Manager. Only the dealer Admin or Super Admin can change their login.");
}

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
    assertLoginControl(user, e);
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
    assertLoginControl(user, e);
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
    assertLoginControl(user, e);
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
    assertLoginControl(user, e);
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

/**
 * EMPLOYEE MANAGER role of an employee who was created as manager on the New
 * employee page (the only place the role is first given): the branches (of the employee's dealer) they
 * manage and whether they handle payroll. Super Admin and the dealer Admin only.
 */
export async function saveManagerAccessAction(employeeId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async (): Promise<ActionState> => {
    const user = await assertModule("attendanceManage");
    if (!canGrantManager(user)) return { error: "Only the dealer Admin or Super Admin can give Employee Manager access." };
    const e = await getOwned(user, "employees", employeeId);
    if (!e.managerAccess) return { error: "The Employee Manager role is given when the employee is created (Employees > New employee)." };
    const enabled = formData.get("enabled") === "on";
    const wanted = [...new Set(formData.getAll("branchIds").map(String))].slice(0, 100);
    const payroll = formData.get("payroll") === "on";
    const branches = (await getStore().list("branches", { dealerId: e.dealerId })).filter((b) => b.active);
    const valid = wanted.filter((id) => branches.some((b) => b.id === id));
    if (enabled && !valid.length) return { error: "Select at least one branch this manager manages.", fieldErrors: { branchIds: "Select a branch." } };
    if (enabled && !e.active) return { error: "An inactive employee cannot be an Employee Manager." };
    // removed = no branches: the record stays, so the role can be given back later
    const access = { branchIds: enabled ? valid : [], payroll: enabled && payroll, grantedBy: actorName(user), grantedAt: new Date().toISOString() };
    await getStore().update("employees", e.id, { managerAccess: access });
    const names = valid.map((id) => branches.find((b) => b.id === id)?.name).join(", ");
    const before = e.managerAccess?.branchIds.length ? `${e.managerAccess.branchIds.length} branch(es)${e.managerAccess.payroll ? " + payroll" : ""}` : "none";
    await audit(user, "update", "employee manager access", e.id, `Employee Manager access for ${e.employeeCode} ${e.name}: ${before} → ${enabled ? `${names}${payroll ? " + payroll" : ""}` : "removed"}`, { dealerId: e.dealerId, branchId: e.branchId });
    return { ok: true, message: enabled ? `${e.name} can log in as Employee Manager for ${names}${payroll ? ", with payroll" : ""}.` : "Employee Manager access removed." };
  });
}
