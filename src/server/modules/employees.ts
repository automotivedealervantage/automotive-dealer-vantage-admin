import "server-only";
import type { FormSection, Option } from "@/lib/forms";
import { canAccess, type SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import { EMPLOYEE_DEPARTMENTS, EMPLOYEE_DESIGNATIONS, type Employee, type EmployeeDesignation } from "@/lib/types";
import { loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { getStore, type DataStore } from "@/server/store";

/**
 * Workshop employees of a branch. Job cards pick their service advisor and
 * technician from here, so names are spelled the same everywhere.
 */
/**
 * Employee Master form. `salary`: only users who may see salaries (payroll)
 * get the salary field; for everyone else it is neither shown nor changed.
 */
/** Choices for the employee's attendance-app login on the New employee form. */
export const APP_LOGIN_CHOICES = ["Mobile number as password", "Set a password", "Not now"] as const;
/** Role of the new employee's login: self-service only, or also EMPLOYEE MANAGER of the branch. */
export const EMPLOYEE_ROLES = ["Employee", "Employee Manager"] as const;

export function employeeSections(mode: "create" | "edit", opts: { salary: boolean; login?: boolean; manager?: boolean } = { salary: true }): FormSection[] {
  return [
    {
      title: "Employee",
      fields: [
        ...(mode === "edit"
          ? [{ name: "employeeCode", label: "Employee ID", readOnly: true, hint: "Given automatically (first 4 letters of the name + running number) and unique in the DMS. It is also the employee's login ID for the attendance app." }]
          : []),
        { name: "name", label: "Employee name", required: true, maxLength: 80, hint: mode === "create" ? "The Employee ID is made from the name, e.g. DHARMESH → DHAR01." : undefined },
        { name: "mobile", label: "Mobile number", type: "mobile", required: true },
        ...(mode === "create" && opts.manager
          ? [
              {
                name: "role",
                label: "Role",
                type: "select" as const,
                options: EMPLOYEE_ROLES,
                required: true,
                hint: "Employee: only their own attendance and salary slips. Employee Manager: also manages the employees, attendance and payroll of the branch selected above.",
              },
              {
                name: "managerPayroll",
                label: "Salary / payroll access",
                type: "select" as const,
                options: ["Yes", "No"],
                showIf: { field: "role", in: ["Employee Manager"] },
                requiredIf: { field: "role", in: ["Employee Manager"] },
                hint: "Yes: can see and change salaries, finalise payroll and mark it paid.",
              },
            ]
          : []),
        { name: "department", label: "Department", type: "select", options: EMPLOYEE_DEPARTMENTS, required: true },
        { name: "designation", label: "Designation", type: "select", options: EMPLOYEE_DESIGNATIONS, required: true },
        { name: "joiningDate", label: "Date of joining", type: "date", hint: "Salary of the joining month counts from this date." },
      ],
    },
    {
      title: opts.salary ? "Salary & status" : "Status",
      fields: [
        ...(opts.salary ? [{ name: "salary", label: "Monthly salary (₹)", type: "money" as const, hint: "Fixed monthly salary used by payroll." }] : []),
        { name: "active", label: "Status", type: "select", options: ["Active", "Inactive"], required: true, hint: "Inactive employees cannot log in or punch, and are not offered on new job cards." },
      ],
    },
    ...(mode === "create" && opts.login
      ? [
          {
            title: "Employee login",
            fields: [
              {
                name: "appLogin",
                label: "Employee login",
                type: "select" as const,
                options: APP_LOGIN_CHOICES,
                required: true,
                hint: "The employee logs in with the Employee ID (choose Employee on the login page) and must change this password at first login.",
              },
              {
                name: "appPassword",
                label: "Temporary password",
                type: "password" as const,
                showIf: { field: "appLogin", in: ["Set a password"] },
                requiredIf: { field: "appLogin", in: ["Set a password"] },
                maxLength: 128,
                hint: "At least 8 characters with letters and numbers.",
              },
            ],
          },
        ]
      : []),
  ];
}

/** Whether the user may see / change salaries. */
export const canSeeSalary = (user: SessionUser) => canAccess(user, "payroll");

/**
 * Employee ID (= employee code) that is free in the whole DMS: the branch's
 * next running number, moved on while the code is already taken anywhere.
 * Reads only, so it can run at the start of a transaction.
 */
export async function freeEmployeeCode(tx: DataStore, name: string, firstSerial: number, taken: Set<string>): Promise<{ code: string; serial: number }> {
  for (let serial = firstSerial; serial < firstSerial + 200; serial++) {
    const code = employeeCode(name, serial);
    if (taken.has(code)) continue;
    if (await tx.get("employeeLogins", code)) continue;
    return { code, serial };
  }
  throw new Error("No free employee code found.");
}

/** Every employee code in use (for the uniqueness check above). */
export async function takenEmployeeCodes(): Promise<Set<string>> {
  const all = await getStore().list("employees", undefined, { fields: ["employeeCode"] });
  return new Set(all.map((e) => e.employeeCode).filter(Boolean));
}

/** Reserves the Employee ID in the login register, with a temporary password when one is given. Write only. */
export async function reserveEmployeeId(
  tx: DataStore,
  e: Pick<Employee, "id" | "employeeCode" | "dealerId" | "branchId">,
  login?: { passwordHash: string; passwordSetAt: string; passwordSetBy: string },
): Promise<void> {
  await tx.create("employeeLogins", {
    id: e.employeeCode,
    employeeId: e.id,
    dealerId: e.dealerId,
    branchId: e.branchId,
    passwordHash: login?.passwordHash ?? null,
    mustChangePassword: true,
    sessionVersion: login ? 1 : 0,
    passwordSetAt: login?.passwordSetAt ?? "",
    passwordSetBy: login?.passwordSetBy ?? "",
    lastLoginAt: "",
  });
}

/** Letters of the name, uppercase, first 4 (DHARMESH -> DHAR). */
export function employeeCodePrefix(name: string): string {
  const letters = name.toUpperCase().replace(/[^A-Z]/g, "");
  return (letters || "EMP").slice(0, 4);
}

/** Running number already used in a branch (from codeSerial, or the digits at the end of an older code). */
export function employeeSerial(e: Pick<Employee, "codeSerial" | "employeeCode">): number {
  if (e.codeSerial) return e.codeSerial;
  const m = /(\d+)$/.exec(e.employeeCode ?? "");
  return m ? Number(m[1]) : 0;
}

export function employeeCode(name: string, serial: number): string {
  return `${employeeCodePrefix(name)}${String(serial).padStart(2, "0")}`;
}

export const employeeColumns: Column[] = [
  { key: "employeeCode", label: "Employee ID", type: "mono", link: true },
  { key: "name", label: "Employee name" },
  { key: "mobile", label: "Mobile" },
  { key: "department", label: "Department" },
  { key: "designation", label: "Designation" },
  { key: "joiningDate", label: "Date of joining", type: "date" },
  { key: "salary", label: "Monthly salary", type: "money", total: true },
  { key: "status", label: "Status", type: "badge" },
  { key: "appLogin", label: "Employee login" },
  { key: "manager", label: "Employee Manager" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

/** Columns the user may see (salary only for payroll users). */
export function employeeColumnsFor(user: SessionUser): Column[] {
  return canSeeSalary(user) ? employeeColumns : employeeColumns.filter((c) => c.key !== "salary");
}

export async function listEmployees(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names, logins] = await Promise.all([loadScoped(user, "employees", sp), nameMaps(), employeeLoginStates(user)]);
  const salary = canSeeSalary(user);
  const list = all
    .filter((e) => !sp.designation || e.designation === sp.designation)
    .filter((e) => !sp.department || e.department === sp.department)
    .filter((e) => !sp.status || (sp.status === "Active") === e.active)
    .filter((e) => !sp.role || (sp.role === "Employee Manager") === !!e.managerAccess?.branchIds.length)
    .filter((e) => !sp.login || (sp.login === "Login set") === logins.has(e.id))
    .filter((e) => matches(sp.q, e.name, e.employeeCode, e.mobile))
    .sort((a, b) => Number(b.active) - Number(a.active) || employeeSerial(a) - employeeSerial(b) || a.name.localeCompare(b.name));
  const rows: Row[] = list.map((e) => ({
    id: e.id,
    href: `/employees/${e.id}`,
    name: e.name,
    department: e.department ?? "",
    designation: e.designation,
    employeeCode: e.employeeCode,
    mobile: e.mobile,
    joiningDate: e.joiningDate ?? "",
    salary: salary ? e.salary ?? null : null,
    status: e.active ? "Active" : "Inactive",
    appLogin: logins.has(e.id) ? (e.active ? logins.get(e.id) : "Blocked (inactive)") : "Not set",
    manager: e.managerAccess?.branchIds.length ? `Yes (${e.managerAccess.branchIds.length} branch${e.managerAccess.branchIds.length > 1 ? "es" : ""}${e.managerAccess.payroll ? " + payroll" : ""})` : "",
    branch: names.branch.get(e.branchId) ?? "—",
    dealer: names.dealer.get(e.dealerId) ?? "—",
  }));
  const active = all.filter((e) => e.active);
  const by = (d: EmployeeDesignation) => active.filter((e) => e.designation === d).length;
  const stats: Stat[] = [
    { label: "Active employees", value: String(active.length), tone: "blue", sub: `${all.length - active.length} inactive` },
    { label: "Service advisors", value: String(by("Service Advisor")), tone: "green", href: "/employees?designation=Service+Advisor&status=Active" },
    { label: "Technicians", value: String(by("Technician")), tone: "orange", href: "/employees?designation=Technician&status=Active" },
    { label: "Other staff", value: String(active.length - by("Service Advisor") - by("Technician")), tone: "gray" },
  ];
  return { rows, stats };
}

/** Active employees of one designation as select options, grouped by branch (for dependent selects). */
export async function employeeOptions(user: SessionUser, designation: EmployeeDesignation): Promise<Option[]> {
  const { rows } = await loadScoped(user, "employees");
  return rows
    .filter((e) => e.active && e.designation === designation)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => ({ value: e.id, label: e.employeeCode ? `${e.name} (${e.employeeCode})` : e.name, group: e.branchId }));
}

/**
 * The employee picked on a job card: must be in the job card's branch and of
 * the right designation. An inactive employee is accepted only when the job
 * card already had them (editing an older job card).
 */
export async function pickEmployee(id: string, branchId: string, designation: EmployeeDesignation, currentId?: string): Promise<Employee | null | "invalid"> {
  if (!id) return null;
  const e = await getStore().get("employees", id);
  if (!e || e.branchId !== branchId || e.designation !== designation) return "invalid";
  if (!e.active && id !== currentId) return "invalid";
  return e;
}

/** Employee app login state per employee id ("Active", "Must change password"). */
export async function employeeLoginStates(user: SessionUser): Promise<Map<string, string>> {
  const where = user.role === "SUPER_ADMIN" ? undefined : user.role === "DEALER" ? { dealerId: user.dealerId ?? "" } : { branchId: user.branchId ?? "" };
  const list = await getStore().list("employeeLogins", where);
  return new Map(list.filter((l) => l.passwordHash).map((l) => [l.employeeId, l.mustChangePassword ? "Temporary password" : "Active"]));
}
