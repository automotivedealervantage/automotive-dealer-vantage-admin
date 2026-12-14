import "server-only";
import { addDays, daysBetween, todayIST } from "@/lib/dates";
import { round2 } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import { npsSummary } from "@/lib/psf";
import { serviceLabel } from "@/lib/rules";
import type { JobCard } from "@/lib/types";
import { fyMonths, JOB_TYPES, monthOf } from "@/lib/wpr";
import { loadScoped } from "@/server/common";

/**
 * Monthly service report in the style of the TVS DMS report S401, built only
 * from data that exists in this DMS (vehicles, job cards, service tracker,
 * invoice imports, claims, PSF). Sections without a data source here (oil,
 * service mode, complaints, parts orders) are left out on purpose.
 */

export type JobGroup = "Free" | "Paid" | "Accident" | "Others";
export const JOB_GROUPS: JobGroup[] = ["Free", "Paid", "Accident", "Others"];

export function jobGroup(jobType: string): JobGroup {
  if (/Free Service$/.test(jobType)) return "Free";
  if (/Paid Service$/.test(jobType)) return "Paid";
  if (jobType === "Accident") return "Accident";
  return "Others";
}

/** "2026-12" -> the n months ending with it, oldest first. */
export function monthsEnding(month: string, n: number): string[] {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1;
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Open = still in the workshop (not completed, invoiced, closed or cancelled). */
const OPEN_JOB = new Set(["Unallocated", "Allocated", "Open", "In Progress", "Suspended"]);

export interface ServiceReport {
  month: string;
  asOf: string;
  sales: { months: string[]; retail: number[]; otherDealer: number[] };
  inflow6: { months: string[]; rows: { group: "Free" | "Paid" | "Others"; counts: number[] }[]; totals: number[] };
  inflowByType: { jobType: string; group: JobGroup; count: number }[];
  freeService: { service: string; due: number; doneOfDue: number; donePct: number | null; doneInMonth: number }[];
  freeServiceTotal: { due: number; doneOfDue: number; donePct: number | null; doneInMonth: number };
  labourParts: { group: JobGroup | "Not matched"; labour: number; parts: number; invoices: number }[];
  parts: { counter: number; workshop: number; total: number; counterInvoices: number; workshopInvoices: number };
  claims: { type: "Warranty" | "FSC"; number: string; date: string; value: number; status: string }[];
  psf: {
    due: number;
    contacted: number;
    contactPct: number | null;
    satisfied: number;
    satisfiedPct: number | null;
    passives: number;
    dissatisfied: number;
    dissatisfiedAttended: number;
    dissatisfiedPending: number;
    avgRating: number | null;
    nps: number | null;
  };
  technicians: { name: string; done: number }[];
  pendingOver3Days: number;
}

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);

