import "server-only";
import type { FormSection, Option } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import { EMPLOYEE_DESIGNATIONS, type Employee, type EmployeeDesignation } from "@/lib/types";
import { loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

/**
 * Workshop employees of a branch. Job cards pick their service advisor and
 * technician from here, so names are spelled the same everywhere.
 */
export const employeeSections: FormSection[] = [
  {
    title: "Employee",
    fields: [
      { name: "name", label: "Name", required: true, maxLength: 80 },
      { name: "designation", label: "Designation", type: "select", options: EMPLOYEE_DESIGNATIONS, required: true },
      { name: "employeeCode", label: "Employee code", uppercase: true, maxLength: 20 },
      { name: "mobile", label: "Mobile", type: "mobile" },
      { name: "active", label: "Status", type: "select", options: ["Active", "Inactive"], required: true, hint: "Inactive employees are no longer offered on new job cards." },
    ],
  },
];

export const employeeColumns: Column[] = [
  { key: "name", label: "Name", link: true },
  { key: "designation", label: "Designation" },
  { key: "employeeCode", label: "Code", type: "mono" },
  { key: "mobile", label: "Mobile" },
  { key: "status", label: "Status", type: "badge" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

export async function listEmployees(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "employees", sp), nameMaps()]);
  const list = all
    .filter((e) => !sp.designation || e.designation === sp.designation)
    .filter((e) => !sp.status || (sp.status === "Active") === e.active)
    .filter((e) => matches(sp.q, e.name, e.employeeCode, e.mobile))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  const rows: Row[] = list.map((e) => ({
    id: e.id,
    href: `/employees/${e.id}`,
    name: e.name,
    designation: e.designation,
    employeeCode: e.employeeCode,
    mobile: e.mobile,
    status: e.active ? "Active" : "Inactive",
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
