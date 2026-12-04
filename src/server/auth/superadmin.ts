import "server-only";
import { digits, normalizeCode } from "@/lib/format";
import { getStore } from "@/server/store";
import { hashPassword, passwordProblem } from "./password";

/**
 * The Super Admin account, as in the client's app (users table, username
 * SUPERADMIN). Instead of the client's hard-coded default password, the
 * first Super Admin is created from server environment variables:
 *
 *   SUPERADMIN_ID        login ID (default SUPERADMIN)
 *   SUPERADMIN_PASSWORD  initial password (letters + numbers, 8+ characters)
 *   SUPERADMIN_MOBILE    registered mobile for Forgot Password / OTP reset
 *
 * The account is created once, when nobody has logged in as Super Admin yet.
 * After that the password lives (hashed) in the database and is changed from
 * My Account or with the OTP reset, exactly like the other logins.
 */

export const SUPERADMIN_DOC_ID = "superadmin";

export class SuperAdminSetupError extends Error {}

let ensuring: Promise<void> | null = null;

export function superAdminIdFromEnv(): string {
  return normalizeCode(process.env.SUPERADMIN_ID || "SUPERADMIN");
}

async function createFromEnv(): Promise<void> {
  const store = getStore();
  if (await store.get("superAdmins", SUPERADMIN_DOC_ID)) return;
  const password = process.env.SUPERADMIN_PASSWORD ?? "";
  const problem = password ? passwordProblem(password) : "SUPERADMIN_PASSWORD is not set.";
  if (problem) throw new SuperAdminSetupError(`Super Admin is not set up on the server: ${problem}`);
  const passwordHash = await hashPassword(password);
  await store.transaction(async (tx) => {
    if (await tx.get("superAdmins", SUPERADMIN_DOC_ID)) return;
    await tx.create("superAdmins", {
      id: SUPERADMIN_DOC_ID,
      username: superAdminIdFromEnv(),
      passwordHash,
      mobile: digits(process.env.SUPERADMIN_MOBILE ?? "").slice(-10),
      active: true,
    });
  });
}

/** Creates the Super Admin from the environment if it does not exist yet (idempotent). */
export async function ensureSuperAdmin(): Promise<void> {
  ensuring ??= createFromEnv().catch((err) => {
    ensuring = null;
    throw err;
  });
  return ensuring;
}
