import "server-only";
import { digits, normalizeCode } from "@/lib/format";
import { getStore } from "@/server/store";
import { hashPassword, passwordProblem } from "./password";

/**
 * The Super Admin account. Instead of a hard-coded default password, the
 * first Super Admin is created from server environment variables:
 *
 *   SUPERADMIN_ID        login ID (default SUPERADMIN)
 *   SUPERADMIN_PASSWORD  initial password (letters + numbers, 8+ characters)
 *   SUPERADMIN_MOBILE    registered mobile for Forgot Password / OTP reset
 *
 * Stored as:
 *   superAdmins/superadmin          profile (login ID, mobile, active)
 *   credentials/{SUPERADMIN_ID}     role SUPER_ADMIN + password hash
 *
 * Created once. After that the password lives (hashed) in Firestore and is
 * changed from My Account, exactly like the other logins.
 */

export const SUPERADMIN_DOC_ID = "superadmin";

export class SuperAdminSetupError extends Error {}

let ensuring: Promise<void> | null = null;

export function superAdminIdFromEnv(): string {
  return normalizeCode(process.env.SUPERADMIN_ID || "SUPERADMIN");
}

async function createFromEnv(): Promise<void> {
  const store = getStore();
  const existing = await store.get("superAdmins", SUPERADMIN_DOC_ID);
  if (existing && (await store.get("credentials", normalizeCode(existing.username)))) return;

  // Older layout kept the hash on the profile: carry it over instead of resetting it.
  const legacyHash = (existing as unknown as { passwordHash?: string } | null)?.passwordHash ?? null;
  let passwordHash = legacyHash;
  if (!passwordHash) {
    const password = process.env.SUPERADMIN_PASSWORD ?? "";
    const problem = password ? passwordProblem(password) : "SUPERADMIN_PASSWORD is not set.";
    if (problem) throw new SuperAdminSetupError(`Super Admin is not set up on the server: ${problem}`);
    passwordHash = await hashPassword(password);
  }

  await store.transaction(async (tx) => {
    const admin = await tx.get("superAdmins", SUPERADMIN_DOC_ID);
    const loginId = admin ? normalizeCode(admin.username) : superAdminIdFromEnv();
    const credential = await tx.get("credentials", loginId);
    if (credential && credential.role !== "SUPER_ADMIN") {
      throw new SuperAdminSetupError(`Login ID ${loginId} is already used by a ${credential.role.toLowerCase()} account.`);
    }
    if (!admin) {
      await tx.create("superAdmins", {
        id: SUPERADMIN_DOC_ID,
        username: loginId,
        mobile: digits(process.env.SUPERADMIN_MOBILE ?? "").slice(-10),
        active: true,
      });
    }
    if (!credential) {
      await tx.create("credentials", {
        id: loginId,
        role: "SUPER_ADMIN",
        accountId: SUPERADMIN_DOC_ID,
        dealerId: "",
        branchId: "",
        passwords: {},
        passwordHash,
      });
    }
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
