/**
 * Service Inflow vs Delivered (workshop inflow control report).
 *
 * Pure calculation on job cards, shared by the screen, the Excel export and
 * the PDF, so all three always agree. Rules (client specification):
 *  - only Free Service (1st-3rd), Paid Service (4th-11th and generic) and
 *    Running Repair job cards; PDI, Accident and every other job type are left out;
 *  - Closed is the only status that means Delivered (on its closed date);
 *    UnAllocated, Allocated, Suspended, Job Complete and Invoiced are pending;
 *  - Cancelled job cards are shown in the vehicle list with their real status
 *    but are not counted in the summary (owner to confirm the KPI treatment).
 */

import { addDays, daysBetween } from "./dates";
import { inflowCategory } from "./wpr";

export const INFLOW_TYPES = ["Free Service", "Paid Service", "Running Repair"] as const;
export type InflowType = (typeof INFLOW_TYPES)[number];

/** Longest range the report builds (one summary row per day and service type). */
export const INFLOW_MAX_DAYS = 62;

export const INFLOW_METRICS = ["opening", "new", "delivered", "pending", "over2", "sameDay"] as const;
export type InflowMetric = (typeof INFLOW_METRICS)[number];

export const METRIC_LABELS: Record<InflowMetric, string> = {
  opening: "Vehicles available in workshop at start of day (opening pending)",
  new: "New vehicles reported for service today",
  delivered: "Vehicles delivered today (closed)",
  pending: "Pending vehicles at end of day",
  over2: "Vehicles pending for more than 2 days",
  sameDay: "Same day vehicle in & out",
};

export interface InflowJob {
  id: string;
  jobCardDate: string;
  status: string;
  closedDate?: string;
  jobType: string;
}

/** Report service type of a job type, or null when the job type is not part of this report. */
export function inflowType(jobType: string): InflowType | null {
  const c = inflowCategory(jobType);
  return c === "Free Service" || c === "Paid Service" || c === "Running Repair" ? c : null;
}

export const isCancelled = (j: { status: string }) => j.status.trim().toLowerCase() === "cancelled";
const isClosed = (j: { status: string }) => j.status.trim().toLowerCase() === "closed";

/** Delivered by the end of day `d` (a Closed job card without a closed date counts as delivered earlier). */
function deliveredBy(j: InflowJob, d: string): boolean {
  return isClosed(j) && (!j.closedDate || j.closedDate <= d);
}

/** Counted in the summary at all. */
export function countable(j: InflowJob): boolean {
  return !isCancelled(j) && inflowType(j.jobType) !== null && !!j.jobCardDate;
}

/** Whether a job card is in the given metric on day `d`. */
export function inMetric(j: InflowJob, metric: InflowMetric, d: string): boolean {
  if (!countable(j)) return false;
  switch (metric) {
    case "opening":
      return j.jobCardDate < d && !deliveredBy(j, addDays(d, -1));
    case "new":
      return j.jobCardDate === d;
    case "delivered":
      return isClosed(j) && j.closedDate === d;
    case "pending":
      return j.jobCardDate <= d && !deliveredBy(j, d);
    case "over2":
      return j.jobCardDate <= d && !deliveredBy(j, d) && daysBetween(j.jobCardDate, d) > 2;
    case "sameDay":
      return j.jobCardDate === d && isClosed(j) && j.closedDate === d;
  }
}

export interface InflowCounts {
  opening: number;
  new: number;
  delivered: number;
  pending: number;
  over2: number;
  sameDay: number;
  /** same day in & out / new reported x 100 (0 when nothing was reported) */
  sameDayPct: number;
}

export interface InflowSummaryRow extends InflowCounts {
  date: string;
  type: InflowType;
}

const pct = (sameDay: number, reported: number) => (reported > 0 ? (sameDay / reported) * 100 : 0);

/** Every date from `from` to `to` (inclusive). */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length <= INFLOW_MAX_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}

export function inflowSummary(jobs: InflowJob[], from: string, to: string): { rows: InflowSummaryRow[]; total: InflowCounts } {
  const list = jobs.filter(countable);
  const rows: InflowSummaryRow[] = [];
  for (const date of datesBetween(from, to)) {
    for (const type of INFLOW_TYPES) {
      const ofType = list.filter((j) => inflowType(j.jobType) === type);
      const c = (m: InflowMetric) => ofType.filter((j) => inMetric(j, m, date)).length;
      const opening = c("opening");
      const reported = c("new");
      const delivered = c("delivered");
      const sameDay = c("sameDay");
      // formula from the specification: opening + new - delivered
      rows.push({ date, type, opening, new: reported, delivered, pending: opening + reported - delivered, over2: c("over2"), sameDay, sameDayPct: pct(sameDay, reported) });
    }
  }
  const sum = (k: keyof Omit<InflowCounts, "sameDayPct">) => rows.reduce((s, r) => s + r[k], 0);
  const total: InflowCounts = {
    opening: sum("opening"),
    new: sum("new"),
    delivered: sum("delivered"),
    pending: sum("pending"),
    over2: sum("over2"),
    sameDay: sum("sameDay"),
    sameDayPct: pct(sum("sameDay"), sum("new")),
  };
  return { rows, total };
}

/**
 * Job cards behind one summary figure. `date` empty = the whole range (total
 * row), `type` empty = every service type. With no metric: every vehicle in
 * the workshop during the range (pending at the start or reported in it).
 */
export function inflowDetailIds(jobs: InflowJob[], from: string, to: string, pick: { metric?: InflowMetric; date?: string; type?: InflowType }): Set<string> {
  const dates = pick.date ? [pick.date] : datesBetween(from, to);
  const out = new Set<string>();
  for (const j of jobs) {
    const t = inflowType(j.jobType);
    if (!t || !j.jobCardDate || (pick.type && t !== pick.type)) continue;
    if (!pick.metric) {
      // vehicle list: in the workshop at some point of the range (cancelled ones show with their status)
      if (j.jobCardDate <= to && (isCancelled(j) ? j.jobCardDate >= from : !deliveredBy(j, addDays(from, -1)))) out.add(j.id);
      continue;
    }
    if (dates.some((d) => inMetric(j, pick.metric!, d))) out.add(j.id);
  }
  return out;
}

/** Job age in whole days: open on the report date -> report date - job date; delivered -> closed date - job date. */
export function jobAge(j: InflowJob, reportDate: string): number | null {
  if (!j.jobCardDate) return null;
  if (isClosed(j) && j.closedDate && j.closedDate <= reportDate) return Math.max(0, daysBetween(j.jobCardDate, j.closedDate));
  return Math.max(0, daysBetween(j.jobCardDate, reportDate));
}
