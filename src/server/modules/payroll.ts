import "server-only";
import { attendanceSettingsOf, calculateSalary, isMonth, monthName, prevMonth, type AttendanceFacts, type SalaryResult } from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import { money } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import { EMPLOYEE_DEPARTMENTS, type Branch, type Dealer, type Employee, type IncentiveScheme, type SalaryEntry, type SalarySlip } from "@/lib/types";
import type { FormSection } from "@/lib/forms";
import { loadScoped, type SP } from "@/server/common";
import { nameMaps, userCanSee } from "@/server/scope";
import { getStore, type DataStore } from "@/server/store";

/**
 * Monthly payroll of one branch: the preview is calculated live from
 * approved attendance; a finalised slip is a snapshot that no later change
 * (attendance, salary, weekly off) can alter until it is reopened.
 */

export function payrollMonth(sp: SP): string {
  return isMonth(sp.month) ? sp.month! : prevMonth(todayIST().slice(0, 7));
}

export interface PayrollLine {
  employee: Employee;
  slip: SalarySlip | null;
  calc: SalaryResult | null;
  /** why the slip cannot be finalised yet */
  problems: string[];
}

/** Employees who belong in the month: joined by the month end, and active or with attendance / an advance / an incentive in the month. */
function inMonth(e: Employee, month: string, withRecords: Set<string>, withSlip: Set<string>): boolean {
  if (withSlip.has(e.id)) return true;
  if (e.joiningDate && e.joiningDate > `${month}-31`) return false;
  return e.active || withRecords.has(e.id);
}

export async function payrollLines(branch: Branch, month: string, store: DataStore = getStore()): Promise<PayrollLine[]> {
  const [employees, records, slips, entries, schemes] = await Promise.all([
    store.list("employees", { branchId: branch.id }),
    store.list("attendance", { branchId: branch.id, month }),
    store.list("salarySlips", { branchId: branch.id, month }),
    store.list("salaryEntries", { branchId: branch.id, month }),
    store.list("incentiveSchemes", { dealerId: branch.dealerId, branchId: "" }),
  ]);
  const open = schemes
    .filter((s) => (!s.forBranchId || s.forBranchId === branch.id) && s.fromMonth <= month && (!s.toMonth || s.toMonth >= month))
    .sort((a, b) => a.name.localeCompare(b.name));
  const rules = attendanceSettingsOf(branch).weeklyOff;
  const today = todayIST();
  const byEmp = new Map<string, Map<string, AttendanceFacts>>();
  for (const r of records) {
    if (!byEmp.has(r.employeeId)) byEmp.set(r.employeeId, new Map());
    byEmp.get(r.employeeId)!.set(r.date, r);
  }
  const slipOf = new Map(slips.map((s) => [s.employeeId, s]));
  const seen = new Set([...byEmp.keys(), ...entries.filter((x) => x.status === "Active").map((x) => x.employeeId)]);
  return employees
    .filter((e) => inMonth(e, month, seen, new Set(slipOf.keys())))
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode, "en-IN", { numeric: true }))
    .map((e) => {
      const slip = slipOf.get(e.id) ?? null;
      if (slip?.status === "Final") return { employee: e, slip, calc: null, problems: [] };
      const problems: string[] = [];
      const salary = typeof e.salary === "number" && e.salary > 0 ? e.salary : 0;
      if (!salary) problems.push("Monthly salary is not set in the employee master");
      const calc = calculateSalary({
        monthlySalary: salary,
        month,
        weeklyOffRules: rules,
        joiningDate: e.joiningDate,
        records: byEmp.get(e.id) ?? new Map(),
        today,
        entries: entries.filter((x) => x.employeeId === e.id),
        schemes: open.filter((s) => !s.department || s.department === e.department),
      });
      if (calc.workingDays <= 0) problems.push("No working days in the month (check the weekly off)");
      if (calc.issues.length)
        problems.push(
          `${calc.issues.length} date(s) not resolved: ${calc.issues
            .slice(0, 4)
            .map((i) => `${i.date.slice(8)} ${i.problem}`)
            .join("; ")}${calc.issues.length > 4 ? " …" : ""}`,
        );
      else if (calc.netSalary < 0) problems.push(`Advance is ${money(-calc.netSalary)} more than the salary: cancel it in Advance & Incentive and enter that part with a date of the next month`);
      return { employee: e, slip, calc, problems };
    });
}

