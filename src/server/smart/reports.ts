import "server-only";
import { daysBetween, formatTimestamp, inRange, isValidDate, nowISTLocal, todayIST } from "@/lib/dates";
import { round2 } from "@/lib/format";
import { canAccess, type ModuleKey, type SessionUser } from "@/lib/permissions";
import { creditBillView, tatState } from "@/lib/rules";
import { ageBand, rangeLabel, resolvePeriod } from "@/lib/smart";
import type { Column, Row } from "@/lib/table";
import type { SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { compareBranches, inPeriod, isMoneyRatio, KPIS, kpisFor, kpiViews, OPEN_JOB, showValue, SmartData, type Kpi, type KpiView } from "./kpis";

/** MIS reports: the screen, the Excel and the PDF all use the same rows. */
export interface SmartReport {
  key: string;
  title: string;
  description: string;
  modules: ModuleKey[];
  columns: (user: SessionUser) => Column[];
  rows: (d: SmartData, sp: SP) => Promise<Row[]>;
}

type Names = Awaited<ReturnType<typeof nameMaps>>;
const place = (names: Names, r: { dealerId: string; branchId: string }) => ({ branch: names.branch.get(r.branchId) ?? "—", dealer: names.dealer.get(r.dealerId) ?? "—" });
const PLACE: Column[] = [{ key: "branch", label: "Branch" }, { key: "dealer", label: "Dealer", exportOnly: true }];
const age = (date: string, today: string) => (isValidDate(date) ? Math.max(0, daysBetween(date, today)) : null);
const istDate = (iso: string) => (iso ? todayIST(new Date(iso)) : "");
const kpi = (key: string) => KPIS.find((k) => k.key === key)!;
const average = (days: number[]) => (days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null);

export const SMART_REPORTS: SmartReport[] = [
  {
    key: "summary",
    title: "Business Summary",
    description: "Every figure of the Owner Dashboard with the previous equivalent period. For the daily summary choose Today or Yesterday.",
    modules: ["smartManagement"],
    columns: () => [
      { key: "group", label: "Area" },
      { key: "label", label: "KPI", link: true },
      { key: "now", label: "Value" },
      { key: "before", label: "Previous period" },
      { key: "change", label: "Change" },
      { key: "records", label: "Records", type: "number" },
      { key: "basis", label: "Dates used" },
      { key: "source", label: "Source" },
      { key: "definition", label: "How it is calculated", wrap: true, exportOnly: true },
    ],
    rows: async (d) =>
      (await kpiViews(d, kpisFor(d.user))).map(({ kpi: k, now, before, change }) => ({
        id: k.key, group: k.group, label: k.label, now: showValue(k, now.value), before: before ? showValue(k, before.value) : "", change: change.text, records: now.records,
        basis: k.basis === "now" ? "As of today" : "Selected period", source: k.source, definition: k.definition,
      })),
  },
  {
    key: "branches",
    title: "Branch Performance",
    description: "One line per branch, same dates and formulas for all. A blank cell means no data.",
    modules: ["smartManagement"],
    columns: (user) => [
      { key: "branch", label: "Branch" },
      { key: "dealer", label: "Dealer" },
      ...kpisFor(user).flatMap((k): Column[] =>
        k.unit === "percent"
          ? [{ key: k.key, label: `${k.label} %`, type: "number" }, { key: `${k.key}_n`, label: `${k.label}: ${isMoneyRatio(k) ? "credited" : "within"}`, type: isMoneyRatio(k) ? "money" : "number", total: true }, { key: `${k.key}_d`, label: `${k.label}: ${isMoneyRatio(k) ? "claimed" : "total"}`, type: isMoneyRatio(k) ? "money" : "number", total: true }]
          : [{ key: k.key, label: k.label, type: k.unit === "money" ? "money" : "number", total: true }],
      ),
    ],
    rows: async (d, sp) =>
      (await compareBranches(d, kpisFor(d.user), sp.leave)).lines.map((l) => ({
        id: l.branchId, branch: l.branch, dealer: l.dealer,
        ...Object.fromEntries(l.views.flatMap(({ kpi: k, now }): [string, number | null][] => (k.unit === "percent" ? [[k.key, now.value], [`${k.key}_n`, now.den ? now.num : null], [`${k.key}_d`, now.den || null]] : [[k.key, now.value]]))),
      })),
  },
  {
    key: "technicians",
    title: "Workshop Productivity",
    description: "Job cards by technician. Allocated counts job cards opened in the period, completed counts those finished in it. More jobs does not mean better work: job types differ.",
    modules: ["jobCards"],
    columns: () => [
      { key: "technician", label: "Technician" },
      ...PLACE,
      { key: "allocated", label: "Job cards opened", type: "number", total: true },
      { key: "completed", label: "Completed", type: "number", total: true },
      { key: "openNow", label: "Open today", type: "number", total: true },
      { key: "avgDays", label: "Average days to complete", type: "number" },
    ],
    rows: async (d) => {
      const [jobs, names] = await Promise.all([d.rows("jobCards"), nameMaps()]);
      const by = new Map<string, Row>();
      const days = new Map<string, number[]>();
      for (const j of jobs) {
        if (j.status === "Cancelled") continue;
        const opened = inRange(j.jobCardDate, d.period.from, d.period.to);
        const done = !!j.jobCompletedDate && inRange(j.jobCompletedDate, d.period.from, d.period.to);
        const open = OPEN_JOB(j);
        if (!opened && !done && !open) continue;
        const id = `${j.branchId}|${j.technicianId || j.technician || ""}`;
        const r = by.get(id) ?? { id, technician: j.technician || "Not allocated", ...place(names, j), allocated: 0, completed: 0, openNow: 0 };
        if (opened) r.allocated = Number(r.allocated) + 1;
        if (open) r.openNow = Number(r.openNow) + 1;
        if (done) {
          r.completed = Number(r.completed) + 1;
          if (isValidDate(j.jobCardDate)) days.set(id, [...(days.get(id) ?? []), Math.max(0, daysBetween(j.jobCardDate, j.jobCompletedDate!))]);
        }
        by.set(id, r);
      }
      return [...by.values()].map((r): Row => ({ ...r, avgDays: average(days.get(r.id) ?? []) })).sort((a, b) => Number(b.completed) - Number(a.completed));
    },
  },
  {
    key: "delays",
    title: "TAT Delays by Reason",
    description: "TAT jobs started in the period, by the delay reason entered on the job.",
    modules: ["tat"],
    columns: () => [
      { key: "reason", label: "Delay reason" },
      { key: "jobs", label: "Jobs", type: "number", total: true },
      { key: "late", label: "Crossed the TAT limit", type: "number", total: true },
      { key: "hours", label: "Hours over the limit", type: "number", total: true },
    ],
    rows: async (d) => {
      const now = nowISTLocal();
      const by = new Map<string, { id: string; reason: string; jobs: number; late: number; hours: number }>();
      for (const t of await d.rows("tat")) {
        if (!inRange(t.startDatetime.slice(0, 10), d.period.from, d.period.to)) continue;
        const reason = t.delayReasonOther || t.delayReason || "No reason entered";
        const r = by.get(reason) ?? { id: reason, reason, jobs: 0, late: 0, hours: 0 };
        const s = tatState(t, now);
        r.jobs++;
        if (s.breached) {
          r.late++;
          r.hours = Math.round((r.hours + s.elapsedMs / 3_600_000 - t.tatLimitHours) * 10) / 10;
        }
        by.set(reason, r);
      }
      return [...by.values()].sort((a, b) => b.late - a.late || b.jobs - a.jobs);
    },
  },
  {
    key: "claims",
    title: "Claims Ageing & Recovery",
    description: "Every Warranty, FSC and Other claim with a balance today, oldest first. Age is counted from the claim invoice / claim date; the date filter does not apply.",
    modules: ["warranty", "fsc", "otherClaims"],
    columns: () => [
      { key: "ref", label: "Claim no.", link: true },
      { key: "type", label: "Claim type" },
      ...PLACE,
      { key: "date", label: "Date", type: "date" },
      { key: "days", label: "Age", type: "days" },
      { key: "band", label: "Age group" },
      { key: "status", label: "Status", type: "badge" },
      { key: "claimed", label: "Claimed", type: "money", total: true },
      { key: "credited", label: "Credited", type: "money", total: true },
      { key: "rejected", label: "Rejected", type: "money", total: true },
      { key: "pending", label: "Pending", type: "money", total: true },
      { key: "reason", label: "Hold reason / remarks", wrap: true },
    ],
    rows: async (d) => {
      const names = await nameMaps();
      const out: Row[] = [];
      for (const k of kpisFor(d.user).filter((x) => ["warrantyPending", "fscPending", "otherPending"].includes(x.key))) {
        const { recs } = await d.kpi(k);
        const source = new Map((k.key === "otherPending" ? await d.rows("otherClaims") : await d.rows("claims")).map((c) => [c.id, c]));
        for (const r of recs) {
          const c = source.get(r.id)!;
          const days = age(r.date, d.today);
          out.push({
            id: r.id, href: r.href, ref: r.ref, type: r.party, ...place(names, r), date: r.date, days, band: ageBand(days), status: r.status,
            claimed: c.claimValue, credited: c.creditValue, rejected: c.rejectionValue, pending: r.amount, reason: ("holdReason" in c && c.holdReason) || c.remarks,
          });
        }
      }
      return out.sort((a, b) => Number(b.days ?? 0) - Number(a.days ?? 0));
    },
  },
  {
    key: "credit",
    title: "Credit & Collection",
    description: "Every credit bill with a balance today, oldest first. The DMS has no due date on credit bills, so age is counted from the invoice date; the date filter does not apply.",
    modules: ["creditBills"],
    columns: () => [
      { key: "ref", label: "Invoice no.", link: true },
      { key: "customer", label: "Customer" },
      ...PLACE,
      { key: "date", label: "Invoice date", type: "date" },
      { key: "days", label: "Age", type: "days" },
      { key: "band", label: "Age group" },
      { key: "billed", label: "Billed", type: "money", total: true },
      { key: "received", label: "Received", type: "money", total: true },
      { key: "pending", label: "Outstanding", type: "money", total: true },
      { key: "lastPaid", label: "Last payment", type: "date" },
    ],
    rows: async (d) => {
      const [names, { recs }, bills] = await Promise.all([nameMaps(), d.kpi(kpi("outstanding")), d.rows("creditBills")]);
      const by = new Map(bills.map((b) => [b.id, b]));
      return recs
        .map((r) => {
          const b = by.get(r.id)!;
          const v = creditBillView(b, d.today);
          const days = age(r.date, d.today);
          return { id: r.id, href: r.href, ref: r.ref, customer: r.party, ...place(names, r), date: r.date, days, band: ageBand(days), billed: b.billAmount, received: v.creditAmount, pending: r.amount, lastPaid: v.lastPaymentDate };
        })
        .sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
    },
  },
  {
    key: "services",
    title: "Service Retention & Due",
    description: "Scheduled services whose due window ended in the period: done in time, done late or not done, with the calls made.",
    modules: ["serviceTracker"],
    columns: () => [
      { key: "ref", label: "Vehicle / service", link: true },
      { key: "customer", label: "Customer" },
      ...PLACE,
      { key: "due", label: "Due until", type: "date" },
      { key: "completed", label: "Completed", type: "date" },
      { key: "result", label: "Result" },
      { key: "calls", label: "Calls made", type: "number", total: true },
      { key: "lastCall", label: "Last call", type: "date" },
      { key: "cre", label: "CRE" },
    ],
    rows: async (d) => {
      const k = kpi("retention");
      const [names, { recs }, entries, vehicles, calls] = await Promise.all([nameMaps(), d.kpi(k), d.rows("serviceEntries"), d.rows("serviceVehicles"), d.rows("serviceCalls")]);
      const entry = new Map(entries.map((e) => [e.id, e]));
      const cre = new Map(vehicles.map((v) => [v.id, v.assignedCre]));
      const made = new Map<string, string[]>();
      for (const c of calls) made.set(c.serviceId, [...(made.get(c.serviceId) ?? []), c.callDate]);
      return recs
        .filter((r) => inPeriod(k, r, d.period))
        .map((r) => {
          const e = entry.get(r.id)!;
          const dates = (made.get(r.id) ?? []).sort();
          return { id: r.id, href: r.href, ref: r.ref, customer: r.party, ...place(names, r), due: r.date, completed: e.completedDate, result: !e.completedDate ? "Not done" : r.num ? "Done in time" : "Done late", calls: dates.length, lastCall: dates.at(-1) ?? "", cre: cre.get(e.vehicleId) ?? "" };
        })
        .sort((a, b) => a.due.localeCompare(b.due));
    },
  },
  {
    key: "complaints",
    title: "Customer Complaints",
    description: "Complaints received in the period, plus every older one still open. No limit in days is set, so only the days taken are shown.",
    modules: ["complaints"],
    columns: () => [
      { key: "ref", label: "Complaint no.", link: true },
      { key: "customer", label: "Customer" },
      ...PLACE,
      { key: "type", label: "Type" },
      { key: "assigned", label: "Assigned to" },
      { key: "received", label: "Received", type: "date" },
      { key: "status", label: "Status", type: "badge" },
      { key: "resolved", label: "Resolved", type: "date" },
      { key: "days", label: "Days taken / open", type: "days" },
      { key: "reopened", label: "Times reopened", type: "number" },
      { key: "rating", label: "Rating", type: "number" },
    ],
    rows: async (d) => {
      const [names, list] = await Promise.all([nameMaps(), d.complaints()]);
      return list
        .map((c) => {
          const received = istDate(c.createdAt);
          const open = c.status === "Open" || c.status === "In Process";
          const resolved = open ? "" : istDate(c.resolvedAt);
          return { id: c.id, href: `/complaints/${c.id}`, ref: c.ticketNo, customer: c.customerName, ...place(names, c), type: c.typeName, assigned: c.resolvedByName || c.assignedName, received, status: c.status, resolved, days: open || resolved ? age(received, resolved || d.today) : null, reopened: c.reopenCount, rating: c.rating || null, open };
        })
        .filter((r) => r.open || inRange(r.received, d.period.from, d.period.to))
        .sort((a, b) => Number(b.open) - Number(a.open) || a.received.localeCompare(b.received));
    },
  },
];

export const reportsFor = (user: SessionUser) => SMART_REPORTS.filter((r) => r.modules.some((m) => canAccess(user, m)));
export const smartData = (user: SessionUser, sp: SP) => new SmartData(user, sp, resolvePeriod(sp, todayIST()));

export const reportRows = async (user: SessionUser, key: string, sp: SP): Promise<Row[]> => {
  const report = reportsFor(user).find((r) => r.key === key);
  return report ? report.rows(smartData(user, sp), sp) : [];
};

/** Records behind one KPI for the same dates and scope; null = unknown KPI or not allowed. */
export async function kpiRecords(user: SessionUser, key: string, sp: SP): Promise<{ kpi: Kpi; view: KpiView; columns: Column[]; rows: Row[] } | null> {
  const k = kpisFor(user).find((x) => x.key === key);
  if (!k) return null;
  const d = smartData(user, sp);
  const [names, [view], { recs }] = await Promise.all([nameMaps(), kpiViews(d, [k]), d.kpi(k)]);
  const rows = recs
    .filter((r) => inPeriod(k, r, d.period))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((r) => ({ id: r.id, href: r.href, ref: r.ref, party: r.party, date: r.date, status: r.status, ...place(names, r), amount: round2(r.amount), num: r.num ?? null, den: r.den ?? null }));
  return { kpi: k, view, rows, columns: kpiColumns(user, key) };
}

export function kpiColumns(user: SessionUser, key?: string): Column[] {
  const k = kpisFor(user).find((x) => x.key === key);
  return [
  { key: "ref", label: "Record", link: true },
  { key: "party", label: "Details" },
  ...PLACE,
  { key: "date", label: "Date", type: "date" },
  { key: "status", label: "Status", type: "badge" },
  ...(k?.unit === "money" ? [{ key: "amount", label: "Amount", type: "money", total: true } as Column] : []),
  ...(k?.unit === "percent"
    ? ([
        { key: "num", label: isMoneyRatio(k) ? "Credited" : "Within time (1 = yes)", type: isMoneyRatio(k) ? "money" : "number", total: true },
        { key: "den", label: isMoneyRatio(k) ? "Claimed" : "Counted", type: isMoneyRatio(k) ? "money" : "number", total: true },
      ] as Column[])
    : []),
  ];
}

/** Printed on every Excel and PDF. */
export async function reportInfo(user: SessionUser, sp: SP): Promise<[string, string][]> {
  const p = resolvePeriod(sp, todayIST());
  const names = await nameMaps();
  const dealer = user.role === "SUPER_ADMIN" ? sp.dealer : user.dealerId;
  const branch = user.role === "BRANCH" ? user.branchId : sp.branch;
  return [
    ["Period", `${p.label}: ${rangeLabel(p)}`],
    ["Dealer", dealer ? (names.dealer.get(dealer) ?? "—") : "All dealers"],
    ["Branch", branch ? (names.branch.get(branch) ?? "—") : "All branches"],
    ...(sp.leave ? ([["Branches left out", sp.leave]] as [string, string][]) : []),
    ["Generated by", user.username],
    ["Generated at", `${formatTimestamp(new Date().toISOString())} IST (live DMS data)`],
  ];
}
