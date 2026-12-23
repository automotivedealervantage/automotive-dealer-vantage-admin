/**
 * Employee attendance & simple salary rules (client specification, sections
 * 5-11). Pure functions shared by the employee app, the manager screens,
 * payroll and the salary slip, so every screen calculates the same way.
 *
 *  Salary = fixed monthly salary, plus work on weekly offs and incentives, less advances.
 *  Actual working days = calendar days - configured weekly-off days.
 *  Per day salary      = monthly salary / actual working days.
 *  Deduction days      = leave + absent + half days x 0.5
 *                        (+ working days before the date of joining).
 *  Weekly off work     = per day salary x weekly offs worked (half day = 0.5).
 *  Net salary          = monthly salary - per day salary x deduction days
 *                        + weekly off work + incentives - advances of the month.
 *  Weekly off is paid and never deducted. No deduction for late arrival.
 */

import { addDays, formatDate, isValidDate } from "./dates";
import type { AttendanceStatus, BranchAttendanceSettings, EmployeeAttendance, GpsEvidence, IncentiveScheme, SalaryEntry, SlipAmount, WeeklyOffRule } from "./types";

export const FORMULA_VERSION = "v2 (fixed salary / actual working days + weekly off work + incentive - advance)";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Suggested starting values; every branch sets its own. */
export const DEFAULT_RADIUS_M = 100;
export const DEFAULT_MAX_ACCURACY_M = 100;

export function defaultAttendanceSettings(): BranchAttendanceSettings {
  return {
    weeklyOff: [],
    geofenceEnabled: false,
    latitude: null,
    longitude: null,
    radiusM: DEFAULT_RADIUS_M,
    maxAccuracyM: DEFAULT_MAX_ACCURACY_M,
    outsidePolicy: "review",
    qrEnabled: false,
    branchCanManage: false,
    branchCanSeeSalary: false,
    shiftStart: "",
    shiftEnd: "",
    graceMin: 10,
    history: [],
    updatedAt: "",
    updatedBy: "",
  };
}

export function attendanceSettingsOf(branch: { attendance?: BranchAttendanceSettings } | null | undefined): BranchAttendanceSettings {
  return { ...defaultAttendanceSettings(), ...(branch?.attendance ?? {}) };
}

/** Latitude / longitude as typed: null = both empty, or what is wrong with them. */
export function parseLocation(latitude: unknown, longitude: unknown): { latitude: number; longitude: number } | { error: string } | null {
  const a = String(latitude ?? "").trim();
  const b = String(longitude ?? "").trim();
  if (!a && !b) return null;
  if (!a || !b) return { error: "Enter both the latitude and the longitude of the branch." };
  const lat = Number(a);
  const lng = Number(b);
  if (!Number.isFinite(lat) || Math.abs(lat) > 90) return { error: "Branch latitude must be a number between -90 and 90, e.g. 28.613939." };
  if (!Number.isFinite(lng) || Math.abs(lng) > 180) return { error: "Branch longitude must be a number between -180 and 180, e.g. 77.209023." };
  return { latitude: lat, longitude: lng };
}

/** Settings with the branch location set: punches are checked within 100 m, the others go to the manager for review. */
export function withBranchLocation(current: BranchAttendanceSettings, at: { latitude: number; longitude: number }, by: string): BranchAttendanceSettings {
  const now = new Date().toISOString();
  const summary = `Branch location set: ${at.latitude}, ${at.longitude}; GPS verification on, radius ${DEFAULT_RADIUS_M} m, outside punches to manager review`;
  return {
    ...current,
    ...at,
    geofenceEnabled: true,
    radiusM: DEFAULT_RADIUS_M,
    outsidePolicy: "review",
    history: [...current.history, { at: now, by, summary }].slice(-200),
    updatedAt: now,
    updatedBy: by,
  };
}

// ---------------------------------------------------------------------------
// Dates & times (IST business dates, UTC storage)
// ---------------------------------------------------------------------------

const IST_MS = 330 * 60_000;

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isMonth(v: string | null | undefined): v is string {
  return !!v && MONTH_RE.test(v);
}

