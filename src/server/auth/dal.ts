import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { canAccess, type ModuleKey, type SessionUser } from "@/lib/permissions";
import { getStore } from "@/server/store";
import { readSessionToken, SESSION_COOKIE } from "./session";

/**
 * Reads and re-validates the session on every request: the signed cookie
 * must be valid AND the account (and its dealer) must still be active.
 * Deactivating a dealer/branch therefore logs its users out immediately.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token);
  if (!session) return null;

  const store = getStore();
  let grants: SessionUser["grants"] = undefined;
  if (session.role === "SUPER_ADMIN") {
    const admin = await store.get("superAdmins", session.uid);
    if (!admin?.active) return null;
  } else {
    const dealer = session.dealerId ? await store.get("dealers", session.dealerId) : null;
    if (!dealer?.active) return null;
    if (session.role === "BRANCH") {
      const branch = session.branchId ? await store.get("branches", session.branchId) : null;
      if (!branch?.active || branch.dealerId !== dealer.id) return null;
      // what the dealer allows this branch login (attendance settings), always read fresh
      grants = { manageAttendance: !!branch.attendance?.branchCanManage, salary: !!branch.attendance?.branchCanSeeSalary };
    }
  }
  const { iat: _iat, grants: _cookieGrants, ...user } = session;
  void _iat;
  void _cookieGrants;
  return grants ? { ...user, grants } : user;
});

/** Pages: must be logged in. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  // The cookie may still be signed-valid while the account was deactivated;
  // clear it via the sign-out route (avoids a /login <-> /dashboard loop).
  if (!user) redirect("/auth/signout?reason=expired");
  return user;
}

/** Pages: must be logged in and allowed to open the module. */
export async function requireModule(module: ModuleKey): Promise<SessionUser> {
  const user = await requireUser();
  if (!canAccess(user, module)) redirect("/forbidden");
  return user;
}

export class AccessError extends Error {}

/** Server actions / route handlers: throw instead of redirecting. */
export async function assertModule(module: ModuleKey): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AccessError("Your session has expired. Please log in again.");
  if (!canAccess(user, module)) throw new AccessError("You do not have access to this module.");
  return user;
}

export async function assertSuperAdmin(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AccessError("Your session has expired. Please log in again.");
  if (user.role !== "SUPER_ADMIN") throw new AccessError("Only Super Admin can perform this action.");
  return user;
}
