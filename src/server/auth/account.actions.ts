"use server";

import type { ActionState } from "@/lib/action-state";
import { audit } from "@/server/audit";
import { fail, guarded } from "@/server/common";
import { getStore } from "@/server/store";
import { findAccount, passwordHashFor } from "./accounts";
import { AccessError, getSessionUser } from "./dal";
import { hashPassword, passwordProblem, verifyPassword } from "./password";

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

    const account = await findAccount(user.role, user.username);
    if (!account) throw new AccessError("Account not found.");
    const ok = await verifyPassword(current, passwordHashFor(account, user.department));
    if (!ok) return fail({ currentPassword: "Current password is incorrect." });

    const hash = await hashPassword(next);
    const store = getStore();
    const key = user.department === "SALES" ? "sales" : user.department === "SERVICE" ? "service" : "admin";
    if (account.kind === "SUPER_ADMIN") await store.update("superAdmins", account.admin.id, { passwordHash: hash });
    else if (account.kind === "DEALER") await store.update("dealers", account.dealer.id, { passwords: { ...account.dealer.passwords, [key]: hash } });
    else await store.update("branches", account.branch.id, { passwords: { ...account.branch.passwords, [key]: hash } });
    await audit(user, "password", "account", user.uid, `Password changed${user.department ? ` (${user.department})` : ""}`);
    return { ok: true, message: "Password changed. Use the new password next time you log in." };
  });
}
