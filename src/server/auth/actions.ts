"use server";

import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { digits, maskMobile } from "@/lib/format";
import type { Department } from "@/lib/types";
import { audit } from "@/server/audit";
import { getStore } from "@/server/store";
import { findAccount, mobileFor, passwordHashFor, sessionUserFor, type Account, type LoginType } from "./accounts";
import { getSessionUser } from "./dal";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { createSession, deleteSession } from "./session";
import { SuperAdminSetupError } from "./superadmin";

const MAX_ATTEMPTS = 4;
const LOCK_MINUTES = 15;
const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const RESET_COOKIE = "adv_reset";

const loginSchema = z.object({
  loginType: z.enum(["SUPER_ADMIN", "DEALER", "BRANCH"]),
  username: z.string().trim().min(1, "Enter your ID.").max(40),
  department: z.enum(["SALES", "SERVICE", "ADMIN"]).optional(),
  password: z.string().min(1, "Enter your password.").max(128),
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

export async function loginAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = loginSchema.safeParse({
    loginType: formData.get("loginType"),
    username: formData.get("username"),
    department: formData.get("department") || undefined,
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the login details." };
  const { loginType, username, password } = parsed.data;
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
  const hash = account ? passwordHashFor(account, department) : null;
  if (account && !hash && loginType !== "SUPER_ADMIN") {
    // Keep timing similar, then report the missing department password.
    await verifyPassword(password, null);
    return { error: `${department?.charAt(0)}${department?.slice(1).toLowerCase()} password is not configured for this ID. Contact Super Admin.` };
  }
  const valid = await verifyPassword(password, hash);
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

export async function logoutAction(): Promise<void> {
  const user = await getSessionUser();
  if (user) await audit(user, "logout", "session", user.uid, "Logged out");
  await deleteSession();
  redirect("/login?loggedOut=1");
}

/** Login page helper: shows the dealer/branch name for an entered ID (client feature). */
export async function lookupIdentity(loginType: string, username: string): Promise<{ found: boolean; label?: string }> {
  if (!["SUPER_ADMIN", "DEALER", "BRANCH"].includes(loginType)) return { found: false };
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
  loginType: z.enum(["SUPER_ADMIN", "DEALER", "BRANCH"]),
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

  // No SMS provider is connected yet. In the local demo store the OTP is
  // shown on screen (like the client's development OTP); otherwise the user
  // is told to contact Super Admin.
  if (store.kind === "local") {
    return { ...generic, message: `Demo mode: SMS is not connected, so the OTP for ${maskMobile(mobile)} is shown here.`, data: { devOtp: otp, step: "verify" } };
  }
  return { ok: false, error: "SMS delivery is not configured yet. Please contact Super Admin to reset your password." };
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
  if (!account) return { error: "Account is no longer active. Contact Super Admin." };

  const hash = await hashPassword(password);
  if (account.kind === "SUPER_ADMIN") {
    await store.update("superAdmins", account.admin.id, { passwordHash: hash });
  } else {
    const key = department === "SALES" ? "sales" : department === "SERVICE" ? "service" : "admin";
    if (account.kind === "DEALER") {
      await store.update("dealers", account.dealer.id, { passwords: { ...account.dealer.passwords, [key]: hash } });
    } else {
      await store.update("branches", account.branch.id, { passwords: { ...account.branch.passwords, [key]: hash } });
    }
  }
  await store.update("passwordResets", reset.id, { used: true });
  await clearGuard(guardKey(loginType, username));
  cookieStore.delete({ name: RESET_COOKIE, path: "/forgot-password" });
  await audit(sessionUserFor(account, department), "password", "account", username, "Password reset with OTP");
  return { ok: true, message: "Password changed. You can now log in with the new password.", data: { step: "done" } };
}
