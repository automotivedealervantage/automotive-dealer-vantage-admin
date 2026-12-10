import "server-only";
import { daysBetween, isValidDate, todayIST } from "@/lib/dates";
import type { SessionUser } from "@/lib/permissions";
import {
  INFLOW_MAX_DAYS,
  INFLOW_METRICS,
  INFLOW_TYPES,
  inflowDetailIds,
  inflowSummary,
  inflowType,
  jobAge,
  type InflowCounts,
  type InflowJob,
  type InflowMetric,
  type InflowSummaryRow,
  type InflowType,
} from "@/lib/serviceInflow";
import type { Column, Row } from "@/lib/table";
import { loadScoped, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

/** Details report: exactly the 11 columns of the specification. */
export const inflowDetailColumns: Column[] = [
  { key: "no", label: "No.", type: "number" },
  { key: "customerName", label: "Customer name" },
  { key: "customerMobile", label: "Mobile no." },
  { key: "registrationNo", label: "Reg no." },
  { key: "jobCardDate", label: "Job date", type: "date" },
  { key: "jobCardNo", label: "Job no.", type: "mono", link: true },
  { key: "type", label: "Job type" },
  { key: "status", label: "Job status", type: "badge" },
  { key: "age", label: "Job age (days)", type: "number" },
  { key: "technician", label: "Technician name" },
  { key: "serviceAdvisor", label: "Service advisor name" },
];

/** Summary as a flat table (Excel export). */
export const inflowSummaryColumns: Column[] = [
  { key: "date", label: "Date", type: "date" },
  { key: "type", label: "Service type" },
  { key: "opening", label: "Vehicles available in workshop at start of day (opening pending)", type: "number" },
  { key: "new", label: "New vehicles reported for service today", type: "number" },
  { key: "delivered", label: "Vehicles delivered today (closed)", type: "number" },
  { key: "pending", label: "Pending vehicles at end of day", type: "number" },
  { key: "over2", label: "Vehicles pending for more than 2 days", type: "number" },
  { key: "sameDay", label: "Same day vehicle in & out", type: "number" },
  { key: "sameDayPct", label: "Same day delivery %" },
];

export interface InflowFilters {
  dealer?: string;
  branch?: string;
  model?: string;
  from: string;
  to: string;
  /** drill-down from a summary figure */
  metric?: InflowMetric;
  date?: string;
  type?: InflowType;
  /** vehicle list tab (service type) */
  tab?: InflowType;
}

export function readInflowFilters(sp: SP): InflowFilters {
  const today = todayIST();
  const from = isValidDate(sp.from) ? sp.from : today;
  const to = isValidDate(sp.to) ? sp.to : from;
  const asType = (v?: string) => ((INFLOW_TYPES as readonly string[]).includes(v ?? "") ? (v as InflowType) : undefined);
  return {
    dealer: sp.dealer || undefined,
    branch: sp.branch || undefined,
    model: sp.model || undefined,
    from,
    to,
    metric: (INFLOW_METRICS as readonly string[]).includes(sp.m ?? "") ? (sp.m as InflowMetric) : undefined,
    date: isValidDate(sp.d) ? sp.d : undefined,
    type: asType(sp.t),
    tab: asType(sp.tab),
  };
}

export const pctText = (v: number) => `${v.toFixed(2)}%`;

export interface InflowReport {
  filters: InflowFilters;
  /** why the report is not built (missing dealer, wrong range) */
  problem: string | null;
  models: string[];
  rows: InflowSummaryRow[];
  total: InflowCounts;
  /** vehicle list of the picked figure (or all vehicles), before the tab */
  details: Row[];
  tabCounts: Record<"all" | InflowType, number>;
  generatedAt: string;
}

const EMPTY: InflowCounts = { opening: 0, new: 0, delivered: 0, pending: 0, over2: 0, sameDay: 0, sameDayPct: 0 };

export async function buildInflowReport(user: SessionUser, sp: SP): Promise<InflowReport> {
  const filters = readInflowFilters(sp);
  const base: InflowReport = {
    filters,
    problem: null,
    models: [],
    rows: [],
    total: EMPTY,
    details: [],
    tabCounts: { all: 0, "Free Service": 0, "Paid Service": 0, "Running Repair": 0 },
    generatedAt: new Date().toISOString(),
  };
  if (user.role === "SUPER_ADMIN" && !filters.dealer) return { ...base, problem: "Select a dealer to generate the report." };
  if (filters.to < filters.from) return { ...base, problem: "To date must be on or after From date." };
  if (daysBetween(filters.from, filters.to) + 1 > INFLOW_MAX_DAYS) return { ...base, problem: `Pick a range of at most ${INFLOW_MAX_DAYS} days.` };

  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "jobCards", { dealer: filters.dealer, branch: filters.branch }), nameMaps()]);
  const inReport = all.filter((j) => inflowType(j.jobType) !== null);
  const models = [...new Set(inReport.map((j) => (j.modelDescription ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const model = filters.model?.toLowerCase();
  const jobs = inReport.filter((j) => !model || (j.modelDescription ?? "").trim().toLowerCase() === model);
  const asInflow = (j: (typeof jobs)[number]): InflowJob => ({ id: j.id, jobCardDate: j.jobCardDate, status: j.status, closedDate: j.closedDate, jobType: j.jobType });

  const { rows, total } = inflowSummary(jobs.map(asInflow), filters.from, filters.to);
  const ids = inflowDetailIds(jobs.map(asInflow), filters.from, filters.to, { metric: filters.metric, date: filters.date, type: filters.type });
  const reportDate = filters.date ?? filters.to;
  const picked = jobs.filter((j) => ids.has(j.id)).sort((a, b) => a.jobCardDate.localeCompare(b.jobCardDate) || a.jobCardNo.localeCompare(b.jobCardNo, "en-IN", { numeric: true }));
  const tabCounts = { all: picked.length, "Free Service": 0, "Paid Service": 0, "Running Repair": 0 } as InflowReport["tabCounts"];
  for (const j of picked) tabCounts[inflowType(j.jobType)!]++;
  const details: Row[] = picked
    .filter((j) => !filters.tab || inflowType(j.jobType) === filters.tab)
    .map((j, i) => ({
      id: j.id,
      href: `/job-cards/${j.id}`,
      no: i + 1,
      customerName: j.customerName || "—",
      customerMobile: j.customerMobile || "—",
      registrationNo: j.registrationNo || "—",
      jobCardDate: j.jobCardDate,
      jobCardNo: j.jobCardNo,
      type: inflowType(j.jobType)!,
      jobType: j.jobType,
      status: j.status,
      age: jobAge(asInflow(j), reportDate),
      technician: j.technician || "—",
      serviceAdvisor: j.serviceAdvisor || "—",
      branch: names.branch.get(j.branchId) ?? "—",
    }));
  return { ...base, models, rows, total, details, tabCounts };
}

/** Summary rows for the Excel export, with the total row. */
export function inflowSummaryExportRows(report: InflowReport): Row[] {
  const out: Row[] = report.rows.map((r, i) => ({ id: String(i), ...r, sameDayPct: pctText(r.sameDayPct) }));
  if (out.length) out.push({ id: "total", date: null, type: "Total", ...report.total, sameDayPct: pctText(report.total.sameDayPct) });
  return out;
}