/** Snapshot stored on finalisation (one slip per employee per month). */
export function slipSnapshot(
  e: Employee,
  dealer: Dealer,
  branch: Branch,
  month: string,
  calc: SalaryResult,
): Omit<SalarySlip, "id" | "createdAt" | "updatedAt" | "status" | "finalizedBy" | "finalizedAt" | "reopenedBy" | "reopenedAt" | "reopenReason" | "history" | "formulaVersion"> {
  return {
    dealerId: e.dealerId,
    branchId: e.branchId,
    employeeId: e.id,
    employeeCode: e.employeeCode,
    employeeName: e.name,
    mobile: e.mobile ?? "",
    designation: e.designation ?? "",
    department: e.department ?? "",
    dealerName: dealer.name,
    branchName: branch.name,
    month,
    monthlySalary: e.salary ?? 0,
    calendarDays: calc.calendarDays,
    weeklyOffDates: calc.weeklyOffDates,
    weeklyOffDays: calc.weeklyOffDays,
    workingDays: calc.workingDays,
    presentDays: calc.presentDays,
    leaveDays: calc.leaveDays,
    halfDays: calc.halfDays,
    absentDays: calc.absentDays,
    notJoinedDays: calc.notJoinedDays,
    markedOffDays: calc.markedOffDays,
    deductionDays: calc.deductionDays,
    perDaySalary: calc.perDaySalary,
    deductionAmount: calc.deductionAmount,
    weeklyOffWorkedDays: calc.weeklyOffWorkedDays,
    weeklyOffPay: calc.weeklyOffPay,
    incentives: calc.incentives,
    incentiveAmount: calc.incentiveAmount,
    advances: calc.advances,
    advanceAmount: calc.advanceAmount,
    netSalary: calc.netSalary,
  };
}

export const payrollColumns: Column[] = [
  { key: "employeeCode", label: "Employee ID", type: "mono", link: true },
  { key: "employeeName", label: "Employee name" },
  { key: "designation", label: "Designation" },
  { key: "salary", label: "Monthly salary", type: "money" },
  { key: "workingDays", label: "Working days", type: "number" },
  { key: "present", label: "Present", type: "number" },
  { key: "leave", label: "Leave", type: "number" },
  { key: "halfDay", label: "Half day", type: "number" },
  { key: "absent", label: "Absent", type: "number" },
  { key: "deductionDays", label: "Deduction days", type: "number" },
  { key: "perDay", label: "Per day", type: "money" },
  { key: "deduction", label: "Deduction", type: "money" },
  { key: "offWorked", label: "Weekly off worked", type: "number" },
  { key: "offPay", label: "Weekly off pay", type: "money" },
  { key: "incentive", label: "Incentive", type: "money" },
  { key: "advance", label: "Advance", type: "money" },
  { key: "net", label: "Net salary", type: "money" },
  { key: "status", label: "Status", type: "badge" },
  { key: "payment", label: "Payment", type: "badge" },
  { key: "problems", label: "To resolve", wrap: true },
  { key: "weeklyOff", label: "Weekly off days", type: "number", exportOnly: true },
  { key: "notJoined", label: "Days before joining", type: "number", exportOnly: true },
  { key: "finalizedBy", label: "Finalised by", exportOnly: true },
  { key: "finalizedAt", label: "Finalised at", type: "timestamp", exportOnly: true },
  { key: "paidOn", label: "Paid on", type: "date", exportOnly: true },
  { key: "paymentMode", label: "Payment mode", exportOnly: true },
  { key: "paymentRef", label: "Payment reference", exportOnly: true },
];

/** Payment state of a final slip ("Unpaid" for older slips without one). */
export function slipPayment(s: Pick<SalarySlip, "paymentStatus"> | null | undefined): "Paid" | "Unpaid" {
  return s?.paymentStatus === "Paid" ? "Paid" : "Unpaid";
}

export interface PayrollView {
  branch: Branch | null;
  month: string;
  rows: Row[];
  stats: Stat[];
  readyIds: string[];
  /** employees whose final slip is not paid yet */
  unpaidIds?: string[];
  problem?: string;
}

