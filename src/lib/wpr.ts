/**
 * Workshop Performance Report: pure rules shared by the server (calculation
 * service), the screens and the print/PDF view, so every place uses the
 * exact same definitions (Developer Implementation Specification v1.0).
 *
 *  - Financial Year runs 1 April - 31 March ("2026-27" = Apr 2026 - Mar 2027).
 *  - Each head is grouped by its own source date (Job Card Date, Inv Date,
 *    DocDate, Claim Date); manual values by the selected FY + month.
 *  - Missing data is Pending / Not Uploaded (null), never a silent zero.
 *  - Full precision internally; rounding only for display.
 */

import type { WprSourceKey } from "./types";

// ---------------------------------------------------------------------------
// Financial year and months
// ---------------------------------------------------------------------------

export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-27" for any date from 2026-04-01 to 2027-03-31. "" for an invalid date. */
export function fyOf(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(ymd ?? "");
  if (!m) return "";
  const y = Number(m[1]);
  const start = Number(m[2]) >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** "2026-04" from "2026-04-15". */
export function monthOf(ymd: string): string {
  return /^\d{4}-\d{2}/.test(ymd ?? "") ? ymd.slice(0, 7) : "";
}

export function isFy(value: string | undefined | null): value is string {
  const m = /^(\d{4})-(\d{2})$/.exec(value ?? "");
  return !!m && (Number(m[1]) + 1) % 100 === Number(m[2]);
}

export function fyStartYear(fy: string): number {
  return Number(fy.slice(0, 4));
}

/** The 12 report months of a FY, April first: ["2026-04", ..., "2027-03"]. */
export function fyMonths(fy: string): string[] {
  const y = fyStartYear(fy);
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((3 + i) % 12) + 1;
    return `${m >= 4 ? y : y + 1}-${String(m).padStart(2, "0")}`;
  });
}

/**
 * Month filter value -> report month of the FY. Filters use the month number
 * ("04") so the month list does not depend on the FY picked in the same form;
 * a full "2026-04" is accepted too. null when not a month of the FY.
 */
export function resolveMonth(fy: string, value: string | undefined | null): string | null {
  if (!value) return null;
  const months = fyMonths(fy);
  if (months.includes(value)) return value;
  return /^\d{2}$/.test(value) ? months.find((m) => m.endsWith(`-${value}`)) ?? null : null;
}

/** Month filter options, April first: { value: "04", label: "April" }. */
export const MONTH_FILTER_OPTIONS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map((m) => ({
  value: String(m).padStart(2, "0"),
  label: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1],
}));

export function monthLabel(month: string, long = false): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month;
  const name = MONTH_SHORT[Number(m[2]) - 1];
  return long ? `${name} ${m[1]}` : `${name} '${m[1].slice(2)}`;
}

export function fyLabel(fy: string): string {
  return `FY ${fy.slice(0, 4)}–${fy.slice(5)}`;
}

/** FYs offered in filters: from FY 2024-25 to the next FY. */
export function fyOptions(today: string): string[] {
  const current = fyStartYear(fyOf(today) || "2026-27");
  const out: string[] = [];
  for (let y = current + 1; y >= 2024; y--) out.push(`${y}-${String((y + 1) % 100).padStart(2, "0")}`);
  return out;
}

// ---------------------------------------------------------------------------
// Job card / vehicle inflow
// ---------------------------------------------------------------------------

export const INFLOW_CATEGORIES = ["Free Service", "Running Repair", "Paid Service", "PDI", "Accident Vehicle"] as const;
export type InflowCategory = (typeof INFLOW_CATEGORIES)[number];

const ORDINAL = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th", "11th"];

/** Job types offered on the job card form, in the order of the specification. */
export const JOB_TYPES: string[] = [
  ...ORDINAL.slice(0, 3).map((o) => `${o} Free Service`),
  "Running Repair",
  ...ORDINAL.slice(3).map((o) => `${o} Paid Service`),
  "Paid Service",
  "PDI",
  "Accident",
];

/** Job card statuses. Which ones count in Vehicle Inflow is a Super Admin setting. */
/**
 * Job card workflow (manual job cards). The status is never picked by hand:
 * it follows the work entered on the job card (see jobCardStatus).
 */
export const JOB_CARD_WORKFLOW = ["Unallocated", "Allocated", "Job Complete", "Invoiced", "Closed"] as const;

/** Statuses imported from the manufacturer DMS file (older job cards may have them). */
export const LEGACY_JOB_CARD_STATUSES = ["Open", "In Progress", "Suspended"];

export const JOB_CARD_STATUSES: string[] = [...JOB_CARD_WORKFLOW, "Cancelled", ...LEGACY_JOB_CARD_STATUSES];

/** Statuses that existed before the workflow (counted-status rules saved then did not know the new ones). */
export const PRE_WORKFLOW_STATUSES = ["Open", "In Progress", "Closed", "Invoiced", "Suspended", "Cancelled"];

