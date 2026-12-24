import "server-only";
import { createHash } from "node:crypto";
import { roleAllowedHere } from "@/lib/app";
import type { SessionUser } from "@/lib/permissions";
import type { Branch, Dealer, Department, LoginCredential, SuperAdminUser } from "@/lib/types";
import { normalizeCode } from "@/lib/format";
import { getStore } from "@/server/store";
import { validRootId } from "@/server/store/paths";
import { ensureSuperAdmin } from "./superadmin";

export type LoginType = "SUPER_ADMIN" | "DEALER" | "BRANCH";

export type Account =
  | { kind: "SUPER_ADMIN"; credential: LoginCredential; admin: SuperAdminUser }
  | { kind: "DEALER"; credential: LoginCredential; dealer: Dealer }
  | { kind: "BRANCH"; credential: LoginCredential; branch: Branch; dealer: Dealer };

/**
 * Finds an ACTIVE account for the chosen login type and ID (case-insensitive).
 * Every login ID has one document in `credentials/{LOGIN_ID}`; it names the
 * role and the profile it opens. Only roles served by this app are accepted.
 */
export async function findAccount(loginType: LoginType, rawId: string): Promise<Account | null> {
  if (!roleAllowedHere(loginType)) return null;
  const id = normalizeCode(rawId);
  if (!id || !validRootId(id)) return null;
  if (loginType === "SUPER_ADMIN") await ensureSuperAdmin();
  const store = getStore();
  const credential = await store.get("credentials", id);
  if (!credential || credential.role !== loginType) return null;

  if (credential.role === "SUPER_ADMIN") {
    const admin = await store.get("superAdmins", credential.accountId);
    return admin?.active ? { kind: "SUPER_ADMIN", credential, admin } : null;
  }
  const dealer = await store.get("dealers", credential.dealerId);
  if (!dealer?.active) return null;
  if (credential.role === "DEALER") return { kind: "DEALER", credential, dealer };
  const branch = await store.get("branches", credential.branchId);
  if (!branch?.active || branch.dealerId !== dealer.id) return null;
  return { kind: "BRANCH", credential, branch, dealer };
}

/**
 * The account behind an ID even when its dealer / branch (or Super Admin) is
 * switched off, with what is inactive. Used only after the password is
 * checked, to tell the user why they cannot log in.
 */
export async function findInactiveAccount(loginType: LoginType, rawId: string): Promise<{ account: Account; inactive: "dealer" | "branch" | "user" } | null> {
  if (!roleAllowedHere(loginType)) return null;
  const id = normalizeCode(rawId);
  if (!id || !validRootId(id)) return null;
  const store = getStore();
  const credential = await store.get("credentials", id);
  if (!credential || credential.role !== loginType) return null;
  if (credential.role === "SUPER_ADMIN") {
    const admin = await store.get("superAdmins", credential.accountId);
    return admin && !admin.active ? { account: { kind: "SUPER_ADMIN", credential, admin }, inactive: "user" } : null;
  }
  const dealer = await store.get("dealers", credential.dealerId);
  if (!dealer) return null;
  if (credential.role === "DEALER") return dealer.active ? null : { account: { kind: "DEALER", credential, dealer }, inactive: "dealer" };
  const branch = await store.get("branches", credential.branchId);
  if (!branch || branch.dealerId !== dealer.id) return null;
  if (dealer.active && branch.active) return null;
  return { account: { kind: "BRANCH", credential, branch, dealer }, inactive: dealer.active ? "branch" : "dealer" };
}

function departmentKey(department: Department | null): "sales" | "service" | "admin" | null {
  if (department === "SALES") return "sales";
  if (department === "SERVICE") return "service";
  if (department === "ADMIN") return "admin";
  return null;
}

export function credentialHash(credential: LoginCredential, department: Department | null): string | null {
  if (credential.role === "SUPER_ADMIN") return credential.passwordHash ?? null;
  const key = departmentKey(department);
  return key ? credential.passwords?.[key] ?? null : null;
}

export const passwordHashFor = (account: Account, department: Department | null) => credentialHash(account.credential, department);

/** Goes into the session: when the password changes, every session made with the old one ends. */
export const passwordMark = (hash: string | null) => createHash("sha256").update(hash ?? "").digest("hex").slice(0, 16);

/** Stores a new password hash for the account (and department) in its credential document. */
export async function setPasswordFor(account: Account, department: Department | null, hash: string): Promise<void> {
  const store = getStore();
  if (account.kind === "SUPER_ADMIN") {
    await store.update("credentials", account.credential.id, { passwordHash: hash });
    return;
  }
  const key = departmentKey(department);
  if (!key) throw new Error("Department is required.");
  await store.update("credentials", account.credential.id, { passwords: { ...account.credential.passwords, [key]: hash } });
}

export function mobileFor(account: Account): string {
  if (account.kind === "SUPER_ADMIN") return account.admin.mobile;
  return account.kind === "DEALER" ? account.dealer.mobile : account.branch.mobile;
}

export function sessionUserFor(account: Account, department: Department | null): SessionUser {
  const pw = passwordMark(passwordHashFor(account, department));
  if (account.kind === "SUPER_ADMIN") {
    return {
      uid: account.admin.id,
      role: "SUPER_ADMIN",
      department: null,
      dealerId: null,
      branchId: null,
      username: account.admin.username,
      displayName: "Super Admin",
      dealerName: null,
      branchName: null,
      pw,
    };
  }
  if (account.kind === "DEALER") {
    return {
      uid: `DEALER:${account.dealer.id}:${department}`,
      role: "DEALER",
      department,
      dealerId: account.dealer.id,
      branchId: null,
      username: account.dealer.code,
      displayName: account.dealer.name,
      dealerName: account.dealer.name,
      branchName: null,
      pw,
    };
  }
  return {
    uid: `BRANCH:${account.branch.id}:${department}`,
    role: "BRANCH",
    department,
    dealerId: account.dealer.id,
    branchId: account.branch.id,
    username: account.branch.code,
    displayName: account.branch.name,
    dealerName: account.dealer.name,
    branchName: account.branch.name,
    pw,
  };
}
