/**
 * Employee attendance & simple salary rules (client specification, sections
 * 5-11). Pure functions shared by the employee app, the manager screens,
 * payroll and the salary slip, so every screen calculates the same way.
 *
 *  Salary = fixed monthly salary only.
 *  Actual working days = calendar days - configured weekly-off days.
 *  Per day salary      = monthly salary / actual working days.
 *  Deduction days      = leave + absent + half days x 0.5
 *                        (+ working days before the date of joining).
 *  Net salary          = monthly salary - per day salary x deduction days.
 *  Weekly off is paid and never deducted. No deduction for late arrival.
 */

import { addDays, isValidDate } from "./dates";
import type { AttendanceStatus, BranchAttendanceSettings, EmployeeAttendance, GpsEvidence, WeeklyOffRule } from "./types";

export const FORMULA_VERSION = "v1 (fixed salary / actual working days)";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Suggested starting values; every branch sets its own. */
export const DEFAULT_RADIUS_M = 150;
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

export function checkGps(settings: BranchAttendanceSettings, reading: GpsReading | null): GpsEvidence {
  if (!settings.geofenceEnabled) return { lat: null, lng: null, accuracyM: null, capturedAt: "", distanceM: null, result: "Not required" };
  if (!reading || settings.latitude === null || settings.longitude === null) {
    return { lat: reading?.lat ?? null, lng: reading?.lng ?? null, accuracyM: reading?.accuracyM ?? null, capturedAt: reading?.capturedAt ?? "", distanceM: null, result: "Location denied" };
  }
  const dist = Math.round(distanceM(settings.latitude, settings.longitude, reading.lat, reading.lng));
  const base = { lat: reading.lat, lng: reading.lng, accuracyM: Math.round(reading.accuracyM), capturedAt: reading.capturedAt, distanceM: dist };
  if (reading.accuracyM > settings.maxAccuracyM) return { ...base, result: "Low accuracy" };
  if (dist > settings.radiusM) return { ...base, result: "Outside radius" };
  return { ...base, result: "Verified" };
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

export function verificationLabel(r: Pick<EmployeeAttendance, "gpsIn" | "gpsOut" | "qrIn" | "qrOut" | "source">): string {
  if (r.source === "MANUAL" && !r.gpsIn) return "Manual entry";
  const gps = [r.gpsIn, r.gpsOut].filter((g): g is GpsEvidence => !!g);
  const qr = [r.qrIn, r.qrOut].filter((q): q is boolean => q !== null && q !== undefined);
  const gpsNeeded = gps.some((g) => g.result !== "Not required");
  const gpsOk = gpsNeeded && gps.every((g) => g.result === "Verified" || g.result === "Not required");
  const qrOk = qr.length > 0 && qr.every(Boolean);
  if (!gpsNeeded && !qr.length) return "Not required";
  const bad = gps.find((g) => g.result !== "Verified" && g.result !== "Not required");
  if ((gpsNeeded && !gpsOk) || (qr.length && !qrOk)) return `Not verified${bad ? ` (${bad.result.toLowerCase()})` : ""}`;
  return `Verified (${[gpsNeeded ? "GPS" : "", qr.length ? "QR" : ""].filter(Boolean).join(" + ")})`;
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
  const issues: SalaryIssue[] = [];
  for (const date of dates) {
    if (offSet.has(date)) continue; // paid, never deducted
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
    netSalary: r2(input.monthlySalary - deductionAmount),
    issues,
  };
}