export interface JobCardProgress {
  technicianId?: string;
  technician?: string;
  jobCompletedDate?: string;
  invoiceNo?: string;
  invoiceDate?: string;
  closedDate?: string;
  cancelReason?: string;
}

/** Automatic status: Unallocated -> Allocated (technician) -> Job Complete -> Invoiced -> Closed; a cancel reason cancels it. */
export function jobCardStatus(p: JobCardProgress): string {
  if (p.cancelReason?.trim()) return "Cancelled";
  if (p.closedDate) return "Closed";
  if (p.invoiceNo && p.invoiceDate) return "Invoiced";
  if (p.jobCompletedDate) return "Job Complete";
  if (p.technicianId || p.technician) return "Allocated";
  return "Unallocated";
}

/**
 * Next job card number of a series: the trailing digits go up by one and keep
 * their width ("JC/26-27/0099" -> "JC/26-27/0100"). null when the number does
 * not end in digits.
 */
export function nextJobCardNo(last: string): string | null {
  const m = /^(.*?)(\d+)$/.exec(last.trim());
  if (!m) return null;
  const n = String(Number(m[2]) + 1);
  return m[1] + n.padStart(m[2].length, "0");
}

/**
 * Default status rule until the owner confirms one (spec section 14): every
 * status except Cancelled, as in the process deck. Super Admin can change it
 * in Workshop Report settings; the report always shows the rule in use.
 */
export const DEFAULT_COUNTED_STATUSES = JOB_CARD_STATUSES.filter((s) => s !== "Cancelled");

/** Report category of a job type, or null when it is not one of the mapped types. */
export function inflowCategory(jobType: string): InflowCategory | null {
  const t = jobType.trim().toLowerCase().replace(/\s+/g, " ");
  if (/^(1st|2nd|3rd|first|second|third) free service$/.test(t)) return "Free Service";
  if (t === "running repair" || t === "rr") return "Running Repair";
  if (/^(4th|5th|6th|7th|8th|9th|10th|11th) paid service$/.test(t) || t === "paid service") return "Paid Service";
  if (t === "pdi") return "PDI";
  if (t === "accident" || t === "accident vehicle") return "Accident Vehicle";
  return null;
}

/** Normalises a job type read from a file to the form's spelling ("1st free service" -> "1st Free Service"). */
export function normalizeJobType(value: string): string | null {
  const t = value.trim().toLowerCase().replace(/\s+/g, " ");
  const words: Record<string, string> = { first: "1st", second: "2nd", third: "3rd", fourth: "4th", fifth: "5th", sixth: "6th", seventh: "7th", eighth: "8th", ninth: "9th", tenth: "10th", eleventh: "11th" };
  const fixed = t.replace(/^(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh)\b/, (w) => words[w]);
  const hit = JOB_TYPES.find((j) => j.toLowerCase() === fixed);
  if (hit) return hit;
  if (fixed === "accident vehicle") return "Accident";
  if (fixed === "rr") return "Running Repair";
  return null;
}

// ---------------------------------------------------------------------------
// Formulas (spec section 9). PARTS_MARGIN is the owner's agreed model.
// ---------------------------------------------------------------------------

/**
 * Profit Parts = 28% of the parts sale, worked out per invoice (rounded to paise):
 *  - job card invoice (S301): 28% of Parts Amt, less Header Discount
 *  - counter invoice (P101): 28% of Taxable Amt, less Header Disc and the signed Round Off
 */
export const PARTS_MARGIN = 0.28;
export const WORKSHOP_PARTS_MARGIN = PARTS_MARGIN;

/** Source heads and their states for one branch-month (or a whole scope). */
export interface SourceState {
  /** "data": records exist; "nil": confirmed none; "pending": not uploaded / not entered; "partial": some branches pending */
  state: "data" | "nil" | "pending" | "partial";
  /** branches with data or nil, out of branches in scope */
  done: number;
  of: number;
}

export const SOURCE_LABELS: Record<WprSourceKey | "manual", string> = {
  jobCards: "Job cards",
  workshopInvoices: "Job card invoices",
  counterInvoices: "Counter invoices",
  fscClaims: "FSC claims",
  warrantyClaims: "Warranty claims",
  manual: "Monthly values",
};

/** Raw sums for one month in scope. null = no value available (pending). */
export interface MonthInputs {
  inflow: Record<InflowCategory, number> | null;
  workshopPartsSale: number | null;
  /** Header Discount of the job card invoices (subtracted in full from net profit) */
  workshopHeaderDisc: number | null;
  /** sum of 28% of Parts Amt, per invoice */
  workshopProfitGross: number | null;
  workshopLabour: number | null;
  counterPartsSale: number | null;
  /** sum of 28% of Taxable Amt, per invoice */
  counterProfitGross: number | null;
  /** counter Header Disc + signed Round Off (subtracted from net profit) */
  counterAdjust: number | null;
  fscParts: number | null;
  fscLabour: number | null;
  warrantyParts: number | null;
  warrantyPartsLabour: number | null;
  otherLabour: number | null;
  incentive: number | null;
}