/** "2026-12" -> "December 2026" */
export function monthName(month: string): string {
  if (!isMonth(month)) return month;
  const [y, m] = month.split("-").map(Number);
  return `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${y}`;
}

export function monthDates(month: string): string[] {
  const out: string[] = [];
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) out.push(d);
  return out;
}

export function prevMonth(month: string): string {
  return addDays(`${month}-01`, -1).slice(0, 7);
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** UTC ISO timestamp -> "09:01 AM" in IST. */
export function istTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const d = new Date(t + IST_MS);
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  return `${String(hh % 12 === 0 ? 12 : hh % 12).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${hh >= 12 ? "PM" : "AM"}`;
}

/** UTC ISO timestamp -> "HH:MM" (24 h, IST), for time inputs. */
export function istHHMM(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t + IST_MS).toISOString().slice(11, 16);
}

export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** IST date + "HH:MM" -> UTC ISO timestamp. */
export function isoFromIST(date: string, hhmm: string): string | null {
  if (!isValidDate(date) || !HHMM_RE.test(hhmm)) return null;
  return new Date(Date.parse(`${date}T${hhmm}:00Z`) - IST_MS).toISOString();
}

export function minutesBetween(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const m = Math.round((Date.parse(b) - Date.parse(a)) / 60_000);
  return Number.isFinite(m) && m >= 0 ? m : null;
}

/** 545 -> "9h 05m" */
export function formatMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined) return "—";
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}

// ---------------------------------------------------------------------------
// Weekly off
// ---------------------------------------------------------------------------

/** Weekly-off rule in force on a date (the latest one effective by then), or null. */
export function weeklyOffRuleOn(rules: WeeklyOffRule[], date: string): WeeklyOffRule | null {
  let hit: WeeklyOffRule | null = null;
  for (const r of rules) if (r.effectiveFrom <= date && (!hit || r.effectiveFrom >= hit.effectiveFrom)) hit = r;
  return hit;
}

export function isWeeklyOff(rules: WeeklyOffRule[], date: string): boolean {
  return weeklyOffRuleOn(rules, date)?.days.includes(weekdayOf(date)) ?? false;
}

/** Configured weekly-off dates inside a month. */
export function weeklyOffDatesIn(rules: WeeklyOffRule[], month: string): string[] {
  return monthDates(month).filter((d) => isWeeklyOff(rules, d));
}

export function weekdayNames(days: number[]): string {
  return days.length
    ? [...days]
        .sort((a, b) => a - b)
        .map((d) => WEEKDAYS[d])
        .join(", ")
    : "None";
}

// ---------------------------------------------------------------------------
// GPS verification (only at the moment of a punch)
// ---------------------------------------------------------------------------

export interface GpsReading {
  lat: number;
  lng: number;
  accuracyM: number;
  capturedAt: string;
}

/** Great-circle distance in metres. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * The location is saved at every punch. Its distance is checked against the
 * branch radius only when the branch has switched that check on.
 */
export function checkGps(settings: BranchAttendanceSettings, reading: GpsReading | null): GpsEvidence {
  if (!reading) return { lat: null, lng: null, accuracyM: null, capturedAt: "", distanceM: null, result: "Location denied" };
  const dist = settings.latitude === null || settings.longitude === null ? null : Math.round(distanceM(settings.latitude, settings.longitude, reading.lat, reading.lng));
  const base = { lat: reading.lat, lng: reading.lng, accuracyM: Math.round(reading.accuracyM), capturedAt: reading.capturedAt, distanceM: dist };
  if (!settings.geofenceEnabled || dist === null) return { ...base, result: "Captured" };
  if (reading.accuracyM > settings.maxAccuracyM) return { ...base, result: "Low accuracy" };
  if (dist > settings.radiusM) return { ...base, result: "Outside radius" };
  return { ...base, result: "Verified" };
}

/** A punch a manager must look at: only when the branch checks the radius. */
export function gpsNeedsReview(settings: Pick<BranchAttendanceSettings, "geofenceEnabled">, g: GpsEvidence): boolean {
  return settings.geofenceEnabled && g.result !== "Verified" && g.result !== "Captured" && g.result !== "Not required";
}

