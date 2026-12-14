"use server";

import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { digits, normalizeCode } from "@/lib/format";
import type { Department } from "@/lib/types";
import { audit } from "@/server/audit";
import { getStore } from "@/server/store";
import { isQuotaError, QUOTA_MESSAGE } from "@/server/store/quota";
import { APP_ROLES } from "@/lib/app";
import { findAccount, findInactiveAccount, mobileFor, passwordHashFor, sessionUserFor, setPasswordFor, type Account, type LoginType } from "./accounts";
import { getSessionUser, isServiceOnlyBranch } from "./dal";
import { findManager, managerSessionUser } from "./manager";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { createSession, deleteSession } from "./session";
import { SuperAdminSetupError } from "./superadmin";

const MAX_ATTEMPTS = 4;
const LOCK_MINUTES = 15;
const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const RESET_COOKIE = "adv_reset";

const loginSchema = z.object({
  loginType: z.enum(["SUPER_ADMIN", "DEALER", "BRANCH"]).refine((t) => APP_ROLES.includes(t), "This login is not available here."),
  username: z.string().trim().min(1, "Enter your ID.").max(40),
  department: z.enum(["SALES", "SERVICE", "ADMIN", "EMPLOYEE_MANAGER"]).optional(),
  password: z.string().min(1, "Enter your password.").max(128),
  /** EMPLOYEE MANAGER: branch chosen for a dealer ID, and the manager's Employee ID */
  branchId: z.string().trim().max(80).optional(),
  loginId: z.string().trim().max(40).optional(),
});

function guardKey(loginType: LoginType, username: string) {
  return `${loginType}:${username.trim().toUpperCase()}`;
}

async function getGuard(key: string) {
  return getStore().get("loginGuards", key);
}

async function recordFailure(key: string): Promise<{ attempts: number; locked: boolean }> {
  const store = getStore();
  const guard = await getGuard(key);
  const attempts = (guard?.failedAttempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    const lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString();
    if (guard) await store.update("loginGuards", key, { failedAttempts: 0, lockedUntil });
    else await store.create("loginGuards", { id: key, failedAttempts: 0, lockedUntil });
    return { attempts, locked: true };
  }
  if (guard) await store.update("loginGuards", key, { failedAttempts: attempts });
  else await store.create("loginGuards", { id: key, failedAttempts: attempts, lockedUntil: null });
  return { attempts, locked: false };
}

async function clearGuard(key: string) {
  const guard = await getGuard(key);
  if (guard) await getStore().update("loginGuards", key, { failedAttempts: 0, lockedUntil: null });
}

export async function loginAction(prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    return await login(prev, formData);
  } catch (e) {
    unstable_rethrow(e);
    if (!isQuotaError(e)) throw e;
    console.error(e);
    return { error: QUOTA_MESSAGE };
  }
}

const INACTIVE_MESSAGE = "This user is inactive. Please contact the ADV-DMS Super Admin.";

/** Pop-up for a correct ID and password whose dealer / branch is switched off. */
function inactiveState(username: string, inactive: "dealer" | "branch" | "user", name: string, reason = ""): ActionState {
  return {
    error: INACTIVE_MESSAGE,
    popup: {
      title: "User inactive",
      message: `${INACTIVE_MESSAGE} Super Admin can activate it again and reset the password if needed.`,
      rows: [
        { label: "Login ID", value: normalizeCode(username) },
        { label: inactive === "branch" ? "Branch" : inactive === "dealer" ? "Dealer" : "User", value: `${name || "—"} (inactive)` },
        { label: "Reason", value: reason || "Not given" },
      ],
    },
  };
}

