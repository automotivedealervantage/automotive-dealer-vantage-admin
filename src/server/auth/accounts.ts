import "server-only";
import type { SessionUser } from "@/lib/permissions";
import type { Branch, Dealer, Department, SuperAdminUser } from "@/lib/types";
import { normalizeCode } from "@/lib/format";
import { getStore } from "@/server/store";
import { ensureSuperAdmin } from "./superadmin";

export type LoginType = "SUPER_ADMIN" | "DEALER" | "BRANCH";

export type Account =
  | { kind: "SUPER_ADMIN"; admin: SuperAdminUser }
  | { kind: "DEALER"; dealer: Dealer }
  | { kind: "BRANCH"; branch: Branch; dealer: Dealer };

/** Finds an ACTIVE account for the chosen login type and ID (case-insensitive). */
export async function findAccount(loginType: LoginType, rawId: string): Promise<Account | null> {
  const id = normalizeCode(rawId);
  if (!id) return null;
  const store = getStore();
  if (loginType === "SUPER_ADMIN") {
    await ensureSuperAdmin();
    const admin = (await store.list("superAdmins")).find((a) => normalizeCode(a.username) === id);
    return admin?.active ? { kind: "SUPER_ADMIN", admin } : null;
  }
  if (loginType === "DEALER") {
    const dealer = (await store.list("dealers")).find((d) => normalizeCode(d.code) === id);
    return dealer?.active ? { kind: "DEALER", dealer } : null;
  }
  const branch = (await store.list("branches")).find((b) => normalizeCode(b.code) === id);
  if (!branch?.active) return null;
  const dealer = await store.get("dealers", branch.dealerId);
  return dealer?.active ? { kind: "BRANCH", branch, dealer } : null;
}

export function passwordHashFor(account: Account, department: Department | null): string | null {
  if (account.kind === "SUPER_ADMIN") return account.admin.passwordHash;
  const pw = account.kind === "DEALER" ? account.dealer.passwords : account.branch.passwords;
  if (department === "SALES") return pw.sales ?? null;
  if (department === "SERVICE") return pw.service ?? null;
  if (department === "ADMIN") return pw.admin ?? null;
  return null;
}

export function mobileFor(account: Account): string {
  if (account.kind === "SUPER_ADMIN") return account.admin.mobile;
  return account.kind === "DEALER" ? account.dealer.mobile : account.branch.mobile;
}

export function sessionUserFor(account: Account, department: Department | null): SessionUser {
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
  };
}
