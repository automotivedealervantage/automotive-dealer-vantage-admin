import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import {
  attendanceSettingsOf,
  attendanceState,
  dayMark,
  formatMinutes,
  isMonth,
  istTime,
  isWeeklyOff,
  locationText,
  mapUrl,
  matchesLocation,
  matchesState,
  matchesTiming,
  monthDates,
  readQrCode,
  sourceLabel,
  timingFlags,
  verificationLabel,
  weekdayNames,
  weekdayOf,
  WEEKDAYS_SHORT,
  weeklyOffRuleOn,
} from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import { canAccess, canSetBranchLocation, type SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import type { AttendanceAudit, BranchAttendanceSettings, Employee, EmployeeAttendance } from "@/lib/types";
import { loadScoped, matches, type SP } from "@/server/common";
import { signedUrl } from "@/server/storage";
import { nameMaps, scopeOptions, userCanSee } from "@/server/scope";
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

/** Active branches whose location is missing and can be set by this user (dashboard notice). */
export async function branchesWithoutLocation(user: SessionUser): Promise<{ id: string; label: string }[]> {
  if (!canSetBranchLocation(user, false)) return [];
  const { dealers, branches } = await scopeOptions(user);
  const full = await getStore().getMany(
    "branches",
    branches.map((b) => b.id),
  );
  const dealer = new Map(dealers.map((d) => [d.id, d.name]));
  return branches
    .filter((b) => {
      const s = attendanceSettingsOf(full.get(b.id));
      return s.latitude === null || s.longitude === null;
    })
    .map((b) => ({ id: b.id, label: `${b.name} (${b.code})${user.role === "SUPER_ADMIN" ? ` · ${dealer.get(b.dealerId) ?? ""}` : ""}` }));
}

// ---------------------------------------------------------------------------
// Branch QR (short-lived, server-signed): a new code every 30 seconds. A code
// works for about two minutes, so there is time to scan, find the location
// and confirm, or to type the code.
// ---------------------------------------------------------------------------

export const QR_WINDOW_SECONDS = 30;
/** earlier codes that are still accepted */
const QR_OLDER_WINDOWS = 3;
const QR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const QR_KEY_ID = "attendanceQr";

/**
 * Signing key of the codes. It is kept in the database, not in an environment
 * variable: the QR screen can be open in the admin app while the punch is
 * checked by the website, and both must get the same code.
 */
async function qrKey(): Promise<string> {
  const store = getStore();
  const saved = (await store.get("settings", QR_KEY_ID))?.qrKey;
  if (saved) return saved;
  return store.transaction(async (tx) => {
    const now = await tx.get("settings", QR_KEY_ID); // another screen may have created it meanwhile
    if (now?.qrKey) return now.qrKey;
    const key = randomBytes(32).toString("hex");
    if (now) await tx.update("settings", QR_KEY_ID, { qrKey: key });
    else await tx.create("settings", { id: QR_KEY_ID, qrKey: key });
    return key;
  });
}

function signCode(key: string, branchId: string, window: number): string {
  const mac = createHmac("sha256", key).update(`${branchId}|${window}`).digest();
  let out = "";
  for (let i = 0; i < 6; i++) out += QR_ALPHABET[mac[i] % QR_ALPHABET.length];
  return out;
}

export async function qrCodeFor(branchId: string, window: number): Promise<string> {
  return signCode(await qrKey(), branchId, window);
}

export function currentQrWindow(now = Date.now()): number {
  return Math.floor(now / (QR_WINDOW_SECONDS * 1000));
}

/** Checks a scanned or typed code against the employee's branch. */
export async function checkQr(branch: { id: string; dealerId: string; name: string }, raw: string, now = Date.now()): Promise<{ code: string } | { error: string }> {
  const code = readQrCode(raw);
  if (!code) return { error: "This is not a branch attendance QR. Scan the QR on the Branch QR Screen, or type the 6 characters under it." };
  const key = await qrKey();
  const w = currentQrWindow(now);
  const current = (branchId: string) => Array.from({ length: QR_OLDER_WINDOWS + 1 }, (_, i) => signCode(key, branchId, w - i)).includes(code);
  if (current(branch.id)) return { code };
  const other = (await getStore().list("branches", { dealerId: branch.dealerId })).find((b) => b.id !== branch.id && current(b.id));
  return { error: other ? `This QR belongs to ${other.name}. You work at ${branch.name}: scan the QR of your own branch.` : "This QR code is wrong or has expired. Scan the code that is on the branch screen now." };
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

/** Links to the punch selfies; only for pages that already checked the record. */
export async function selfieLinks(r: EmployeeAttendance | undefined): Promise<{ in: string; out: string }> {
  const [a, b] = await Promise.all([r?.selfieIn ? signedUrl(r.selfieIn) : "", r?.selfieOut ? signedUrl(r.selfieOut) : ""]);
  return { in: a, out: b };
}
async function selfieCell(r: EmployeeAttendance | undefined): Promise<string> {
  const s = await selfieLinks(r);
  return [s.in && `Punch in selfie|${s.in}`, s.out && `Punch out selfie|${s.out}`].filter(Boolean).join("\n");
}
const SELFIES: Column = { key: "selfies", label: "Selfie (in, out)", type: "photos", screenOnly: true };

export const registerColumns: Column[] = [
  { key: "date", label: "Date", type: "date", exportOnly: true },
  { key: "employeeCode", label: "Employee ID", type: "mono", link: true },
  { key: "employeeName", label: "Employee name" },
  { key: "department", label: "Department" },
  { key: "punchIn", label: "Punch in" },
  { key: "punchOut", label: "Punch out" },
  SELFIES,
  { key: "hours", label: "Working hours" },
  { key: "state", label: "Attendance status", type: "badge" },
  { key: "timing", label: "Late / early / missing", wrap: true },
  { key: "locationIn", label: "Location at punch in" },
  { key: "mapIn", label: "Map (in)", type: "map" },
  { key: "locationOut", label: "Location at punch out" },
  { key: "mapOut", label: "Map (out)", type: "map" },
  { key: "verification", label: "Verification" },
  { key: "source", label: "Source" },
  { key: "branch", label: "Branch" },
  { key: "note", label: "Note", exportOnly: true },
  { key: "enteredBy", label: "Entered by", exportOnly: true },
  { key: "approvedBy", label: "Approved by", exportOnly: true },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

/** Location columns of a record (both registers). */
function locationCells(r: EmployeeAttendance | undefined) {
  return { locationIn: locationText(r?.gpsIn), mapIn: mapUrl(r?.gpsIn), locationOut: locationText(r?.gpsOut), mapOut: mapUrl(r?.gpsOut) };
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
  const manage = canAccess(user, "attendanceManage");
  const flags = (x: (typeof list)[number]) => timingFlags(attendanceSettingsOf(branches.get(x.e.branchId)), x.r, { date, today });
  const state = (x: (typeof list)[number]) => (!x.r && offToday(x.e.branchId) ? "Weekly Off" : attendanceState(x.r, { today, date }));
  const rows: Row[] = list
    .filter((x) => !sp.department || x.e.department === sp.department)
    .filter((x) => matchesState(state(x), sp.state, x.r?.approval === "Pending" || !!x.r?.pendingChange))
    .filter((x) => matchesLocation(x.r, sp.gps))
    .filter((x) => matchesTiming(flags(x), sp.timing))
    .filter((x) => matches(sp.q, x.e.name, x.e.employeeCode, x.e.mobile))
    .sort((a, b) => a.e.employeeCode.localeCompare(b.e.employeeCode, "en-IN", { numeric: true }))
    .map(({ e, r }) => ({
      id: r?.id ?? `new-${e.id}`,
      href: r ? `/attendance/${r.id}` : manage && date <= today ? `/attendance/new?employee=${e.id}&date=${date}` : undefined,
      date,
      employeeCode: e.employeeCode,
      employeeName: e.name,
      department: e.department ?? "",
      punchIn: r?.punchInAt ? istTime(r.punchInAt) : "—",
      punchOut: r?.punchOutAt ? istTime(r.punchOutAt) : "—",
      hours: formatMinutes(r?.durationMin),
      state: !r && offToday(e.branchId) ? "Weekly Off" : attendanceState(r, { today, date }),
      timing: flags({ e, r }).join(" · "),
      ...locationCells(r),
      verification: r ? verificationLabel(r) : "—",
      source: r ? sourceLabel(r) + (r.pendingChange ? " · correction pending" : "") : "—",
      note: r ? [r.reviewNote, r.reason, r.rejectReason].filter(Boolean).join(" · ") : "",
      enteredBy: r?.enteredBy ?? "",
      approvedBy: r?.approvedBy ?? "",
      branch: names.branch.get(e.branchId) ?? "—",
      dealer: names.dealer.get(e.dealerId) ?? "—",
    }));
  const byId = new Map(records.map((r) => [r.id, r]));
  await Promise.all(rows.map(async (row) => (row.selfies = await selfieCell(byId.get(row.id)))));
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
  const late = list.filter((x) => flags(x).some((f) => f.startsWith("Late") || f.startsWith("Early"))).length;
  if (late) stats.push({ label: "Late in / early out", value: String(late), tone: "orange", sub: "against the shift timing" });
  const noLocation = list.filter((x) => matchesLocation(x.r, "missing")).length;
  if (noLocation) stats.push({ label: "Location not shared", value: String(noLocation), tone: "red", sub: "punched without location" });
  return { rows, stats, date };
}

/** Records waiting for a manager: manual entries, corrections and punches outside the rules. */
export async function pendingApprovals(user: SessionUser, sp: SP = {}): Promise<Row[]> {
  const [{ rows: records }, names] = await Promise.all([loadScoped(user, "attendance", sp), nameMaps()]);
  const waiting = records.filter((r) => r.approval === "Pending" || r.pendingChange);
  const selfies = new Map(await Promise.all(waiting.map(async (r) => [r.id, await selfieCell(r)] as const)));
  return waiting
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
        selfies: selfies.get(r.id) ?? "",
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
  SELFIES,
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

// ---------------------------------------------------------------------------
// Calendar and month sheet: one cell per employee + date
// ---------------------------------------------------------------------------

export interface DayCell {
  date: string;
  /** "—" for a future date with nothing on it */
  state: string;
  punchIn: string;
  punchOut: string;
  hours: string;
  flags: string[];
  /** an approval is waiting (punch, manual entry or correction) */
  pending: boolean;
  /** location saved at a punch / a punch without location / neither */
  location: "saved" | "missing" | "";
  href?: string;
}

function dayCell(e: Employee, settings: BranchAttendanceSettings, r: EmployeeAttendance | undefined, date: string, today: string, manage: boolean): DayCell {
  const before = !!e.joiningDate && date < e.joiningDate;
  return {
    date,
    state: before && !r ? "Not joined" : !r && isWeeklyOff(settings.weeklyOff, date) ? "Weekly Off" : attendanceState(r, { today, date }),
    punchIn: r?.punchInAt ? istTime(r.punchInAt) : "",
    punchOut: r?.punchOutAt ? istTime(r.punchOutAt) : "",
    hours: r?.durationMin != null ? formatMinutes(r.durationMin) : "",
    flags: timingFlags(settings, r, { date, today }),
    pending: !!r && (r.approval === "Pending" || !!r.pendingChange),
    location: matchesLocation(r, "missing") ? "missing" : matchesLocation(r, "saved") ? "saved" : "",
    href: r ? `/attendance/${r.id}` : before || date > today || !manage ? undefined : `/attendance/new?employee=${e.id}&date=${date}`,
  };
}

export interface SheetRow {
  id: string;
  code: string;
  name: string;
  department: string;
  branch: string;
  href: string;
  days: DayCell[];
}

/** Every employee in scope with every date of the month (calendar counts and month sheet). */
export async function monthSheet(user: SessionUser, sp: SP): Promise<{ rows: SheetRow[]; month: string }> {
  const month = monthParam(sp);
  const today = todayIST();
  const manage = canAccess(user, "attendanceManage");
  const [{ rows: employees }, { rows: records }, names] = await Promise.all([loadScoped(user, "employees", sp), loadScoped(user, "attendance", sp, { month }), nameMaps()]);
  const branches = await getStore().getMany("branches", [...new Set(employees.map((e) => e.branchId))]);
  const byKey = new Map(records.map((r) => [`${r.employeeId}|${r.date}`, r]));
  const marked = new Set(records.map((r) => r.employeeId));
  const dates = monthDates(month);
  const rows = employees
    .filter((e) => marked.has(e.id) || (e.active && (!e.joiningDate || e.joiningDate <= `${month}-31`)))
    .filter((e) => !sp.department || e.department === sp.department)
    .filter((e) => matches(sp.q, e.name, e.employeeCode, e.mobile))
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode, "en-IN", { numeric: true }))
    .map((e) => {
      const settings = attendanceSettingsOf(branches.get(e.branchId));
      return {
        id: e.id,
        code: e.employeeCode,
        name: e.name,
        department: e.department ?? "",
        branch: names.branch.get(e.branchId) ?? "—",
        href: `/attendance/register?view=employee&employee=${e.id}&month=${month}`,
        days: dates.map((d) => dayCell(e, settings, byKey.get(`${e.id}|${d}`), d, today, manage)),
      };
    });
  return { rows, month };
}

/** Days of one status in a sheet row; "Not marked" includes a missing punch out and a rejected day. */
export function sheetTotal(row: Pick<SheetRow, "days">, state: "Present" | "Half Day" | "Leave" | "Absent" | "Weekly Off" | "Not marked"): number {
  return row.days.filter((d) => d.state === state || (state === "Not marked" && (d.state === "Missing punch out" || d.state === "Rejected"))).length;
}

export const sheetColumns: Column[] = [
  { key: "employeeCode", label: "Employee ID" },
  { key: "employeeName", label: "Employee name" },
  { key: "department", label: "Department" },
  ...Array.from({ length: 31 }, (_, i): Column => ({ key: `d${i + 1}`, label: String(i + 1) })),
  { key: "present", label: "Present", type: "number" },
  { key: "halfDay", label: "Half day", type: "number" },
  { key: "leave", label: "Leave", type: "number" },
  { key: "absent", label: "Absent", type: "number" },
  { key: "weeklyOff", label: "Weekly off", type: "number" },
  { key: "notMarked", label: "Not marked", type: "number" },
  { key: "branch", label: "Branch" },
];

/** Month sheet for Excel: the same letters as on screen. */
export async function sheetExportRows(user: SessionUser, sp: SP): Promise<Row[]> {
  const { rows } = await monthSheet(user, sp);
  return rows.map((r) => ({
    id: r.id,
    employeeCode: r.code,
    employeeName: r.name,
    department: r.department,
    ...Object.fromEntries(r.days.map((d, i) => [`d${i + 1}`, dayMark(d.state).code])),
    present: sheetTotal(r, "Present"),
    halfDay: sheetTotal(r, "Half Day"),
    leave: sheetTotal(r, "Leave"),
    absent: sheetTotal(r, "Absent"),
    weeklyOff: sheetTotal(r, "Weekly Off"),
    notMarked: sheetTotal(r, "Not marked"),
    branch: r.branch,
  }));
}

export const employeeMonthColumns: Column[] = [
  { key: "date", label: "Date", type: "date", link: true },
  { key: "day", label: "Day" },
  { key: "punchIn", label: "Punch in" },
  { key: "punchOut", label: "Punch out" },
  SELFIES,
  { key: "hours", label: "Working hours" },
  { key: "state", label: "Attendance status", type: "badge" },
  { key: "timing", label: "Late / early / missing", wrap: true },
  { key: "locationIn", label: "Location at punch in" },
  { key: "mapIn", label: "Map (in)", type: "map" },
  { key: "locationOut", label: "Location at punch out" },
  { key: "mapOut", label: "Map (out)", type: "map" },
  { key: "verification", label: "Verification" },
  { key: "source", label: "Source" },
  { key: "note", label: "Note", wrap: true },
];

/** One employee's month, every date up to today (marked or not). */
export async function employeeMonth(user: SessionUser, employeeId: string, month: string, sp: SP = {}): Promise<{ employee: Employee; rows: Row[]; days: DayCell[] } | null> {
  const store = getStore();
  const e = await store.get("employees", employeeId);
  if (!e || !userCanSee(user, e)) return null;
  const today = todayIST();
  const [records, branch] = await Promise.all([store.list("attendance", { branchId: e.branchId, employeeId: e.id, month }), store.get("branches", e.branchId)]);
  const byDate = new Map(records.map((r) => [r.date, r]));
  const settings = attendanceSettingsOf(branch);
  const days = monthDates(month).map((date) => dayCell(e, settings, byDate.get(date), date, today, canAccess(user, "attendanceManage")));
  const rows: Row[] = days
    .filter((d) => d.date <= today)
    .filter((d) => matchesState(d.state, sp.state, d.pending) && matchesLocation(byDate.get(d.date), sp.gps) && matchesTiming(d.flags, sp.timing))
    .map(({ date, state, href, flags }) => {
      const r = byDate.get(date);
      return {
        id: r?.id ?? `d-${date}`,
        href,
        date,
        day: WEEKDAYS_SHORT[weekdayOf(date)],
        punchIn: r?.punchInAt ? istTime(r.punchInAt) : "—",
        punchOut: r?.punchOutAt ? istTime(r.punchOutAt) : "—",
        hours: formatMinutes(r?.durationMin),
        state,
        timing: flags.join(" · "),
        ...locationCells(r),
        verification: r ? verificationLabel(r) : "—",
        source: r ? sourceLabel(r) + (r.pendingChange ? " · correction pending" : "") : "—",
        note: r ? [r.reviewNote, r.reason, r.rejectReason ? `Rejected: ${r.rejectReason}` : ""].filter(Boolean).join(" · ") : "",
      };
    });
  const byId = new Map(records.map((r) => [r.id, r]));
  await Promise.all(rows.map(async (row) => (row.selfies = await selfieCell(byId.get(row.id)))));
  return { employee: e, rows, days };
}
