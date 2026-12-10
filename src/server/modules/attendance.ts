import "server-only";
import { createHmac } from "node:crypto";
import {
  attendanceSettingsOf,
  attendanceState,
  formatMinutes,
  isMonth,
  istTime,
  isWeeklyOff,
  monthDates,
  sourceLabel,
  timingFlags,
  verificationLabel,
  weekdayNames,
  weekdayOf,
  WEEKDAYS_SHORT,
  weeklyOffRuleOn,
} from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import type { SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import type { AttendanceAudit, BranchAttendanceSettings, Employee, EmployeeAttendance } from "@/lib/types";
import { loadScoped, matches, type SP } from "@/server/common";
import { nameMaps, userCanSee } from "@/server/scope";
import { getStore, type DataStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";

// ---------------------------------------------------------------------------
// Ids: one attendance record per employee + date, one slip per employee + month
// ---------------------------------------------------------------------------

export const attendanceRecordId = (branchId: string, employeeId: string, date: string) => branchRecordId(branchId, "att", `${employeeId}|${date}`);
export const salarySlipId = (branchId: string, employeeId: string, month: string) => branchRecordId(branchId, "slip", `${employeeId}|${month}`);

export async function branchAttendance(branchId: string, store: DataStore = getStore()): Promise<BranchAttendanceSettings> {
  return attendanceSettingsOf(await store.get("branches", branchId));
}

// ---------------------------------------------------------------------------
// Branch QR (short-lived, server-signed): a new code every 30 seconds; a
// code is accepted for its own and the next window (up to ~60 s old).
// ---------------------------------------------------------------------------

export const QR_WINDOW_SECONDS = 30;
const QR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function qrSecret(): string {
  const secret = process.env.SESSION_SECRET ?? "";
  if (secret.length < 32) throw new Error("SESSION_SECRET must be set.");
  return `attendance-qr|${secret}`;
}

export function qrCodeFor(branchId: string, window: number): string {
  const mac = createHmac("sha256", qrSecret()).update(`${branchId}|${window}`).digest();
  let out = "";
  for (let i = 0; i < 6; i++) out += QR_ALPHABET[mac[i] % QR_ALPHABET.length];
  return out;
}

export function currentQrWindow(now = Date.now()): number {
  return Math.floor(now / (QR_WINDOW_SECONDS * 1000));
}

/** Text inside the QR image (the employee app reads the code from it). */
export const qrPayload = (code: string) => `ADV-ATT:${code}`;

/** Code typed or scanned by the employee -> valid for the branch right now? */
export function qrValid(branchId: string, raw: string, now = Date.now()): string | null {
  const code = raw
    .trim()
    .toUpperCase()
    .replace(/^ADV-ATT:/, "");
  if (!/^[A-Z0-9]{6}$/.test(code)) return null;
  const w = currentQrWindow(now);
  return code === qrCodeFor(branchId, w) || code === qrCodeFor(branchId, w - 1) ? code : null;
}

// ---------------------------------------------------------------------------
// Audit trail of attendance (before / after of every change)
// ---------------------------------------------------------------------------

/** Plain copy of the fields a person cares about, for before / after. */
export function attendanceSnapshot(r: EmployeeAttendance | null): Record<string, unknown> | null {
  if (!r) return null;
  return {
    status: r.status,
    punchIn: r.punchInAt ? istTime(r.punchInAt) : "",
    punchOut: r.punchOutAt ? istTime(r.punchOutAt) : "",
    duration: formatMinutes(r.durationMin),
    source: r.source,
    approval: r.approval,
    verification: verificationLabel(r),
    reviewNote: r.reviewNote,
    reason: r.reason,
    pendingChange: r.pendingChange,
  };
}

export async function writeAttendanceAudit(
  store: DataStore,
  rec: Pick<EmployeeAttendance, "id" | "dealerId" | "branchId" | "employeeId" | "date">,
  entry: { action: AttendanceAudit["action"]; before: EmployeeAttendance | null; after: EmployeeAttendance | null; reason?: string; actor: string; approver?: string },
): Promise<void> {
  await store.create("attendanceAudit", {
    dealerId: rec.dealerId,
    branchId: rec.branchId,
    attendanceId: rec.id,
    employeeId: rec.employeeId,
    date: rec.date,
    action: entry.action,
    before: attendanceSnapshot(entry.before),
    after: attendanceSnapshot(entry.after),
    reason: entry.reason ?? "",
    actor: entry.actor,
    approver: entry.approver ?? "",
  });
}

/** "SUPERADMIN", "DLR01 (Admin)", "EMP: DHAR01" ... for entered-by / approved-by. */
export function actorName(user: SessionUser): string {
  if (user.role === "SUPER_ADMIN") return user.username;
  if (user.department === "EMPLOYEE_MANAGER") return `${user.displayName} (${user.username}, Employee Manager)`;
  return `${user.username}${user.department ? ` (${user.department.charAt(0)}${user.department.slice(1).toLowerCase()})` : ""}`;
}

// ---------------------------------------------------------------------------
// Register (manager screens)
// ---------------------------------------------------------------------------

export const registerColumns: Column[] = [
  { key: "date", label: "Date", type: "date" },
  { key: "employeeCode", label: "Employee ID", type: "mono", link: true },
  { key: "employeeName", label: "Employee name" },
  { key: "department", label: "Department" },
  { key: "punchIn", label: "Punch in" },
  { key: "punchOut", label: "Punch out" },
  { key: "hours", label: "Working hours" },
  { key: "state", label: "Attendance status", type: "badge" },
  { key: "timing", label: "Late / early / missing", wrap: true },
  { key: "verification", label: "Verification" },
  { key: "source", label: "Source" },
  { key: "branch", label: "Branch" },
  { key: "note", label: "Note", exportOnly: true },
  { key: "enteredBy", label: "Entered by", exportOnly: true },
  { key: "approvedBy", label: "Approved by", exportOnly: true },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

export interface RegisterFilters {
  date: string;
  department?: string;
  state?: string;
  q?: string;
}

/**
 * Attendance of one date: every active employee in scope gets a row, marked
 * or not, so missing attendance is visible (never silently Present/Absent).
 */
export async function dayRegister(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[]; date: string }> {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : todayIST();
  const today = todayIST();
  const [{ rows: employees }, { rows: records }, names] = await Promise.all([loadScoped(user, "employees", sp), loadScoped(user, "attendance", sp, { date }), nameMaps()]);
  const byEmployee = new Map(records.map((r) => [r.employeeId, r]));
  const branches = await getStore().getMany("branches", [...new Set(employees.map((e) => e.branchId))]);
  const offToday = (branchId: string) => isWeeklyOff(attendanceSettingsOf(branches.get(branchId)).weeklyOff, date);
  const list: { e: Employee; r: EmployeeAttendance | undefined }[] = employees.filter((e) => (e.active && (!e.joiningDate || e.joiningDate <= date)) || byEmployee.has(e.id)).map((e) => ({ e, r: byEmployee.get(e.id) }));
  const state = (x: (typeof list)[number]) => (!x.r && offToday(x.e.branchId) ? "Weekly Off" : attendanceState(x.r, { today, date }));
  const rows: Row[] = list
    .filter((x) => !sp.department || x.e.department === sp.department)
    .filter((x) => !sp.state || state(x) === sp.state || (sp.state === "Pending approval" && (x.r?.approval === "Pending" || !!x.r?.pendingChange)))
    .filter((x) => matches(sp.q, x.e.name, x.e.employeeCode, x.e.mobile))
    .sort((a, b) => a.e.employeeCode.localeCompare(b.e.employeeCode, "en-IN", { numeric: true }))
    .map(({ e, r }) => ({
      id: r?.id ?? `new-${e.id}`,
      href: r ? `/attendance/${r.id}` : `/attendance/new?employee=${e.id}&date=${date}`,
      date,
      employeeCode: e.employeeCode,
      employeeName: e.name,
      department: e.department ?? "",
      punchIn: r?.punchInAt ? istTime(r.punchInAt) : "—",
      punchOut: r?.punchOutAt ? istTime(r.punchOutAt) : "—",
      hours: formatMinutes(r?.durationMin),
      state: !r && offToday(e.branchId) ? "Weekly Off" : attendanceState(r, { today, date }),
      timing: timingFlags(attendanceSettingsOf(branches.get(e.branchId)), r, { date, today }).join(" · "),
      verification: r ? verificationLabel(r) : "—",
      source: r ? sourceLabel(r) + (r.pendingChange ? " · correction pending" : "") : "—",
      note: r ? [r.reviewNote, r.reason, r.rejectReason].filter(Boolean).join(" · ") : "",
      enteredBy: r?.enteredBy ?? "",
      approvedBy: r?.approvedBy ?? "",
      branch: names.branch.get(e.branchId) ?? "—",
      dealer: names.dealer.get(e.dealerId) ?? "—",
    }));
  const all = list.map(state);
  const n = (s: string) => all.filter((x) => x === s).length;
  const pending = list.filter((x) => x.r && (x.r.approval === "Pending" || x.r.pendingChange)).length;
  const stats: Stat[] = [
    { label: "Present", value: String(n("Present") + n("Punched in")), tone: "green", sub: `${n("Punched in")} still punched in` },
    { label: "Absent", value: String(n("Absent")), tone: "red" },
    { label: "Half day", value: String(n("Half Day")), tone: "orange" },
    { label: "Leave", value: String(n("Leave")), tone: "purple" },
    { label: "Weekly off", value: String(n("Weekly Off")), tone: "blue" },
    { label: "Not marked", value: String(n("Not marked") + n("Missing punch out")), tone: "gray", sub: n("Missing punch out") ? `${n("Missing punch out")} missing punch out` : "needs manager entry" },
    { label: "Pending approval", value: String(pending), tone: "teal", href: "/attendance/approvals" },
  ];
  const late = list.filter((x) => timingFlags(attendanceSettingsOf(branches.get(x.e.branchId)), x.r, { date, today }).some((f) => f.startsWith("Late") || f.startsWith("Early"))).length;
  if (late) stats.push({ label: "Late in / early out", value: String(late), tone: "orange", sub: "against the shift timing" });
  return { rows, stats, date };
}

/** Records waiting for a manager: manual entries, corrections and punches outside the rules. */
export async function pendingApprovals(user: SessionUser, sp: SP = {}): Promise<Row[]> {
  const [{ rows: records }, names] = await Promise.all([loadScoped(user, "attendance", sp), nameMaps()]);
  return records
    .filter((r) => r.approval === "Pending" || r.pendingChange)
    .sort((a, b) => (a.pendingChange?.requestedAt ?? a.enteredAt ?? a.createdAt).localeCompare(b.pendingChange?.requestedAt ?? b.enteredAt ?? b.createdAt))
    .map((r) => {
      const c = r.pendingChange;
      return {
        id: r.id,
        href: `/attendance/${r.id}`,
        requestDate: (c?.requestedAt ?? r.enteredAt ?? r.createdAt).slice(0, 10),
        employeeCode: r.employeeCode,
        employeeName: r.employeeName,
        date: r.date,
        punchIn: c ? c.punchIn || "—" : r.punchInAt ? istTime(r.punchInAt) : "—",
        punchOut: c ? c.punchOut || "—" : r.punchOutAt ? istTime(r.punchOutAt) : "—",
        status: c ? c.status : (r.status ?? "—"),
        kind: c ? "Correction" : r.source === "MANUAL" ? "Manual entry" : "Punch review",
        reason: c ? c.reason : r.source === "MANUAL" ? r.reason : r.reviewNote,
        by: c ? c.requestedBy : r.enteredBy || "Employee app",
        branch: names.branch.get(r.branchId) ?? "—",
      };
    });
}

export const approvalColumns: Column[] = [
  { key: "requestDate", label: "Request date", type: "date" },
  { key: "employeeCode", label: "Employee ID", type: "mono", link: true },
  { key: "employeeName", label: "Employee name" },
  { key: "date", label: "Attendance date", type: "date" },
  { key: "punchIn", label: "Punch in" },
  { key: "punchOut", label: "Punch out" },
  { key: "status", label: "Status", type: "badge" },
  { key: "kind", label: "Type" },
  { key: "reason", label: "Reason", wrap: true },
  { key: "by", label: "Entered by" },
  { key: "branch", label: "Branch" },
];

/** Description of a branch's weekly off today (settings list). */
export function weeklyOffNow(s: BranchAttendanceSettings, date = todayIST()): string {
  const rule = weeklyOffRuleOn(s.weeklyOff, date);
  const next = s.weeklyOff.filter((r) => r.effectiveFrom > date).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0];
  return `${rule ? weekdayNames(rule.days) : "Not set"}${next ? ` (from ${next.effectiveFrom}: ${weekdayNames(next.days)})` : ""}`;
}

// ---------------------------------------------------------------------------
// Month register: one row per employee (counts), and one employee's month day by day
// ---------------------------------------------------------------------------

export const monthColumns: Column[] = [
  { key: "employeeCode", label: "Employee ID", type: "mono", link: true },
  { key: "employeeName", label: "Employee name" },
  { key: "department", label: "Department" },
  { key: "present", label: "Present", type: "number" },
  { key: "halfDay", label: "Half day", type: "number" },
  { key: "leave", label: "Leave", type: "number" },
  { key: "absent", label: "Absent", type: "number" },
  { key: "weeklyOff", label: "Weekly off", type: "number" },
  { key: "notMarked", label: "Not marked", type: "number" },
  { key: "pending", label: "Pending approval", type: "number" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

/** Month (YYYY-MM) from the request, else the current month. */
export function monthParam(sp: SP): string {
  return isMonth(sp.month) ? sp.month! : todayIST().slice(0, 7);
}

/** Counts per employee for a month (dates up to today). Weekly offs come from the branch rule of each date. */
export async function monthRegister(user: SessionUser, sp: SP): Promise<{ rows: Row[]; month: string }> {
  const month = monthParam(sp);
  const today = todayIST();
  const [{ rows: employees }, { rows: records }, names] = await Promise.all([loadScoped(user, "employees", sp), loadScoped(user, "attendance", sp, { month }), nameMaps()]);
  const branches = await getStore().getMany("branches", [...new Set(employees.map((e) => e.branchId))]);
  const byEmp = new Map<string, Map<string, EmployeeAttendance>>();
  for (const r of records) {
    if (!byEmp.has(r.employeeId)) byEmp.set(r.employeeId, new Map());
    byEmp.get(r.employeeId)!.set(r.date, r);
  }
  const dates = monthDates(month).filter((d) => d <= today);
  const rows: Row[] = employees
    .filter((e) => byEmp.has(e.id) || (e.active && (!e.joiningDate || e.joiningDate <= `${month}-31`)))
    .filter((e) => !sp.department || e.department === sp.department)
    .filter((e) => matches(sp.q, e.name, e.employeeCode, e.mobile))
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode, "en-IN", { numeric: true }))
    .map((e) => {
      const recs = byEmp.get(e.id) ?? new Map<string, EmployeeAttendance>();
      const rules = attendanceSettingsOf(branches.get(e.branchId)).weeklyOff;
      const c = { present: 0, halfDay: 0, leave: 0, absent: 0, weeklyOff: 0, notMarked: 0, pending: 0 };
      for (const d of dates) {
        if (e.joiningDate && d < e.joiningDate) continue;
        const r = recs.get(d);
        if (!r) {
          if (isWeeklyOff(rules, d)) c.weeklyOff++;
          else c.notMarked++;
          continue;
        }
        if (r.approval === "Pending" || r.pendingChange) c.pending++;
        if (r.approval !== "Approved" || !r.status) {
          if (r.approval === "Rejected" || (!r.status && d < today)) c.notMarked++;
          continue;
        }
        if (r.status === "Present") c.present++;
        else if (r.status === "Half Day") c.halfDay++;
        else if (r.status === "Leave") c.leave++;
        else if (r.status === "Absent") c.absent++;
        else c.weeklyOff++;
      }
      return {
        id: e.id,
        href: `/attendance/register?view=employee&employee=${e.id}&month=${month}`,
        employeeCode: e.employeeCode,
        employeeName: e.name,
        department: e.department ?? "",
        ...c,
        branch: names.branch.get(e.branchId) ?? "—",
        dealer: names.dealer.get(e.dealerId) ?? "—",
      };
    });
  return { rows, month };
}

export const employeeMonthColumns: Column[] = [
  { key: "date", label: "Date", type: "date", link: true },
  { key: "day", label: "Day" },
  { key: "punchIn", label: "Punch in" },
  { key: "punchOut", label: "Punch out" },
  { key: "hours", label: "Working hours" },
  { key: "state", label: "Attendance status", type: "badge" },
  { key: "timing", label: "Late / early / missing", wrap: true },
  { key: "verification", label: "Verification" },
  { key: "source", label: "Source" },
  { key: "note", label: "Note", wrap: true },
];

/** One employee's month, every date up to today (marked or not). */
export async function employeeMonth(user: SessionUser, employeeId: string, month: string): Promise<{ employee: Employee; rows: Row[] } | null> {
  const store = getStore();
  const e = await store.get("employees", employeeId);
  if (!e || !userCanSee(user, e)) return null;
  const today = todayIST();
  const [records, branch] = await Promise.all([store.list("attendance", { branchId: e.branchId, employeeId: e.id, month }), store.get("branches", e.branchId)]);
  const byDate = new Map(records.map((r) => [r.date, r]));
  const settings = attendanceSettingsOf(branch);
  const rules = settings.weeklyOff;
  const rows: Row[] = monthDates(month)
    .filter((d) => d <= today)
    .map((date) => {
      const r = byDate.get(date);
      const before = !!e.joiningDate && date < e.joiningDate;
      const state = before && !r ? "Not joined" : !r && isWeeklyOff(rules, date) ? "Weekly Off" : attendanceState(r, { today, date });
      return {
        id: r?.id ?? `d-${date}`,
        href: r ? `/attendance/${r.id}` : before ? undefined : `/attendance/new?employee=${e.id}&date=${date}`,
        date,
        day: WEEKDAYS_SHORT[weekdayOf(date)],
        punchIn: r?.punchInAt ? istTime(r.punchInAt) : "—",
        punchOut: r?.punchOutAt ? istTime(r.punchOutAt) : "—",
        hours: formatMinutes(r?.durationMin),
        state,
        timing: timingFlags(settings, r, { date, today }).join(" · "),
        verification: r ? verificationLabel(r) : "—",
        source: r ? sourceLabel(r) + (r.pendingChange ? " · correction pending" : "") : "—",
        note: r ? [r.reviewNote, r.reason, r.rejectReason ? `Rejected: ${r.rejectReason}` : ""].filter(Boolean).join(" · ") : "",
      };
    });
  return { employee: e, rows };
}
