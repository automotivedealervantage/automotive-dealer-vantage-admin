import "server-only";
import { monthName } from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import { canAccess, type SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat, Tone } from "@/lib/table";
import { loadScoped } from "@/server/common";
import { dayRegister, monthRegister, pendingApprovals } from "./attendance";
import { employeeLoginStates } from "./employees";
import { payrollView, type PayrollView } from "./payroll";

/**
 * EMPLOYEE MANAGER dashboard: everything about the branch's employees on one
 * page (today, what needs attention, the whole team this month, salary of
 * last month). Salary parts only for managers with the payroll permission.
 */

export interface AttentionItem {
  label: string;
  count: number;
  href: string;
}

export interface EmployeeDashboard {
  today: string;
  month: string;
  stats: Stat[];
  attention: AttentionItem[];
  pending: Row[];
  teamColumns: Column[];
  team: Row[];
  monthTotals: { label: string; value: number; tone: Tone }[];
  departments: { label: string; value: number; tone: Tone }[];
  payroll: PayrollView | null;
}

export async function employeeDashboard(user: SessionUser): Promise<EmployeeDashboard> {
  const salary = canAccess(user, "payroll");
  const today = todayIST();
  const [{ rows: all }, day, monthly, pending, logins, payroll] = await Promise.all([
    loadScoped(user, "employees"),
    dayRegister(user, { date: today }),
    monthRegister(user, {}),
    pendingApprovals(user),
    employeeLoginStates(user),
    salary ? payrollView(user, {}) : null,
  ]);
  const active = all.filter((e) => e.active).sort((a, b) => a.employeeCode.localeCompare(b.employeeCode, "en-IN", { numeric: true }));
  const dayOf = new Map(day.rows.map((r) => [String(r.employeeCode), r]));
  const monthOf = new Map(monthly.rows.map((r) => [r.id, r]));
  const payOf = new Map((payroll?.rows ?? []).map((r) => [r.id, r]));

  const team: Row[] = active.map((e) => {
    const d = dayOf.get(e.employeeCode);
    const m = monthOf.get(e.id);
    const p = payOf.get(e.id);
    return {
      id: e.id,
      href: `/employees/${e.id}`,
      employeeCode: e.employeeCode,
      name: e.name,
      designation: e.designation,
      mobile: e.mobile,
      today: d?.state ?? "—",
      punchIn: d?.punchIn ?? "—",
      punchOut: d?.punchOut ?? "—",
      present: m?.present ?? 0,
      halfDay: m?.halfDay ?? 0,
      leave: m?.leave ?? 0,
      absent: m?.absent ?? 0,
      notMarked: m?.notMarked ?? 0,
      login: logins.get(e.id) ?? "Not set",
      ...(salary ? { salary: e.salary ?? null, net: p?.net ?? null, salaryStatus: p ? (p.status === "Final" ? String(p.payment) : String(p.status)) : "" } : {}),
    };
  });

  const payMonth = payroll ? monthName(payroll.month) : "";
  const teamColumns: Column[] = [
    { key: "employeeCode", label: "Employee ID", type: "mono", link: true },
    { key: "name", label: "Employee name" },
    { key: "designation", label: "Designation" },
    { key: "mobile", label: "Mobile" },
    { key: "today", label: "Today", type: "badge" },
    { key: "punchIn", label: "Punch in" },
    { key: "punchOut", label: "Punch out" },
    { key: "present", label: "Present", type: "number" },
    { key: "halfDay", label: "Half day", type: "number" },
    { key: "leave", label: "Leave", type: "number" },
    { key: "absent", label: "Absent", type: "number" },
    { key: "notMarked", label: "Not marked", type: "number" },
    { key: "login", label: "Employee login" },
    ...(salary
      ? ([
          { key: "salary", label: "Monthly salary", type: "money" },
          { key: "net", label: `Net salary, ${payMonth}`, type: "money" },
          { key: "salaryStatus", label: `Salary status, ${payMonth}`, type: "badge" },
        ] as Column[])
      : []),
  ];

  const total = (k: string) => monthly.rows.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const unmarkedToday = day.rows.filter((r) => r.state === "Not marked").length;
  const payNeeds = (payroll?.rows ?? []).filter((r) => r.status === "Needs attention").length;
  const attention: AttentionItem[] = [
    { label: "Attendance requests waiting for your approval", count: canAccess(user, "attendanceManage") ? pending.length : 0, href: "/attendance/approvals" },
    { label: "Employees not marked today", count: unmarkedToday, href: "/attendance/register?state=Not+marked" },
    { label: `Days not marked this month (${monthName(monthly.month)})`, count: total("notMarked"), href: `/attendance/register?view=month&month=${monthly.month}` },
    { label: "Employees without a login", count: active.filter((e) => !logins.has(e.id)).length, href: "/employees?status=Active&login=Not+set" },
    { label: "Employees without a date of joining", count: active.filter((e) => !e.joiningDate).length, href: "/employees?status=Active" },
    ...(payroll
      ? [
          { label: "Employees without a monthly salary", count: active.filter((e) => !e.salary).length, href: "/employees?status=Active" },
          { label: `Salaries to resolve for ${payMonth}`, count: payNeeds, href: `/payroll?month=${payroll.month}` },
          { label: `Salaries ready to finalise for ${payMonth}`, count: payroll.readyIds.length, href: `/payroll?month=${payroll.month}` },
          { label: `Final salaries not paid for ${payMonth}`, count: payroll.unpaidIds?.length ?? 0, href: `/payroll?month=${payroll.month}` },
        ]
      : []),
  ].filter((a) => a.count > 0);

  const byDept = new Map<string, number>();
  for (const e of active) byDept.set(e.department || "Not set", (byDept.get(e.department || "Not set") ?? 0) + 1);

  return {
    today,
    month: monthly.month,
    stats: [{ label: "Active employees", value: String(active.length), tone: "blue", sub: `${all.length - active.length} inactive`, href: "/employees" }, ...day.stats],
    attention,
    pending,
    teamColumns,
    team,
    monthTotals: [
      { label: "Present", value: total("present"), tone: "green" },
      { label: "Half day", value: total("halfDay"), tone: "orange" },
      { label: "Leave", value: total("leave"), tone: "purple" },
      { label: "Absent", value: total("absent"), tone: "red" },
      { label: "Weekly off", value: total("weeklyOff"), tone: "blue" },
      { label: "Not marked", value: total("notMarked"), tone: "gray" },
    ],
    departments: [...byDept].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, tone: "teal" })),
    payroll,
  };
}