async function login(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = loginSchema.safeParse({
    loginType: formData.get("loginType"),
    username: formData.get("username"),
    department: formData.get("department") || undefined,
    password: formData.get("password"),
    branchId: formData.get("branchId") || undefined,
    loginId: formData.get("loginId") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the login details." };
  const { loginType, username, password } = parsed.data;
  if (parsed.data.department === "EMPLOYEE_MANAGER") return managerLogin(loginType, username, parsed.data.branchId ?? "", parsed.data.loginId ?? "", password);
  const department: Department | null = loginType === "SUPER_ADMIN" ? null : parsed.data.department ?? null;
  if (loginType !== "SUPER_ADMIN" && !department) return { error: "Select your department (Sales, Service or Admin)." };

  const key = guardKey(loginType, username);
  const guard = await getGuard(key);
  if (guard?.lockedUntil && Date.parse(guard.lockedUntil) > Date.now()) {
    return { error: "Account temporarily locked after 4 incorrect attempts. Try again after 15 minutes or use Forgot Password." };
  }

  let account: Account | null;
  try {
    account = await findAccount(loginType, username);
  } catch (err) {
    if (err instanceof SuperAdminSetupError) return { error: err.message };
    throw err;
  }
  const serviceOnly = account?.kind === "BRANCH" && isServiceOnlyBranch(account.dealer, account.branch.id);
  if (account?.kind === "BRANCH" && account.branch.serviceEnabled === false && (department === "SERVICE" || (serviceOnly && department === "SALES"))) {
    return { error: "Service is not enabled for this branch (no workshop). Please contact the ADV-DMS Super Admin." };
  }
  const hash = account ? passwordHashFor(account, department) : null;
  if (account && !hash && loginType !== "SUPER_ADMIN") {
    // Keep timing similar, then report the missing department password.
    await verifyPassword(password, null);
    return { error: `${department?.charAt(0)}${department?.slice(1).toLowerCase()} password is not configured for this ID. Contact Super Admin.` };
  }
  const valid = await verifyPassword(password, hash);
  if (!account) {
    // inactive dealer / branch: told only after the right password (no account probing)
    const off = await findInactiveAccount(loginType, username).catch(() => null);
    if (off && (await verifyPassword(password, passwordHashFor(off.account, department)))) {
      await clearGuard(key);
      const a = off.account;
      const owner = a.kind === "SUPER_ADMIN" ? null : a.kind === "BRANCH" && off.inactive === "branch" ? a.branch : a.dealer;
      return inactiveState(username, off.inactive, owner?.name ?? "Super Admin", owner?.inactiveReason ?? "");
    }
  }
  if (!account || !valid) {
    const { attempts, locked } = await recordFailure(key);
    if (locked) return { error: "4 incorrect attempts. Account locked for 15 minutes. Use Forgot Password / OTP Reset." };
    return { error: `Invalid ID or password. Attempt ${attempts}/${MAX_ATTEMPTS}.` };
  }

  await clearGuard(key);
  const user = sessionUserFor(account, department);
  await createSession(user);
  await audit(user, "login", "session", user.uid, `Logged in as ${user.role}${department ? ` (${department})` : ""}`);
  redirect("/dashboard");
}

/**
 * EMPLOYEE MANAGER: Dealer (or Branch) ID + branch + the manager's own Employee ID
 * and employee password. Same lockout as every login (keyed on the Employee ID).
 */
async function managerLogin(loginType: LoginType, username: string, branchId: string, loginId: string, password: string): Promise<ActionState> {
  if (loginType === "SUPER_ADMIN") return { error: "Select Dealer or Branch to log in as Employee Manager." };
  if (!loginId.trim()) return { error: "Enter your Manager User ID (your Employee ID)." };
  if (loginType === "DEALER" && !branchId) return { error: "Select the branch." };
  const key = `MANAGER:${normalizeCode(loginId)}`;
  const guard = await getGuard(key);
  if (guard?.lockedUntil && Date.parse(guard.lockedUntil) > Date.now()) {
    return { error: "Account temporarily locked after 4 incorrect attempts. Try again after 15 minutes or ask your dealer admin to reset your password." };
  }
  const account = await findAccount(loginType, username).catch(() => null);
  const match = account ? await findManager(account, branchId, loginId) : null;
  const valid = await verifyPassword(password, match?.login.passwordHash ?? null);
  if (!account) {
    // dealer switched off: say so once the manager's own ID and password are right
    const off = await findInactiveAccount(loginType, username).catch(() => null);
    if (off?.inactive === "dealer" && off.account.kind !== "SUPER_ADMIN") {
      const login = await getStore().get("employeeLogins", normalizeCode(loginId));
      if (login?.dealerId === off.account.dealer.id && (await verifyPassword(password, login.passwordHash ?? null))) return inactiveState(username, "dealer", off.account.dealer.name, off.account.dealer.inactiveReason ?? "");
    }
  }
  if (!match || !valid) {
    const { attempts, locked } = await recordFailure(key);
    if (locked) return { error: "4 incorrect attempts. Account locked for 15 minutes. Ask your dealer admin to reset your password." };
    return { error: `Invalid ID, branch or password, or no Employee Manager access for this branch. Attempt ${attempts}/${MAX_ATTEMPTS}.` };
  }
  await clearGuard(key);
  const user = managerSessionUser(match);
  await getStore().update("employeeLogins", match.login.id, { lastLoginAt: new Date().toISOString() });
  await createSession(user);
  await audit(user, "login", "session", user.uid, `Logged in as Employee Manager (${match.employee.employeeCode}), ${match.branch.name}`);
  redirect(match.login.mustChangePassword ? "/account?change=1" : "/dashboard");
}

/**
 * Login page helper: active branches of a dealer ID (for the branch dropdown of the
 * employee roles). Only names and codes, like the dealer-name lookup.
 */
export async function loginBranches(loginType: string, username: string): Promise<{ id: string; label: string }[]> {
  if (loginType !== "DEALER" && loginType !== "BRANCH") return [];
  if (!(APP_ROLES as readonly string[]).includes(loginType)) return [];
  const id = String(username ?? "").trim();
  if (!id || id.length > 40) return [];
  const account = await findAccount(loginType, id).catch(() => null);
  if (!account || account.kind === "SUPER_ADMIN") return [];
  if (account.kind === "BRANCH") return [{ id: account.branch.id, label: `${account.branch.name} (${account.branch.code})` }];
  const branches = await getStore().list("branches", { dealerId: account.dealer.id });
  return branches
    .filter((b) => b.active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b) => ({ id: b.id, label: `${b.name} (${b.code})` }));
}

export async function logoutAction(): Promise<void> {
  const user = await getSessionUser();
  if (user) await audit(user, "logout", "session", user.uid, "Logged out");
  await deleteSession();
  redirect("/login?loggedOut=1");
}

/** Login page helper: shows the dealer/branch name for an entered ID (client feature). */
export async function lookupIdentity(loginType: string, username: string): Promise<{ found: boolean; label?: string }> {
  if (!(APP_ROLES as readonly string[]).includes(loginType)) return { found: false };
  const id = String(username ?? "").trim();
  if (!id || id.length > 40) return { found: false };
  const account = await findAccount(loginType as LoginType, id).catch(() => null);
  if (!account) return { found: false };
  if (account.kind === "SUPER_ADMIN") return { found: true, label: "Super Admin" };
  if (account.kind === "DEALER") return { found: true, label: account.dealer.name };
  return { found: true, label: `${account.branch.name} (${account.dealer.name})` };
}

// ---------------------------------------------------------------------------
// Forgot password / OTP reset
// ---------------------------------------------------------------------------

function otpHash(resetId: string, otp: string): string {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "").update(`${resetId}:${otp}`).digest("hex");
}

