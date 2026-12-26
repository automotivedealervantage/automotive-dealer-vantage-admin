import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { branchOff, canAccess, dealerLoginOff, type ModuleKey, type SessionUser } from "@/lib/permissions";
import { normalizeCode } from "@/lib/format";
import { getStore } from "@/server/store";
import { credentialHash, passwordMark } from "./accounts";
import { readSessionToken, SESSION_COOKIE } from "./session";

/**
 * Reads and re-validates the session on every request: the signed cookie
 * must be valid AND the account (and its dealer) must still be active.
 * Deactivating a dealer/branch therefore logs its users out immediately.
 */
/** Central Sales model in use and this is not the central branch (Sales / PDI / RTO / Vehicle Master closed). */
export function isServiceOnlyBranch(dealer: { salesModelActive?: boolean; centralSalesBranchId?: string }, branchId: string): boolean {
  return !!dealer.salesModelActive && !!dealer.centralSalesBranchId && dealer.centralSalesBranchId !== branchId;
}

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token);
  if (!session) return null;

  const store = getStore();
  // the password was changed or reset after this session was made: log in again (`pw` is missing only in sessions from before this check)
  if (session.pw) {
    const credential = await store.get("credentials", normalizeCode(session.username));
    if (!credential || passwordMark(credentialHash(credential, session.department)) !== session.pw) return null;
  }
  let grants: SessionUser["grants"] = undefined;
  let mustChange = false;
  let serviceOnly = false;
  let off: string[] | undefined;
  if (session.role === "SUPER_ADMIN") {
    const admin = await store.get("superAdmins", session.uid);
    if (!admin?.active) return null;
  } else {
    const dealer = session.dealerId ? await store.get("dealers", session.dealerId) : null;
    if (!dealer?.active) return null;
    if (session.role === "DEALER") {
      // ids from the short list cache, switches read fresh: a change by Super Admin applies at once
      const ids = (await store.list("branches", { dealerId: dealer.id })).map((b) => b.id);
      const branches = await Promise.all(ids.map((id) => store.get("branches", id)));
      off = dealerLoginOff(dealer, branches.filter((b) => !!b?.active).map((b) => b!));
    }
    if (session.role === "BRANCH") {
      const branch = session.branchId ? await store.get("branches", session.branchId) : null;
      if (!branch?.active || branch.dealerId !== dealer.id) return null;
      off = branchOff(dealer, branch);
      if (session.department === "EMPLOYEE_MANAGER") {
        // EMPLOYEE MANAGER: the employee must still be active, still hold manager access to this
        // branch, and still have the same password (a reset or "sign out everywhere" ends the session)
        const employee = session.managerEmployeeId ? await store.get("employees", session.managerEmployeeId) : null;
        if (!employee?.active || employee.dealerId !== dealer.id || !employee.managerAccess?.branchIds.includes(branch.id)) return null;
        const login = await store.get("employeeLogins", employee.employeeCode);
        if (!login?.passwordHash || login.employeeId !== employee.id || (login.sessionVersion ?? 0) !== session.sv) return null;
        grants = { manageAttendance: true, salary: !!employee.managerAccess.payroll };
        mustChange = !!login.mustChangePassword;
      } else {
        // what the dealer allows this branch login (attendance settings), always read fresh
        grants = { manageAttendance: !!branch.attendance?.branchCanManage, salary: !!branch.attendance?.branchCanSeeSalary };
        serviceOnly = isServiceOnlyBranch(dealer, branch.id);
        // no workshop at this branch: its Service login (and a Sales login turned Service-only) is closed
        if (branch.serviceEnabled === false && (session.department === "SERVICE" || (serviceOnly && session.department === "SALES"))) return null;
      }
    }
  }
  const { iat: _iat, pw: _pw, grants: _cookieGrants, mustChange: _cookieMustChange, serviceOnly: _cookieServiceOnly, ...user } = session as typeof session & { serviceOnly?: boolean };
  void _iat;
  void _pw;
  void _cookieGrants;
  void _cookieMustChange;
  void _cookieServiceOnly;
  // the Sales login of a Service-only branch keeps working, with Service permissions only
  const department = serviceOnly && user.department === "SALES" ? "SERVICE" : user.department;
  return { ...user, department, ...(grants ? { grants } : {}), ...(mustChange ? { mustChange } : {}), ...(serviceOnly ? { serviceOnly } : {}), off };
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
  // an EMPLOYEE MANAGER on a temporary password must set their own first (My account)
  if (user.mustChange) redirect("/account?change=1");
  if (!canAccess(user, module)) redirect("/forbidden");
  return user;
}

export class AccessError extends Error {}

/** Server actions / route handlers: throw instead of redirecting. */
export async function assertModule(module: ModuleKey): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AccessError("Your session has expired. Please log in again.");
  if (user.mustChange) throw new AccessError("Change your temporary password first (My account).");
  if (!canAccess(user, module)) throw new AccessError("You do not have access to this module.");
  return user;
}

export async function assertSuperAdmin(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AccessError("Your session has expired. Please log in again.");
  if (user.role !== "SUPER_ADMIN") throw new AccessError("Only Super Admin can perform this action.");
  return user;
}