export async function buildServiceReport(user: SessionUser, scope: { dealer?: string; branch?: string }, month: string): Promise<ServiceReport> {
  const sp = { dealer: scope.dealer, branch: scope.branch };
  const today = todayIST();
  const end = monthEnd(month);
  const asOf = end < today ? end : today;
  const inMonth = (d: string | undefined | null) => !!d && d.slice(0, 7) === month;

  const [vehicles, jobCards, entries, workshop, counter, claims, psf] = await Promise.all([
    loadScoped(user, "vehicles", sp),
    loadScoped(user, "jobCards", sp),
    loadScoped(user, "serviceEntries", sp),
    loadScoped(user, "workshopInvoices", sp, { month }),
    loadScoped(user, "counterInvoices", sp, { month }),
    loadScoped(user, "claims", sp),
    loadScoped(user, "psf", sp),
  ]);

  // 1. Vehicle sales, 13 months (retail = sold by this dealer, by registration date)
  const salesMonths = monthsEnding(month, 13);
  const sales = {
    months: salesMonths,
    retail: salesMonths.map((m) => vehicles.rows.filter((v) => v.status === "SOLD" && v.registrationDate?.startsWith(m)).length),
    otherDealer: salesMonths.map((m) => vehicles.rows.filter((v) => v.status === "OTHER DEALER SOLD" && (v.dealerSaleDate || v.registrationDate)?.startsWith(m)).length),
  };

  // 2. Service inflow, 6 months (job cards by job card date, not cancelled)
  const live = jobCards.rows.filter((j) => j.status !== "Cancelled");
  const inflowMonths = monthsEnding(month, 6);
  const inflowGroups: ("Free" | "Paid" | "Others")[] = ["Free", "Paid", "Others"];
  const inflow6Rows = inflowGroups.map((g) => ({
    group: g,
    counts: inflowMonths.map((m) => live.filter((j) => monthOf(j.jobCardDate) === m && (g === "Others" ? !["Free", "Paid"].includes(jobGroup(j.jobType)) : jobGroup(j.jobType) === g)).length),
  }));
  const inflow6 = { months: inflowMonths, rows: inflow6Rows, totals: inflowMonths.map((_, i) => inflow6Rows.reduce((s, r) => s + r.counts[i], 0)) };

  // 3. Inflow of the month by job type
  const monthJobs = live.filter((j) => inMonth(j.jobCardDate));
  const types = [...new Set([...JOB_TYPES, ...monthJobs.map((j) => j.jobType)])];
  const inflowByType = types.map((t) => ({ jobType: t, group: jobGroup(t), count: monthJobs.filter((j) => j.jobType === t).length })).filter((r) => r.count > 0);

  // 4. Free / paid service due & done (Service Tracker): due = service window starts in the month
  const byNo = new Map<number, { due: number; doneOfDue: number; doneInMonth: number }>();
  for (const e of entries.rows) {
    const row = byNo.get(e.serviceNo) ?? { due: 0, doneOfDue: 0, doneInMonth: 0 };
    if (inMonth(e.dueStartDate)) {
      row.due++;
      if (e.completedDate) row.doneOfDue++;
    }
    if (inMonth(e.completedDate)) row.doneInMonth++;
    byNo.set(e.serviceNo, row);
  }
  const freeService = [...byNo.entries()]
    .filter(([, r]) => r.due || r.doneInMonth)
    .sort(([a], [b]) => a - b)
    .map(([no, r]) => ({ service: serviceLabel(no), due: r.due, doneOfDue: r.doneOfDue, donePct: pct(r.doneOfDue, r.due), doneInMonth: r.doneInMonth }));
  const fsDue = freeService.reduce((s, r) => s + r.due, 0);
  const fsDone = freeService.reduce((s, r) => s + r.doneOfDue, 0);
  const freeServiceTotal = { due: fsDue, doneOfDue: fsDone, donePct: pct(fsDone, fsDue), doneInMonth: freeService.reduce((s, r) => s + r.doneInMonth, 0) };

  // 5. Labour / parts of the month's job card invoices, by the job type of the linked job card
  const cardByNo = new Map<string, JobCard>();
  for (const j of jobCards.rows) cardByNo.set(`${j.branchId}|${j.jobCardNo.trim().toUpperCase()}`, j);
  const lp = new Map<string, { labour: number; parts: number; invoices: number }>();
  for (const w of workshop.rows) {
    const card = cardByNo.get(`${w.branchId}|${(w.jcNo ?? "").trim().toUpperCase()}`);
    const key = card ? jobGroup(card.jobType) : "Not matched";
    const r = lp.get(key) ?? { labour: 0, parts: 0, invoices: 0 };
    r.labour += w.labourAmt;
    r.parts += w.partsAmt;
    r.invoices++;
    lp.set(key, r);
  }
  const labourParts = ([...JOB_GROUPS, "Not matched"] as const)
    .map((g) => ({ group: g, labour: round2(lp.get(g)?.labour ?? 0), parts: round2(lp.get(g)?.parts ?? 0), invoices: lp.get(g)?.invoices ?? 0 }))
    .filter((r) => r.group !== "Not matched" || r.invoices > 0);

  // 6. Parts business of the month
  const counterSale = round2(counter.rows.reduce((s, c) => s + c.partsSale, 0));
  const workshopParts = round2(workshop.rows.reduce((s, w) => s + w.partsAmt, 0));
  const parts = { counter: counterSale, workshop: workshopParts, total: round2(counterSale + workshopParts), counterInvoices: counter.rows.length, workshopInvoices: workshop.rows.length };

  // 7. Warranty / FSC claims of the month
  const claimList = claims.rows
    .filter((c) => inMonth(c.invoiceDate))
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate))
    .map((c) => ({ type: c.claimType as "Warranty" | "FSC", number: c.invoiceNo, date: c.invoiceDate, value: c.claimValue, status: c.status }));

  // 8. PSF of the job cards closed in the month
  const monthPsf = psf.rows.filter((p) => p.active && p.closedMonth === month);
  const s = npsSummary(monthPsf);
  const rated = monthPsf.filter((p) => p.rating !== null);
  const detractors = monthPsf.filter((p) => p.npsCategory === "Detractors");
  const psfOut = {
    due: monthPsf.length,
    contacted: s.calls,
    contactPct: pct(s.calls, monthPsf.length),
    satisfied: s.promoters,
    satisfiedPct: pct(s.promoters, s.calls),
    passives: s.passives,
    dissatisfied: s.detractors,
    dissatisfiedAttended: detractors.filter((p) => p.status === "Closed").length,
    dissatisfiedPending: detractors.filter((p) => p.status !== "Closed").length,
    avgRating: rated.length ? Math.round((rated.reduce((t, p) => t + (p.rating ?? 0), 0) / rated.length) * 10) / 10 : null,
    nps: s.nps,
  };

  // 9. Technicians: vehicles whose work was completed in the month; vehicles in the workshop for more than 3 days
  const tech = new Map<string, number>();
  for (const j of live) {
    if (!inMonth(j.jobCompletedDate)) continue;
    const name = (j.technician ?? "").trim() || "Not assigned";
    tech.set(name, (tech.get(name) ?? 0) + 1);
  }
  const technicians = [...tech.entries()].map(([name, done]) => ({ name, done })).sort((a, b) => b.done - a.done || a.name.localeCompare(b.name));
  const cutoff = addDays(asOf, -3);
  const pendingOver3Days = live.filter((j) => OPEN_JOB.has(j.status) && j.jobCardDate <= cutoff && daysBetween(j.jobCardDate, asOf) > 3).length;

  return {
    month,
    asOf,
    sales,
    inflow6,
    inflowByType,
    freeService,
    freeServiceTotal,
    labourParts,
    parts,
    claims: claimList,
    psf: psfOut,
    technicians,
    pendingOver3Days,
  };
}

/** The month of the service report: the chosen month, else this month (current FY) or the FY's last month. */
export function serviceReportMonth(fy: string, month: string | null): string {
  if (month) return month;
  const now = monthOf(todayIST());
  const months = fyMonths(fy);
  return months.includes(now) ? now : months[months.length - 1];
}