/** Branch for payroll: a branch login's own branch, else the chosen one (in scope). */
export async function payrollView(user: SessionUser, sp: SP): Promise<PayrollView> {
  const month = payrollMonth(sp);
  const branchId = user.role === "BRANCH" ? (user.branchId ?? "") : (sp.branch ?? "");
  if (!branchId) return { branch: null, month, rows: [], stats: [], readyIds: [], problem: "Select the dealer and branch, then Apply." };
  const store = getStore();
  const branch = await store.get("branches", branchId);
  if (!branch || !userCanSee(user, { dealerId: branch.dealerId, branchId: branch.id })) return { branch: null, month, rows: [], stats: [], readyIds: [], problem: "Branch not found, or you do not have access to it." };
  if (month > todayIST().slice(0, 7)) return { branch, month, rows: [], stats: [], readyIds: [], problem: `${monthName(month)} has not started yet.` };
  const lines = await payrollLines(branch, month, store);
  const rows: Row[] = lines.map(({ employee: e, slip, calc, problems }) => {
    const final = slip?.status === "Final";
    const s = final ? slip! : null;
    return {
      id: e.id,
      href: final ? `/payroll/${slip!.id}` : `/attendance/register?view=employee&employee=${e.id}&month=${month}`,
      employeeCode: e.employeeCode,
      employeeName: e.name,
      designation: e.designation,
      salary: s ? s.monthlySalary : (e.salary ?? null),
      workingDays: s ? s.workingDays : calc!.workingDays,
      present: s ? s.presentDays : calc!.presentDays,
      leave: s ? s.leaveDays : calc!.leaveDays,
      halfDay: s ? s.halfDays : calc!.halfDays,
      absent: s ? s.absentDays : calc!.absentDays,
      deductionDays: s ? s.deductionDays : calc!.deductionDays,
      perDay: s ? s.perDaySalary : calc!.perDaySalary,
      deduction: s ? s.deductionAmount : calc!.deductionAmount,
      offWorked: s ? (s.weeklyOffWorkedDays ?? 0) : calc!.weeklyOffWorkedDays,
      offPay: s ? (s.weeklyOffPay ?? 0) : calc!.weeklyOffPay,
      incentive: s ? (s.incentiveAmount ?? 0) : calc!.incentiveAmount,
      advance: s ? (s.advanceAmount ?? 0) : calc!.advanceAmount,
      net: s ? s.netSalary : problems.length ? null : calc!.netSalary,
      status: final ? "Final" : problems.length ? "Needs attention" : slip?.status === "Reopened" ? "Reopened – ready" : "Ready",
      problems: problems.join(" · "),
      weeklyOff: s ? s.weeklyOffDays : calc!.weeklyOffDays,
      notJoined: s ? s.notJoinedDays : calc!.notJoinedDays,
      finalizedBy: s ? s.finalizedBy : "",
      finalizedAt: s ? s.finalizedAt : "",
      payment: s ? slipPayment(s) : "",
      paidOn: s?.paidOn ?? "",
      paymentMode: s?.paymentMode ?? "",
      paymentRef: s?.paymentRef ?? "",
    };
  });
  const n = (st: string) => rows.filter((r) => String(r.status).startsWith(st)).length;
  const finalNet = rows.filter((r) => r.status === "Final").reduce((a, r) => a + Number(r.net ?? 0), 0);
  const stats: Stat[] = [
    { label: "Employees", value: String(rows.length), tone: "blue" },
    { label: "Ready to finalise", value: String(n("Ready") + n("Reopened")), tone: "green" },
    { label: "Needs attention", value: String(n("Needs attention")), tone: "orange", sub: "unmarked / pending dates or no salary" },
    { label: "Final slips", value: String(n("Final")), tone: "teal", sub: `net ₹ ${finalNet.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` },
  ];
  const unpaid = rows.filter((r) => r.status === "Final" && r.payment !== "Paid").length;
  if (n("Final")) stats.push({ label: "Paid", value: `${n("Final") - unpaid} / ${n("Final")}`, tone: unpaid ? "orange" : "green", sub: unpaid ? `${unpaid} final slip(s) not paid yet` : "all final slips paid" });
  return {
    branch,
    month,
    rows,
    stats,
    readyIds: rows.filter((r) => r.status === "Ready" || r.status === "Reopened – ready").map((r) => r.id),
    unpaidIds: rows.filter((r) => r.status === "Final" && r.payment !== "Paid").map((r) => r.id),
  };
}

export interface PayrollMonth {
  month: string;
  slips: number;
  net: number;
  paid: number;
  unpaidNet: number;
  lastFinalized: string;
}

