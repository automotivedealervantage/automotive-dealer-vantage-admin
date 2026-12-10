import "server-only";
import type { SessionUser } from "@/lib/permissions";
import type { Branch, Dealer, Employee, EmployeeLogin } from "@/lib/types";
import { normalizeCode } from "@/lib/format";
import { getStore } from "@/server/store";
import { validRootId } from "@/server/store/paths";
import type { Account } from "./accounts";

/**
 * EMPLOYEE MANAGER login: the dealer (or branch) ID chosen on the login page,
 * the branch, and the manager's own Employee ID + employee password. The
 * employee must belong to that dealer, be active, and hold manager access to
 * that branch.
 */
export interface ManagerMatch {
  branch: Branch;
  dealer: Dealer;
  employee: Employee;
  login: EmployeeLogin;
}

/** Active branch of the account for this login (a branch login's own branch, or the branch picked for a dealer). */
export async function loginBranch(account: Account, branchId: string): Promise<Branch | null> {
  if (account.kind === "BRANCH") return account.branch;
  if (account.kind !== "DEALER" || !branchId) return null;
  const branch = await getStore().get("branches", branchId);
  return branch?.active && branch.dealerId === account.dealer.id ? branch : null;
}

/** Login record + employee for an Employee ID inside the given dealer and branch context (null = no such login). */
export async function employeeInContext(account: Account, branch: Branch, rawCode: string): Promise<{ employee: Employee; login: EmployeeLogin } | null> {
  if (account.kind === "SUPER_ADMIN") return null;
  const code = normalizeCode(rawCode);
  if (!code || !validRootId(code)) return null;
  const store = getStore();
  const login = await store.get("employeeLogins", code);
  const employee = login ? await store.get("employees", login.employeeId) : null;
  if (!login?.passwordHash || !employee?.active || employee.employeeCode !== login.id || employee.dealerId !== account.dealer.id) return null;
  return { employee, login };
}

export async function findManager(account: Account, branchId: string, rawCode: string): Promise<ManagerMatch | null> {
  if (account.kind === "SUPER_ADMIN") return null;
  const branch = await loginBranch(account, branchId);
  if (!branch) return null;
  const found = await employeeInContext(account, branch, rawCode);
  if (!found || !found.employee.managerAccess?.branchIds.includes(branch.id)) return null;
  return { ...found, branch, dealer: account.dealer };
}

export function managerSessionUser(m: ManagerMatch): SessionUser {
  return {
    uid: `MANAGER:${m.employee.id}:${m.branch.id}`,
    role: "BRANCH",
    department: "EMPLOYEE_MANAGER",
    dealerId: m.dealer.id,
    branchId: m.branch.id,
    username: m.employee.employeeCode,
    displayName: m.employee.name,
    dealerName: m.dealer.name,
    branchName: m.branch.name,
    managerEmployeeId: m.employee.id,
    sv: m.login.sessionVersion ?? 0,
  };
}
