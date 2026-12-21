/**
 * Business rules, ported from the client's Flask DMS. Pure functions only:
 * shared by pages, exports, dashboard, alerts and tests so every screen
 * calculates the same way.
 */

import { addDays, daysBetween, isValidDate, isValidDateTime, msBetweenLocal, nowISTLocal, todayIST } from "./dates";
import { round2 } from "./format";
import type {
  AccidentClaim,
  Claim,
  ClaimStatus,
  CreditBill,
  MotorChassisCase,
  OtherClaim,
  ServiceEntry,
  TatRecord,
  TatStatus,
  Vehicle,
} from "./types";

// ---------------------------------------------------------------------------
// Option lists (exact values used by the client's system)
// ---------------------------------------------------------------------------

export const CLAIM_STATUSES: ClaimStatus[] = ["Pending", "Partially Credited", "Credited", "Rejected", "Hold"];
export const DELIVERY_STATUSES = ["On The Way", "Delivered"] as const;
export const CLAIM_DEPARTMENTS = ["Sales", "Service"] as const;

export const ACCIDENT_STATUSES = [
  "Claim Intimated",
  "Survey Pending",
  "Survey Done",
  "Repair/Pending",
  "Final Bill",
  "Insurance Payment Pending",
  "Payment Received",
  "Vehicle Ready",
  "Delivered",
  "Claim Closed",
] as const;

export const TAT_STATUSES: TatStatus[] = ["Pending", "Parts On The Way", "Resolved", "Closed"];
export const TAT_ACTIVE_STATUSES: TatStatus[] = ["Pending", "Parts On The Way"];
export const DEFAULT_TAT_LIMIT_HOURS = 3;

export const BILL_TYPES = ["Running Repair", "Major Work", "Accidental"] as const;
export const PAYMENT_MODES = ["Cash", "UPI"] as const;

export const MOTOR_STATUSES = [
  "Complaint Reported",
  "Motor Pending",
  "Float Motor Fitted",
  "Motor Received",
  "Motor Replaced",
  "Vehicle Delivered",
  "Closed",
] as const;

export const CHASSIS_STATUSES = [
  "Complaint Reported",
  "Chassis Pending",
  "Chassis Received",
  "Chassis Replaced",
  "Vehicle Delivered",
  "Closed",
] as const;

export const REPLACEMENT_DONE_STATUSES = ["Motor Replaced", "Chassis Replaced", "Vehicle Delivered", "Closed"];

export const TICKET_CATEGORIES = [
  "Software / Application",
  "Login / Access",
  "Warranty / FSC",
  "Accident / Insurance",
  "TAT",
  "Service Tracker",
  "Credit Bills",
  "Dashboard / Reports",
  "Database / Data",
  "Other",
] as const;
export const TICKET_PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;
export const TICKET_STATUSES = ["Open", "In Progress", "Resolved", "Closed"] as const;

export const CALL_STATUSES = ["Connected", "Not Connected", "Busy", "Switched Off", "Wrong Number"] as const;
export const FOLLOW_UP_MODES = ["Call", "SMS", "WhatsApp", "Email", "Visit", "Other"] as const;
export const CUSTOMER_RESPONSES = [
  "Interested",
  "Will Visit",
  "Already Serviced",
  "Not Interested",
  "Not Applicable",
  "Other",
] as const;
export const SERVICE_PAYMENT_STATUSES = ["Pending", "Paid", "Partially Paid", "Not Applicable"] as const;
export const SERVICE_STATUSES = [
  "Upcoming",
  "Due",
  "Appointment Booked",
  "Appointment Missed / Service Not Done",
  "Completed",
] as const;

export const INSURANCE_STATUSES = ["Valid", "Expiring Soon", "Expired", "Details Pending"] as const;
export type InsuranceStatus = (typeof INSURANCE_STATUSES)[number];

// ---------------------------------------------------------------------------
// Running numbers
// ---------------------------------------------------------------------------

/** Warranty: HOS-01, HOS-02 ...  FSC: FSC-01 ... (per dealer + branch + type) */
export function nextClaimNumber(type: "Warranty" | "FSC", existing: string[]): string {
  const prefix = type === "Warranty" ? "HOS" : "FSC";
  let highest = 0;
  for (const value of existing) {
    const v = value.trim().toUpperCase();
    const i = v.lastIndexOf("-");
    if (i > 0 && v.slice(0, i) === prefix && /^\d+$/.test(v.slice(i + 1))) {
      highest = Math.max(highest, Number(v.slice(i + 1)));
    }
  }
  return `${prefix}-${String(highest + 1).padStart(2, "0")}`;
}