export interface MonthFigures extends MonthInputs {
  month: string;
  /** false for months after today (not started) */
  started: boolean;
  totalJobCards: number | null;
  totalPartsSale: number | null;
  nonProfitParts: number | null;
  totalLabour: number | null;
  workshopPartsProfit: number | null;
  counterPartsProfit: number | null;
  revenue: number | null;
  netProfit: number | null;
  /** true when every source and manual value is available */
  complete: boolean;
  /** names of the heads that are pending */
  pending: string[];
  sources: Record<WprSourceKey | "manual", SourceState>;
}

/** Sum of the values that exist; null if none exists. */
export function sumAvailable(...values: (number | null)[]): number | null {
  const have = values.filter((v): v is number => v !== null);
  return have.length ? have.reduce((a, b) => a + b, 0) : null;
}

const HEAD_LABELS: [keyof MonthInputs, string][] = [
  ["inflow", "Vehicle inflow"],
  ["workshopPartsSale", "Workshop parts / labour"],
  ["counterPartsSale", "Counter parts"],
  ["fscParts", "FSC parts"],
  ["fscLabour", "FSC labour"],
  ["warrantyParts", "Warranty parts"],
  ["warrantyPartsLabour", "Warranty parts labour"],
  ["otherLabour", "Other labour"],
  ["incentive", "Incentive"],
];

/** Applies the report formulas to one month's inputs. */
export function computeMonth(
  month: string,
  inputs: MonthInputs,
  sources: MonthFigures["sources"],
  started: boolean,
): MonthFigures {
  const totalJobCards = inputs.inflow ? INFLOW_CATEGORIES.reduce((s, c) => s + inputs.inflow![c], 0) : null;
  const totalPartsSale = sumAvailable(inputs.workshopPartsSale, inputs.counterPartsSale);
  const nonProfitParts = sumAvailable(inputs.fscParts, inputs.warrantyParts);
  const totalLabour = sumAvailable(inputs.workshopLabour, inputs.fscLabour, inputs.warrantyPartsLabour, inputs.otherLabour);
  const workshopPartsProfit = inputs.workshopProfitGross;
  const counterPartsProfit = inputs.counterProfitGross;
  const revenue = sumAvailable(totalPartsSale, nonProfitParts, totalLabour, inputs.incentive);
  const netProfit = sumAvailable(workshopPartsProfit, counterPartsProfit, totalLabour, inputs.incentive, inputs.workshopHeaderDisc === null ? null : -inputs.workshopHeaderDisc, inputs.counterAdjust === null ? null : -inputs.counterAdjust);
  const pending = started ? HEAD_LABELS.filter(([k]) => inputs[k] === null).map(([, label]) => label) : [];
  return {
    month,
    started,
    ...inputs,
    totalJobCards,
    totalPartsSale,
    nonProfitParts,
    totalLabour,
    workshopPartsProfit,
    counterPartsProfit,
    revenue,
    netProfit,
    complete: started && pending.length === 0,
    pending,
    sources,
  };
}

/** FY totals: sums of the available month values (incomplete months are flagged separately). */
export function totalsOf(months: MonthFigures[]) {
  const pick = (k: keyof MonthFigures) => sumAvailable(...months.map((m) => (typeof m[k] === "number" ? (m[k] as number) : null)));
  const inflow = Object.fromEntries(
    INFLOW_CATEGORIES.map((c) => [c, months.reduce((s, m) => s + (m.inflow ? m.inflow[c] : 0), 0)]),
  ) as Record<InflowCategory, number>;
  return {
    inflow: months.some((m) => m.inflow) ? inflow : null,
    totalJobCards: pick("totalJobCards"),
    workshopPartsSale: pick("workshopPartsSale"),
    workshopHeaderDisc: pick("workshopHeaderDisc"),
    counterAdjust: pick("counterAdjust"),
    counterPartsSale: pick("counterPartsSale"),
    totalPartsSale: pick("totalPartsSale"),
    fscParts: pick("fscParts"),
    warrantyParts: pick("warrantyParts"),
    nonProfitParts: pick("nonProfitParts"),
    workshopLabour: pick("workshopLabour"),
    fscLabour: pick("fscLabour"),
    warrantyPartsLabour: pick("warrantyPartsLabour"),
    otherLabour: pick("otherLabour"),
    totalLabour: pick("totalLabour"),
    incentive: pick("incentive"),
    workshopPartsProfit: pick("workshopPartsProfit"),
    counterPartsProfit: pick("counterPartsProfit"),
    revenue: pick("revenue"),
    netProfit: pick("netProfit"),
    startedMonths: months.filter((m) => m.started).length,
    completeMonths: months.filter((m) => m.complete).length,
    pendingMonths: months.filter((m) => m.started && !m.complete).map((m) => m.month),
  };
}

export type WprTotals = ReturnType<typeof totalsOf>;