/** 85 -> "85 m", 2340 -> "2.3 km" */
export function formatDistance(m: number): string {
  return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

/** Google Maps link of a punch ("" when no location was saved). */
export function mapUrl(g: Pick<GpsEvidence, "lat" | "lng"> | null | undefined): string {
  return g && g.lat !== null && g.lng !== null ? `https://www.google.com/maps?q=${g.lat.toFixed(6)},${g.lng.toFixed(6)}` : "";
}

/** Short text of a punch location; "" when there was no punch or the record is older than location saving. */
export function locationText(g: GpsEvidence | null | undefined): string {
  if (!g) return "";
  const away = g.distanceM !== null ? formatDistance(g.distanceM) : "";
  switch (g.result) {
    case "Verified":
      return `At branch${away ? ` (${away})` : ""}`;
    case "Captured":
      return away ? `Saved, ${away} from branch` : "Location saved";
    case "Outside radius":
      return `Outside branch${away ? `, ${away} away` : ""}`;
    case "Low accuracy":
      return `Weak GPS${g.accuracyM !== null ? ` (±${formatDistance(g.accuracyM)})` : ""}`;
    case "Location denied":
      return "Not shared";
    default:
      return "";
  }
}

export function locationTone(g: GpsEvidence | null | undefined): "green" | "blue" | "orange" | "red" | "gray" {
  if (!g || g.result === "Not required") return "gray";
  if (g.result === "Verified") return "green";
  if (g.result === "Captured") return "blue";
  return g.result === "Low accuracy" ? "orange" : "red";
}

export const LOCATION_FILTERS = [
  { value: "saved", label: "Location saved" },
  { value: "missing", label: "Location not shared" },
  { value: "outside", label: "Outside branch radius" },
  { value: "weak", label: "Weak GPS" },
] as const;

export function matchesLocation(r: Pick<EmployeeAttendance, "gpsIn" | "gpsOut"> | null | undefined, filter: string | undefined): boolean {
  if (!filter) return true;
  const gps = [r?.gpsIn, r?.gpsOut].filter((g): g is GpsEvidence => !!g);
  if (filter === "saved") return gps.some((g) => g.lat !== null);
  if (filter === "missing") return gps.some((g) => g.result === "Location denied");
  if (filter === "outside") return gps.some((g) => g.result === "Outside radius");
  if (filter === "weak") return gps.some((g) => g.result === "Low accuracy");
  return true;
}

export const TIMING_FILTERS = [
  { value: "late", label: "Late punch in" },
  { value: "early", label: "Early punch out" },
  { value: "missing", label: "Missing punch" },
] as const;

/** `flags` come from timingFlags(). */
export function matchesTiming(flags: string[], filter: string | undefined): boolean {
  const start = { late: "Late", early: "Early", missing: "Missing" }[filter ?? ""];
  return !start || flags.some((f) => f.startsWith(start));
}

// ---------------------------------------------------------------------------
// Branch QR text
// ---------------------------------------------------------------------------

/**
 * Text inside the branch QR. With the website address it is a link, so the
 * phone's own camera opens the employee app with the code filled in.
 */
export const qrPayload = (code: string, site = "") => (site ? `${site}/staff?qr=${code}` : `ADV-ATT:${code}`);

/** The 6-character code in a scanned or typed text, or "". */
export function readQrCode(raw: string): string {
  const t = raw.trim();
  const code = (/[?&]qr=([^&#]+)/i.exec(t)?.[1] ?? t.replace(/^ADV-ATT:/i, "")).toUpperCase();
  return /^[A-Z0-9]{6}$/.test(code) ? code : "";
}

// ---------------------------------------------------------------------------
// Punch reminders of the employee app
// ---------------------------------------------------------------------------

/** Minutes before the last punch-in time / the end of the shift at which the employee is reminded. */
export const PUNCH_ALERT_MIN = 5;

/**
 * Today's punch-in and punch-out deadlines (UTC ISO) that still need a reminder.
 * In: shift start + grace minutes. Out: shift end. None on a weekly off, when the
 * shift is not set, or when the punch is already done.
 */
export function punchDeadlines(
  settings: Pick<BranchAttendanceSettings, "shiftStart" | "shiftEnd" | "graceMin" | "weeklyOff">,
  rec: Pick<EmployeeAttendance, "punchInAt" | "punchOutAt" | "source" | "approval"> | null | undefined,
  date: string,
): { in: string | null; out: string | null } {
  if (!rec) {
    const start = isWeeklyOff(settings.weeklyOff, date) ? null : isoFromIST(date, settings.shiftStart ?? "");
    return { in: start && new Date(Date.parse(start) + (settings.graceMin ?? 0) * 60_000).toISOString(), out: null };
  }
  const open = rec.punchInAt && !rec.punchOutAt && rec.source === "EMPLOYEE_PWA" && rec.approval !== "Rejected";
  return { in: null, out: open ? isoFromIST(date, settings.shiftEnd ?? "") : null };
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/** What the register shows for a record. */
export function attendanceState(r: AttendanceFacts | null | undefined, opts: { today?: string; date?: string } = {}): string {
  if (!r) return opts.date && opts.today && opts.date > opts.today ? "—" : "Not marked";
  if (r.approval === "Rejected") return "Rejected";
  if (r.status === null) {
    if (r.punchInAt && !r.punchOutAt) return opts.date && opts.today && opts.date < opts.today ? "Missing punch out" : "Punched in";
    return "Not marked";
  }
  if (r.approval === "Pending") return `${r.status} (pending)`;
  return r.status;
}

/**
 * Timing flags of a day: Late punch in / Early punch out against the branch shift
 * (with grace), and a missing punch. Information only: salary has no late-coming
 * deduction.
 */
export function timingFlags(
  settings: Pick<BranchAttendanceSettings, "shiftStart" | "shiftEnd" | "graceMin">,
  r: Pick<EmployeeAttendance, "punchInAt" | "punchOutAt" | "status" | "source"> | null | undefined,
  opts: { date: string; today: string },
): string[] {
  if (!r) return [];
  const flags: string[] = [];
  const grace = settings.graceMin ?? 0;
  const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const inAt = istHHMM(r.punchInAt);
  const outAt = istHHMM(r.punchOutAt);
  if (settings.shiftStart && inAt && toMin(inAt) > toMin(settings.shiftStart) + grace) flags.push(`Late punch in (${toMin(inAt) - toMin(settings.shiftStart)} min)`);
  if (settings.shiftEnd && outAt && toMin(outAt) < toMin(settings.shiftEnd) - grace) flags.push(`Early punch out (${toMin(settings.shiftEnd) - toMin(outAt)} min)`);
  if (r.punchInAt && !r.punchOutAt && opts.date < opts.today) flags.push("Missing punch out");
  if (!r.punchInAt && r.punchOutAt) flags.push("Missing punch in");
  return flags;
}

export function sourceLabel(r: Pick<EmployeeAttendance, "source" | "approval">): string {
  if (r.source === "MANUAL") return `MANUAL - ${r.approval.toUpperCase()}`;
  return r.approval === "Pending" ? "EMPLOYEE APP - REVIEW" : "EMPLOYEE APP";
}

export function verificationLabel(r: Pick<EmployeeAttendance, "gpsIn" | "gpsOut" | "qrIn" | "qrOut" | "source" | "selfieIn" | "selfieOut">): string {
  const base = checksLabel(r);
  return r.selfieIn || r.selfieOut ? `${base} + selfie` : base;
}

function checksLabel(r: Pick<EmployeeAttendance, "gpsIn" | "gpsOut" | "qrIn" | "qrOut" | "source">): string {
  if (r.source === "MANUAL" && !r.gpsIn) return "Manual entry";
  const gps = [r.gpsIn, r.gpsOut].filter((g): g is GpsEvidence => !!g && g.result !== "Not required");
  const qr = [r.qrIn, r.qrOut].filter((q): q is boolean => q !== null && q !== undefined);
  if (!gps.length && !qr.length) return "Not required";
  const bad = gps.find((g) => g.result !== "Verified" && g.result !== "Captured");
  if (bad) return `Not verified (${bad.result.toLowerCase()})`;
  if (qr.length && !qr.every(Boolean)) return "Not verified";
  const verified = [gps.length && gps.every((g) => g.result === "Verified") ? "GPS" : "", qr.length ? "QR" : ""].filter(Boolean);
  return verified.length ? `Verified (${verified.join(" + ")})` : "Location saved";
}

// ---------------------------------------------------------------------------
// Calendar marks: one letter + colour per day, the same on every screen
// ---------------------------------------------------------------------------

export type MarkTone = "green" | "red" | "orange" | "purple" | "blue" | "teal" | "gray" | "none";

export interface DayMark {
  code: string;
  tone: MarkTone;
}

/** Letter and colour for what attendanceState() returned. */
export function dayMark(state: string): DayMark {
  if (state.endsWith("(pending)")) return { code: "PA", tone: "teal" };
  switch (state) {
    case "Present":
      return { code: "P", tone: "green" };
    case "Half Day":
      return { code: "HD", tone: "orange" };
    case "Leave":
      return { code: "L", tone: "purple" };
    case "Absent":
      return { code: "A", tone: "red" };
    case "Weekly Off":
      return { code: "WO", tone: "blue" };
    case "Punched in":
      return { code: "IN", tone: "green" };
    case "Missing punch out":
      return { code: "MP", tone: "red" };
    case "Rejected":
      return { code: "R", tone: "red" };
    case "Not marked":
      return { code: "?", tone: "gray" };
    default:
      return { code: "", tone: "none" };
  }
}

export const MARK_LEGEND: { state: string; label: string }[] = [
  { state: "Present", label: "Present" },
  { state: "Half Day", label: "Half day" },
  { state: "Leave", label: "Leave" },
  { state: "Absent", label: "Absent" },
  { state: "Weekly Off", label: "Weekly off" },
  { state: "Present (pending)", label: "Pending approval" },
  { state: "Missing punch out", label: "Missing punch out" },
  { state: "Not marked", label: "Not marked" },
];

/** Status filter of the register ("Pending approval" also covers corrections waiting). */
export function matchesState(state: string, filter: string | undefined, pending = false): boolean {
  return !filter || state === filter || (filter === "Pending approval" && (pending || state.endsWith("(pending)")));
}

export function nextMonth(month: string): string {
  return addDays(`${month}-28`, 7).slice(0, 7);
}

// ---------------------------------------------------------------------------
// Salary
// ---------------------------------------------------------------------------

export type AttendanceFacts = Pick<EmployeeAttendance, "status" | "approval" | "punchInAt" | "punchOutAt" | "pendingChange">;

export interface SalaryInput {
  monthlySalary: number;
  month: string;
  weeklyOffRules: WeeklyOffRule[];
  joiningDate?: string;
  /** attendance records of the employee in the month, by date */
  records: Map<string, AttendanceFacts>;
  /** dates after this are not marked yet (normally today) */
  today: string;
  /** advances and incentives entered for the employee in the month */
  entries?: Pick<SalaryEntry, "kind" | "date" | "amount" | "note" | "status">[];
  /** incentive schemes open to the employee in the month */
  schemes?: Pick<IncentiveScheme, "name" | "amount" | "minAttendance">[];
}

export interface SalaryIssue {
  date: string;
  problem: string;
}

export interface SalaryResult {
  calendarDays: number;
  weeklyOffDates: string[];
  weeklyOffDays: number;
  workingDays: number;
  presentDays: number;
  leaveDays: number;
  halfDays: number;
  absentDays: number;
  notJoinedDays: number;
  markedOffDays: number;
  deductionDays: number;
  perDaySalary: number;
  deductionAmount: number;
  /** weekly offs worked (half day = 0.5), paid on top at the per day salary */
  weeklyOffWorkedDays: number;
  weeklyOffPay: number;
  incentives: SlipAmount[];
  incentiveAmount: number;
  advances: SlipAmount[];
  advanceAmount: number;
  netSalary: number;
  /** dates that must be resolved before the slip can be finalised */
  issues: SalaryIssue[];
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

/** Problem with a working date's attendance, or null when it is final. */
export function attendanceIssue(rec: AttendanceFacts | undefined, date: string, today: string): string | null {
  if (!rec) return date > today ? "Not marked yet (future date)" : "Not marked";
  if (rec.pendingChange) return "Correction waiting for approval";
  if (rec.approval === "Rejected") return "Rejected – enter the attendance manually";
  if (rec.status === null) return rec.punchInAt && !rec.punchOutAt ? (date < today ? "Missing punch out" : "Punched in, not out yet") : "Not marked";
  if (rec.approval === "Pending") return "Waiting for approval";
  return null;
}

export function calculateSalary(input: SalaryInput): SalaryResult {
  const dates = monthDates(input.month);
  const weeklyOffDates = dates.filter((d) => isWeeklyOff(input.weeklyOffRules, d));
  const offSet = new Set(weeklyOffDates);
  const workingDays = dates.length - weeklyOffDates.length;
  const counts: Record<AttendanceStatus, number> = { Present: 0, "Half Day": 0, Leave: 0, Absent: 0, "Weekly Off": 0 };
  let notJoined = 0;
  let offWorked = 0;
  const issues: SalaryIssue[] = [];
  for (const date of dates) {
    if (offSet.has(date)) {
      // paid, never deducted; work on it is paid on top once approved
      const rec = input.records.get(date);
      if (!rec || (rec.approval === "Rejected" && !rec.pendingChange) || (input.joiningDate && date < input.joiningDate)) continue;
      const problem = attendanceIssue(rec, date, input.today);
      if (problem) issues.push({ date, problem: `${problem} (weekly off)` });
      else if (rec.status === "Present") offWorked++;
      else if (rec.status === "Half Day") offWorked += 0.5;
      continue;
    }
    if (input.joiningDate && date < input.joiningDate) {
      notJoined++;
      continue;
    }
    const rec = input.records.get(date);
    const problem = attendanceIssue(rec, date, input.today);
    if (problem) {
      issues.push({ date, problem });
      continue;
    }
    counts[rec!.status!]++;
  }
  const deductionDays = counts.Leave + counts.Absent + counts["Half Day"] * 0.5 + notJoined;
  const perDay = workingDays > 0 ? input.monthlySalary / workingDays : 0;
  const deductionAmount = r2(Math.min(input.monthlySalary, perDay * deductionDays));
  const weeklyOffPay = r2(perDay * offWorked);
  // a weekly off given by the manager is not a missed day; days before joining are
  const toAttend = workingDays - counts["Weekly Off"];
  const attendance = toAttend > 0 && !issues.length ? ((counts.Present + counts["Half Day"] * 0.5) / toAttend) * 100 : 0;
  const entries = (input.entries ?? []).filter((e) => e.status === "Active").sort((a, b) => a.date.localeCompare(b.date));
  const total = (list: SlipAmount[]) => r2(list.reduce((sum, x) => sum + x.amount, 0));
  const incentives: SlipAmount[] = [
    ...(input.schemes ?? []).filter((s) => attendance > 0 && attendance >= s.minAttendance).map((s) => ({ label: s.name, amount: s.amount })),
    ...entries.filter((e) => e.kind === "Incentive").map((e) => ({ label: e.note || formatDate(e.date), amount: e.amount })),
  ];
  const advances: SlipAmount[] = entries.filter((e) => e.kind === "Advance").map((e) => ({ label: formatDate(e.date), amount: e.amount }));
  const incentiveAmount = total(incentives);
  const advanceAmount = total(advances);
  return {
    calendarDays: dates.length,
    weeklyOffDates,
    weeklyOffDays: weeklyOffDates.length,
    workingDays,
    presentDays: counts.Present,
    leaveDays: counts.Leave,
    halfDays: counts["Half Day"],
    absentDays: counts.Absent,
    notJoinedDays: notJoined,
    markedOffDays: counts["Weekly Off"],
    deductionDays,
    perDaySalary: r4(perDay),
    deductionAmount,
    weeklyOffWorkedDays: offWorked,
    weeklyOffPay,
    incentives,
    incentiveAmount,
    advances,
    advanceAmount,
    netSalary: r2(input.monthlySalary - deductionAmount + weeklyOffPay + incentiveAmount - advanceAmount),
    issues,
  };
}