/** Accident: ACC01, ACC02 ... (per dealer + branch) */
export function nextAccidentNumber(existing: string[]): string {
  let highest = 0;
  for (const value of existing) {
    const v = value.trim().toUpperCase();
    if (!v.startsWith("ACC")) continue;
    const suffix = v.slice(3).replace(/^-/, "");
    if (/^\d+$/.test(suffix)) highest = Math.max(highest, Number(suffix));
  }
  return `ACC${String(highest + 1).padStart(2, "0")}`;
}

/** Support: SUP-000001 ... (global) */
export function nextTicketNumber(existing: string[]): string {
  let highest = 0;
  for (const value of existing) {
    const m = /^SUP-(\d+)$/.exec(value.trim().toUpperCase());
    if (m) highest = Math.max(highest, Number(m[1]));
  }
  return `SUP-${String(highest + 1).padStart(6, "0")}`;
}

// ---------------------------------------------------------------------------
// Warranty / FSC claims
// ---------------------------------------------------------------------------

export function claimPending(claimValue: number, creditValue: number, rejectionValue: number): number {
  return round2(Math.max(0, (claimValue || 0) - (creditValue || 0) - (rejectionValue || 0)));
}

/** Credit received above (claim - rejection). */
export function claimExtraCredit(claimValue: number, creditValue: number, rejectionValue: number): number {
  const afterRejection = Math.max((claimValue || 0) - (rejectionValue || 0), 0);
  return round2(Math.max((creditValue || 0) - afterRejection, 0));
}

/** Status derived from the amounts (used for Excel imports and suggestions). */
export function autoClaimStatus(claimValue: number, creditValue: number, rejectionValue: number): ClaimStatus {
  const pending = claimPending(claimValue, creditValue, rejectionValue);
  if (pending > 0) return creditValue > 0 ? "Partially Credited" : "Pending";
  if (creditValue > 0) return "Credited";
  if (rejectionValue > 0) return "Rejected";
  return "Pending";
}

/**
 * Validation for a manually chosen claim status, exactly as the client's
 * update screen: "Credited" is refused while any value is pending, and
 * "Hold" needs a reason.
 */
export function validateClaimStatus(c: Pick<Claim, "status" | "claimValue" | "creditValue" | "rejectionValue" | "holdReason">): string | null {
  const pending = claimPending(c.claimValue, c.creditValue, c.rejectionValue);
  if (c.status === "Credited" && pending > 0) {
    return `Pending Value is ${pending.toFixed(2)}. Enter the Rejection Value or select Partially Credited.`;
  }
  if (c.status === "Partially Credited" && (c.creditValue <= 0 || pending <= 0)) {
    return "Partially Credited needs a credit value and a remaining pending value.";
  }
  if (c.status === "Rejected" && pending > 0) {
    return `Pending Value is ${pending.toFixed(2)}. Enter it as rejection value (or credit), or keep the claim Pending / Partially Credited.`;
  }
  if (c.status === "Hold" && !c.holdReason.trim()) return "Hold Reason is required when status is Hold.";
  if (c.creditValue > 0 && !c.status) return "Select a claim status.";
  return null;
}

/**
 * Days between two stages (e.g. LR date -> delivery date, invoice -> credit).
 * Still open: counts to today. Finished: the last count stays (it no longer grows).
 */
export function stageDays(from: string | undefined, to: string | undefined, today = todayIST()): number | null {
  if (!from || !isValidDate(from)) return null;
  const end = to && isValidDate(to) ? to : today;
  return Math.max(0, daysBetween(from, end));
}

/** Delivery date entered => Delivered. Delivered without a date is invalid. */
export function resolveDelivery(deliveryStatus: string, deliveryDate: string): { status: "On The Way" | "Delivered"; error?: string } {
  if (deliveryDate) return { status: "Delivered" };
  if (deliveryStatus === "Delivered") return { status: "Delivered", error: "Delivery Date is required when Delivery Status is Delivered." };
  return { status: "On The Way" };
}

// ---------------------------------------------------------------------------
// Other claims
// ---------------------------------------------------------------------------

export function otherClaimView(c: OtherClaim, today = todayIST()) {
  const pendingValue = claimPending(c.claimValue, c.creditValue, c.rejectionValue);
  const extraCreditValue = claimExtraCredit(c.claimValue, c.creditValue, c.rejectionValue);
  const claimStatus = pendingValue <= 0 ? "Credited" : c.claimSent === "Yes" ? "Processing" : "Pending";
  let noOfDays = 0;
  if (c.claimSent === "Yes" && isValidDate(c.claimSentDate)) {
    const end = c.creditDate && isValidDate(c.creditDate) ? c.creditDate : today;
    noOfDays = Math.max(0, daysBetween(c.claimSentDate, end));
  }
  return { pendingValue, extraCreditValue, claimStatus, noOfDays };
}

