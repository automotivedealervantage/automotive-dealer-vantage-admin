"use server";

import type { ActionState } from "@/lib/action-state";
import { audit } from "@/server/audit";
import { fail, guarded } from "@/server/common";
import { findAccount, passwordHashFor, setPasswordFor } from "./accounts";
import type { SessionUser } from "@/lib/permissions";
import { getStore } from "@/server/store";
import { AccessError, getSessionUser } from "./dal";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { createSession } from "./session";

/** Changes the password of the logged-in identity (Super Admin, or the dealer/branch department used to log in). */
export async function changePasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await getSessionUser();
    if (!user) throw new AccessError("Your session has expired. Please log in again.");
    const current = String(formData.get("currentPassword") ?? "");
    const next = String(formData.get("newPassword") ?? "");
    const confirm = String(formData.get("confirmPassword") ?? "");
    if (!current) return fail({ currentPassword: "Enter your current password." });
    const problem = passwordProblem(next);
    if (problem) return fail({ newPassword: problem });
    if (next !== confirm) return fail({ confirmPassword: "Passwords do not match." });
    if (next === current) return fail({ newPassword: "The new password must be different." });

    if (user.department === "EMPLOYEE_MANAGER") return changeManagerPassword(user, current, next);

    const account = await findAccount(user.role, user.username);
    if (!account) throw new AccessError("Account not found.");
    const ok = await verifyPassword(current, passwordHashFor(account, user.department));
    if (!ok) return fail({ currentPassword: "Current password is incorrect." });

    await setPasswordFor(account, user.department, await hashPassword(next));
    await audit(user, "password", "account", user.uid, `Password changed${user.department ? ` (${user.department})` : ""}`);
    return { ok: true, message: "Password changed. Use the new password next time you log in." };
  });
}

/**
 * EMPLOYEE MANAGER: the manager's own employee password (the same one used for
 * the employee app). Other sessions of this employee end; this one is renewed.
 */
async function changeManagerPassword(user: SessionUser, current: string, next: string): Promise<ActionState> {
  const store = getStore();
  const employee = user.managerEmployeeId ? await store.get("employees", user.managerEmployeeId) : null;
  const login = employee ? await store.get("employeeLogins", employee.employeeCode) : null;
  if (!employee || !login || login.employeeId !== employee.id) throw new AccessError("Account not found.");
  if (!(await verifyPassword(current, login.passwordHash))) return fail({ currentPassword: "Current password is incorrect." });
  const sv = (login.sessionVersion ?? 0) + 1;
  await store.update("employeeLogins", login.id, {
    passwordHash: await hashPassword(next),
    mustChangePassword: false,
    sessionVersion: sv,
    passwordSetAt: new Date().toISOString(),
    passwordSetBy: `${login.id} (self)`,
  });
  const { grants: _g, mustChange: _m, ...rest } = user;
  void _g;
  void _m;
  await createSession({ ...rest, sv });
  await audit(user, "password", "employee login", employee.id, `Password changed by ${employee.employeeCode} (Employee Manager)`, { dealerId: employee.dealerId, branchId: employee.branchId });
  return { ok: true, message: "Password changed. It is also your employee app password." };
}
