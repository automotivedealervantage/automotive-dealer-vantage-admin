import { monthName } from "@/lib/attendance";
import { formatTimestamp } from "@/lib/dates";
import { money } from "@/lib/format";
import type { SalarySlip } from "@/lib/types";

/** Simple salary slip (no Basic / HRA / PF / ESI / TDS heads). Used by the employee app and the payroll screens. */
export function slipRows(s: SalarySlip): [string, string][] {
  return [
    ["Monthly fixed salary", money(s.monthlySalary)],
    ["Calendar days", String(s.calendarDays)],
    ["Weekly off days", String(s.weeklyOffDays)],
    ["Actual working days", String(s.workingDays)],
    ["Present days", String(s.presentDays)],
    ["Leave days", String(s.leaveDays)],
    ["Half days", String(s.halfDays)],
    ["Absent days", String(s.absentDays)],
    ...(s.notJoinedDays ? ([["Working days before joining", String(s.notJoinedDays)]] as [string, string][]) : []),
    ...(s.markedOffDays ? ([["Extra weekly off (paid)", String(s.markedOffDays)]] as [string, string][]) : []),
    ["Deduction days", String(s.deductionDays)],
    ["Per day salary", `₹ ${s.perDaySalary.toFixed(4)}`],
    ["Total deduction", money(s.deductionAmount)],
    ...(s.weeklyOffPay ? ([[`Weekly off worked (${s.weeklyOffWorkedDays} day)`, `+ ${money(s.weeklyOffPay)}`]] as [string, string][]) : []),
    ...(s.incentives ?? []).map((x): [string, string] => [`Incentive: ${x.label}`, `+ ${money(x.amount)}`]),
    ...(s.advances ?? []).map((x): [string, string] => [`Advance taken ${x.label}`, `− ${money(x.amount)}`]),
  ];
}

export function slipEmployeeRows(s: SalarySlip): [string, string][] {
  return [
    ["Employee name", s.employeeName],
    ["Employee ID", s.employeeCode],
    ["Mobile number", s.mobile || "—"],
    ["Designation", s.designation || "—"],
    ["Department", s.department || "—"],
    ["Dealer", s.dealerName],
    ["Branch", s.branchName],
    ["Salary month", monthName(s.month)],
  ];
}

export function SlipFooter({ s }: { s: SalarySlip }) {
  return (
    <>
      Finalised {formatTimestamp(s.finalizedAt)} by {s.finalizedBy}. Per day salary = monthly salary ÷ actual working days; deduction days = leave + absent + half days × 0.5
      {s.notJoinedDays ? " + working days before joining" : ""}; weekly off is paid. Net salary = monthly salary − deduction + weekly off work + incentive − advance.
    </>
  );
}