function identityString(loginType: LoginType, username: string, department: Department | null) {
  return `${loginType}:${username.trim().toUpperCase()}:${department ?? "-"}`;
}

const requestSchema = z.object({
  loginType: z.enum(["SUPER_ADMIN", "DEALER", "BRANCH"]).refine((t) => APP_ROLES.includes(t), "This login is not available here."),
  username: z.string().trim().min(1, "Enter your ID.").max(40),
  department: z.enum(["SALES", "SERVICE", "ADMIN"]).optional(),
  mobile: z.string().trim().min(10, "Enter the registered 10-digit mobile number."),
});

export async function requestOtpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = requestSchema.safeParse({
    loginType: formData.get("loginType"),
    username: formData.get("username"),
    department: formData.get("department") || undefined,
    mobile: formData.get("mobile"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const { loginType, username } = parsed.data;
  const department = loginType === "SUPER_ADMIN" ? null : parsed.data.department ?? null;
  if (loginType !== "SUPER_ADMIN" && !department) return { error: "Select the department whose password you want to reset." };

  // No SMS provider is connected yet, so an OTP could not be delivered.
  // Answer the same way for every ID (no account probing).
  if (!process.env.SMS_PROVIDER) {
    return { ok: false, error: "SMS delivery is not configured yet. Please contact Super Admin to reset your password." };
  }

  const generic: ActionState = {
    ok: true,
    message: "If the ID and registered mobile number match, an OTP has been sent to that mobile number.",
  };
  const account: Account | null = await findAccount(loginType, username).catch(() => null);
  const mobile = digits(parsed.data.mobile).slice(-10);
  if (!account || digits(mobileFor(account)).slice(-10) !== mobile) return generic;

  const store = getStore();
  const otp = String(randomInt(100000, 1000000));
  const reset = await store.create("passwordResets", {
    identity: identityString(loginType, username, department),
    otpHash: "",
    expiresAt: new Date(Date.now() + OTP_MINUTES * 60_000).toISOString(),
    attempts: 0,
    used: false,
  });
  await store.update("passwordResets", reset.id, { otpHash: otpHash(reset.id, otp) });
  (await cookies()).set(RESET_COOKIE, reset.id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/forgot-password",
    maxAge: OTP_MINUTES * 60,
  });

  // TODO(SMS): send `otp` to the registered mobile through the SMS provider.
  void otp;
  return generic;
}

const verifySchema = z.object({
  otp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit OTP."),
  password: z.string(),
  confirm: z.string(),
});

export async function resetPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = verifySchema.safeParse({ otp: formData.get("otp"), password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message, data: { step: "verify" } };
  const { otp, password, confirm } = parsed.data;
  const problem = passwordProblem(password);
  if (problem) return { error: problem, data: { step: "verify" } };
  if (password !== confirm) return { error: "Passwords do not match.", data: { step: "verify" } };

  const cookieStore = await cookies();
  const resetId = cookieStore.get(RESET_COOKIE)?.value;
  const store = getStore();
  const reset = resetId ? await store.get("passwordResets", resetId) : null;
  if (!reset || reset.used || Date.parse(reset.expiresAt) < Date.now()) {
    return { error: "This OTP has expired. Request a new one." };
  }
  if (reset.attempts >= OTP_MAX_ATTEMPTS) return { error: "Too many wrong OTP attempts. Request a new OTP." };

  const expected = Buffer.from(reset.otpHash, "hex");
  const actual = Buffer.from(otpHash(reset.id, otp), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    await store.update("passwordResets", reset.id, { attempts: reset.attempts + 1 });
    return { error: `Incorrect OTP. ${OTP_MAX_ATTEMPTS - reset.attempts - 1} attempt(s) left.`, data: { step: "verify" } };
  }

  const [loginType, username, dept] = reset.identity.split(":") as [LoginType, string, string];
  const department = dept === "-" ? null : (dept as Department);
  const account = await findAccount(loginType, username);
  if (!account) return { error: INACTIVE_MESSAGE };

  await setPasswordFor(account, department, await hashPassword(password));
  await store.update("passwordResets", reset.id, { used: true });
  await clearGuard(guardKey(loginType, username));
  cookieStore.delete({ name: RESET_COOKIE, path: "/forgot-password" });
  await audit(sessionUserFor(account, department), "password", "account", username, "Password reset with OTP");
  return { ok: true, message: "Password changed. You can now log in with the new password.", data: { step: "done" } };
}
