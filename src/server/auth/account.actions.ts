"use server";

import type { ActionState } from "@/lib/action-state";
import { audit } from "@/server/audit";
import { fail, guarded } from "@/server/common";
import { findAccount, passwordHashFor, passwordMark, sessionUserFor, setPasswordFor } from "./accounts";
import { clearGuard, takeAttempt } from "./guard";
import type { SessionUser } from "@/lib/permissions";
import type { Department } from "@/lib/types";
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

    // someone at an unlocked computer must not be able to guess the password
    const guard = `PW:${user.uid}`;
    if (!(await takeAttempt(guard))) return fail({ currentPassword: "Too many incorrect attempts. Try again after 15 minutes." });

    if (user.department === "EMPLOYEE_MANAGER") return changeManagerPassword(user, current, next, guard);

    const account = await findAccount(user.role, user.username);
    if (!account) throw new AccessError("Account not found.");
    // the department logged in with (a Service-only branch's Sales login works as Service)
    const department = (user.uid.split(":")[2] ?? null) as Department | null;
    const ok = await verifyPassword(current, passwordHashFor(account, department));
    if (!ok) return fail({ currentPassword: "Current password is incorrect." });

    const hash = await hashPassword(next);
    await setPasswordFor(account, department, hash);
    await clearGuard(guard);
    await createSession({ ...sessionUserFor(account, department), pw: passwordMark(hash) }); // this device stays logged in
    await audit(user, "password", "account", user.uid, `Password changed${department ? ` (${department})` : ""}`);
    return { ok: true, message: "Password changed. Every other device using this login is logged out." };
  });
}

/**
 * EMPLOYEE MANAGER: the manager's own employee password (the same one used for
 * the employee app). Other sessions of this employee end; this one is renewed.
 */
async function changeManagerPassword(user: SessionUser, current: string, next: string, guard: string): Promise<ActionState> {
  const store = getStore();
  const employee = user.managerEmployeeId ? await store.get("employees", user.managerEmployeeId) : null;
  const login = employee ? await store.get("employeeLogins", employee.employeeCode) : null;
  if (!employee || !login || login.employeeId !== employee.id) throw new AccessError("Account not found.");
  if (!(await verifyPassword(current, login.passwordHash))) return fail({ currentPassword: "Current password is incorrect." });
  await clearGuard(guard);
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