/** Payroll history of a branch: final slips per month, newest first (previous months' payroll). */
export async function payrollHistory(user: SessionUser, branch: Branch): Promise<PayrollMonth[]> {
  if (!userCanSee(user, { dealerId: branch.dealerId, branchId: branch.id })) return [];
  const slips = (await getStore().list("salarySlips", { branchId: branch.id })).filter((s) => s.status === "Final");
  const byMonth = new Map<string, PayrollMonth>();
  for (const s of slips) {
    const m = byMonth.get(s.month) ?? { month: s.month, slips: 0, net: 0, paid: 0, unpaidNet: 0, lastFinalized: "" };
    m.slips++;
    m.net += s.netSalary;
    if (slipPayment(s) === "Paid") m.paid++;
    else m.unpaidNet += s.netSalary;
    if (s.finalizedAt > m.lastFinalized) m.lastFinalized = s.finalizedAt;
    byMonth.set(s.month, m);
  }
  return [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 36);
}

// ---------------------------------------------------------------------------
// Advances, incentives and incentive schemes
// ---------------------------------------------------------------------------

export const SALARY_ENTRY_KINDS = ["Advance", "Incentive"] as const;

export const salaryEntrySections: FormSection[] = [
  {
    fields: [
      { name: "kind", label: "Type", type: "select", options: SALARY_ENTRY_KINDS, required: true, hint: "Advance is taken off the salary, incentive is added to it." },
      { name: "employeeId", label: "Employee", type: "select", dynamic: true, required: true },
      { name: "date", label: "Date", type: "date", notFuture: true, required: true, hint: "Counts in the salary of this date's month." },
      { name: "amount", label: "Amount (₹)", type: "money", min: 1, max: 10_000_000, required: true },
      { name: "note", label: "Note", maxLength: 60, placeholder: "e.g. Diwali incentive", hint: "An incentive's note is printed on the salary slip." },
    ],
  },
];

export const salaryEntryColumns: Column[] = [
  { key: "date", label: "Date", type: "date" },
  { key: "employeeCode", label: "Employee ID", type: "mono" },
  { key: "employeeName", label: "Employee name" },
  { key: "kind", label: "Type" },
  { key: "amount", label: "Amount", type: "money" },
  { key: "note", label: "Note", wrap: true },
  { key: "status", label: "Status", type: "badge" },
  { key: "branch", label: "Branch" },
  { key: "enteredBy", label: "Entered by" },
  { key: "cancelledBy", label: "Cancelled by" },
];

/** Advances and incentives of a month within the user's scope, newest first. */
export async function listSalaryEntries(user: SessionUser, sp: SP, month: string): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "salaryEntries", sp, { month }), nameMaps()]);
  const total = (kind: SalaryEntry["kind"]) => money(all.filter((x) => x.kind === kind && x.status === "Active").reduce((a, x) => a + x.amount, 0));
  return {
    rows: all
      .filter((x) => !sp.kind || x.kind === sp.kind)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
      .map((x) => ({ id: x.id, date: x.date, employeeCode: x.employeeCode, employeeName: x.employeeName, kind: x.kind, amount: x.amount, note: x.note, status: x.status, branch: names.branch.get(x.branchId) ?? "—", enteredBy: x.enteredBy, cancelledBy: x.cancelledBy })),
    stats: [
      { label: "Advance", value: total("Advance"), tone: "orange", sub: `taken off the ${monthName(month)} salary` },
      { label: "Incentive entered", value: total("Incentive"), tone: "green", sub: "schemes are added on their own" },
    ],
  };
}

export const ALL = "All";

export const schemeSections: FormSection[] = [
  {
    fields: [
      { name: "name", label: "Scheme name", required: true, maxLength: 60, placeholder: "e.g. 100% Attendance", hint: "Printed on the salary slip." },
      { name: "minAttendance", label: "Attendance needed (%)", type: "number", min: 1, max: 100, required: true, hint: "100 = no leave, absence or half day in the month." },
      { name: "amount", label: "Incentive per employee (₹)", type: "money", min: 1, max: 10_000_000, required: true },
      { name: "forBranchId", label: "Branch", type: "select", dynamic: true, required: true },
      { name: "department", label: "Department", type: "select", options: [{ value: ALL, label: "All departments" }, ...EMPLOYEE_DEPARTMENTS], required: true },
      { name: "fromMonth", label: "From salary month", type: "select", dynamic: true, required: true },
      { name: "toMonth", label: "Last salary month", type: "select", dynamic: true, hint: "Leave empty to keep it running. To stop a scheme, set its last month." },
    ],
  },
];

/** Dealer's schemes, newest first. */
export async function incentiveSchemes(dealerId: string): Promise<IncentiveScheme[]> {
  return (await getStore().list("incentiveSchemes", { dealerId, branchId: "" })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