// ---------------------------------------------------------------------------
// Accident claims
// ---------------------------------------------------------------------------

export function accidentAmounts(a: Pick<AccidentClaim, "insuranceShareAmount" | "customerShareAmount" | "insurancePayAmount" | "customerPayAmount">) {
  return {
    insurancePending: round2(Math.max(a.insuranceShareAmount - a.insurancePayAmount, 0)),
    customerPending: round2(Math.max(a.customerShareAmount - a.customerPayAmount, 0)),
    insuranceExtra: round2(Math.max(a.insurancePayAmount - a.insuranceShareAmount, 0)),
    customerExtra: round2(Math.max(a.customerPayAmount - a.customerShareAmount, 0)),
  };
}

/** Days since intimation (stops at delivery). */
export function accidentDueDays(a: Pick<AccidentClaim, "intimationDate" | "deliveryDate">, today = todayIST()): number {
  if (!isValidDate(a.intimationDate)) return 0;
  const end = isValidDate(a.deliveryDate) ? a.deliveryDate : today;
  return Math.max(0, daysBetween(a.intimationDate, end));
}

/** Insurer + customer shares must add up to the final bill (when the bill is known). */
export function validateAccidentShares(a: Pick<AccidentClaim, "finalBillAmount" | "insuranceShareAmount" | "customerShareAmount">): string | null {
  if (a.finalBillAmount > 0) {
    const shares = round2(a.insuranceShareAmount + a.customerShareAmount);
    if (Math.abs(shares - a.finalBillAmount) > 1) {
      return `Insurance share + customer share (${shares.toFixed(2)}) must equal the final bill amount (${a.finalBillAmount.toFixed(2)}).`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// TAT
// ---------------------------------------------------------------------------

export interface TatState {
  elapsedMs: number;
  elapsedLabel: string;
  breached: boolean;
  totalVehicleTimeLabel: string;
}

export function durationLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0h 00m";
  const totalMin = Math.floor(ms / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  return days > 0 ? `${days}d ${hours}h ${String(mins).padStart(2, "0")}m` : `${hours}h ${String(mins).padStart(2, "0")}m`;
}

/**
 * Active (Pending / Parts On The Way): elapsed runs to now.
 * Resolved / Closed: elapsed stops at the resolved time (delivery as fallback).
 * Breached when elapsed hours exceed the record's TAT limit.
 */
export function tatState(t: Pick<TatRecord, "status" | "startDatetime" | "resolvedDatetime" | "deliveryDatetime" | "vehicleInDatetime" | "tatLimitHours" | "stopDatetime">, now = nowISTLocal()): TatState {
  const active = TAT_ACTIVE_STATUSES.includes(t.status);
  // work start -> work stop; without a stop time: now (still open) or when it was resolved / delivered
  const end = t.stopDatetime || (active ? now : t.resolvedDatetime || t.deliveryDatetime || now);
  const elapsedMs = isValidDateTime(t.startDatetime) && isValidDateTime(end) ? Math.max(0, msBetweenLocal(t.startDatetime, end)) : 0;
  const breached = Boolean(t.startDatetime && t.tatLimitHours > 0 && elapsedMs > t.tatLimitHours * 3_600_000);
  const totalVehicleTimeLabel =
    isValidDateTime(t.vehicleInDatetime) && isValidDateTime(t.deliveryDatetime)
      ? durationLabel(msBetweenLocal(t.vehicleInDatetime, t.deliveryDatetime))
      : "—";
  return { elapsedMs, elapsedLabel: durationLabel(elapsedMs), breached, totalVehicleTimeLabel };
}

// ---------------------------------------------------------------------------
// Service tracker
// ---------------------------------------------------------------------------

/** Service window in days after sale: 1st 35-40, then every 65 days (100-105, 165-170, ...). */
export function serviceWindow(serviceNo: number): [number, number] {
  const start = 35 + 65 * (serviceNo - 1);
  return [start, start + 5];
}

/** Paid services go on after the 6th: completing the last one schedules the next (limit only against wrong entries). */
export const LAST_SERVICE = 99;

export function serviceType(serviceNo: number): "Free" | "Paid" {
  return serviceNo <= 3 ? "Free" : "Paid";
}

export function serviceDueDates(saleDate: string, serviceNo: number): { dueStartDate: string; dueEndDate: string } {
  const [s, e] = serviceWindow(serviceNo);
  return { dueStartDate: addDays(saleDate, s), dueEndDate: addDays(saleDate, e) };
}

export function serviceLabel(serviceNo: number): string {
  const teen = serviceNo % 100 >= 11 && serviceNo % 100 <= 13;
  const suffix = teen ? "th" : (["th", "st", "nd", "rd"][serviceNo % 10] ?? "th");
  return `${serviceNo}${suffix} ${serviceType(serviceNo) === "Free" ? "Free" : "Paid"} Service`;
}

export function serviceStatus(s: Pick<ServiceEntry, "completedDate" | "appointmentDate" | "dueStartDate">, today = todayIST()): (typeof SERVICE_STATUSES)[number] {
  if (s.completedDate) return "Completed";
  if (isValidDate(s.appointmentDate)) {
    return s.appointmentDate < today ? "Appointment Missed / Service Not Done" : "Appointment Booked";
  }
  if (!isValidDate(s.dueStartDate)) return "Upcoming";
  return today >= s.dueStartDate ? "Due" : "Upcoming";
}

// ---------------------------------------------------------------------------
// Credit bills
// ---------------------------------------------------------------------------

export function creditBillView(b: CreditBill, today = todayIST()) {
  const creditAmount = round2(b.payments.reduce((sum, p) => sum + p.amount, 0));
  const cashAmount = round2(b.payments.filter((p) => p.mode === "Cash").reduce((s, p) => s + p.amount, 0));
  const upiAmount = round2(b.payments.filter((p) => p.mode === "UPI").reduce((s, p) => s + p.amount, 0));
  const dueAmount = round2(Math.max(b.billAmount - creditAmount, 0));
  const status: "Pending" | "Partially Credited" | "Credited" =
    b.billAmount > 0 && creditAmount >= b.billAmount ? "Credited" : creditAmount > 0 ? "Partially Credited" : "Pending";
  const lastPaymentDate = b.payments.map((p) => p.date).sort().at(-1) ?? "";
  const lastMode = b.payments.at(-1)?.mode ?? "";
  // Ageing: invoice date to today; stops at the date it was fully credited.
  const start = isValidDate(b.invoiceDate) ? b.invoiceDate : b.createdAt.slice(0, 10);
  const end = status === "Credited" && lastPaymentDate ? lastPaymentDate : today;
  const totalDays = Math.max(0, daysBetween(start, end));
  return { creditAmount, cashAmount, upiAmount, dueAmount, status, lastPaymentDate, lastMode, totalDays };
}

// ---------------------------------------------------------------------------
// Motor & chassis replacement
// ---------------------------------------------------------------------------

export function motorChassisPendingDays(c: Pick<MotorChassisCase, "complaintDate" | "status" | "replacementCompletedDate" | "vehicleDeliveryDate">, today = todayIST()): number {
  if (!isValidDate(c.complaintDate)) return 0;
  const completion = c.vehicleDeliveryDate || c.replacementCompletedDate;
  const end = REPLACEMENT_DONE_STATUSES.includes(c.status) && isValidDate(completion) ? completion : today;
  return Math.max(0, daysBetween(c.complaintDate, end));
}

export function statusesFor(type: "Motor" | "Chassis"): readonly string[] {
  return type === "Motor" ? MOTOR_STATUSES : CHASSIS_STATUSES;
}

// ---------------------------------------------------------------------------
// Vehicle insurance
// ---------------------------------------------------------------------------

export function insuranceStatus(v: Pick<Vehicle, "insuranceCompany" | "insuranceExpiryDate">, today = todayIST()): InsuranceStatus {
  if (!v.insuranceCompany.trim() || !isValidDate(v.insuranceExpiryDate)) return "Details Pending";
  if (v.insuranceExpiryDate < today) return "Expired";
  if (v.insuranceExpiryDate <= addDays(today, 30)) return "Expiring Soon";
  return "Valid";
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

export type Priority = "Low" | "Medium" | "High" | "Critical";

/** Overdue after N days (default 15), or past a due date. Overdue raises priority to High. */
export function alertPriority(opts: { ageDays: number; dueDate?: string; overdueAfterDays?: number; base?: Priority }, today = todayIST()) {
  const overdue = opts.dueDate ? opts.dueDate < today : opts.ageDays >= (opts.overdueAfterDays ?? 15);
  let priority: Priority = opts.base ?? (overdue ? "High" : "Medium");
  if (overdue && (priority === "Low" || priority === "Medium")) priority = "High";
  return { overdue, dueToday: opts.dueDate === today, priority };
}
