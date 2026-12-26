import "server-only";
import { inRange, isValidDate, isValidDateTime, todayIST } from "@/lib/dates";
import { count, moneyShort, round2 } from "@/lib/format";
import { canAccess, otherClaimDepartmentFilter, type ModuleKey, type SessionUser } from "@/lib/permissions";
import { accidentAmounts, claimPending, creditBillView, serviceLabel, TAT_ACTIVE_STATUSES, tatState } from "@/lib/rules";
import { monthsBack, type Period } from "@/lib/smart";
import type { Tone } from "@/lib/table";
import type { Claim, CollectionMap, CounterInvoice, JobCard, ScopedRecord, TatRecord, WorkshopInvoice } from "@/lib/types";
import { fyOf } from "@/lib/wpr";
import { loadScoped, type SP } from "@/server/common";
import { visibleComplaints } from "@/server/modules/complaints";
import { loadDockets } from "@/server/modules/courierDockets";
import { inScope, nameMaps, resolveViewScope } from "@/server/scope";
import { getStore } from "@/server/store";

/*
 * Central KPI catalogue of Smart Management. Every KPI is a list of source records; its value is only
 * ever added up from that list. The dashboard, branch comparison, drill-down and reports all use the
 * same list, so their numbers always agree. Nothing here is stored or changes a record.
 */

/** One source record behind a KPI. */
export interface Rec {
  id: string;
  href?: string;
  dealerId: string;
  branchId: string;
  ref: string;
  party: string;
  date: string;
  status: string;
  amount: number;
  /** percent KPIs: this record's part of the numerator and denominator */
  num?: number;
  den?: number;
}

export type Unit = "count" | "money" | "percent";

interface Source {
  recs: Rec[];
  /** branches with any record in the source; the others show "No data", never 0 */
  seen: Set<string>;
}

export interface Kpi {
  key: string;
  label: string;
  group: KpiGroup;
  /** the user needs one of these modules */
  modules: ModuleKey[];
  unit: Unit;
  /** period = records dated in the period; now = position as of today, whatever the period */
  basis: "period" | "now";
  better: "up" | "down" | null;
  tone: Tone;
  source: string;
  sourceHref: string;
  definition: string;
  /** comes from monthly file imports: no record in the period means "not imported", not zero */
  imported?: boolean;
  load: (d: SmartData) => Promise<Source>;
}

export const KPI_GROUPS = ["Sales", "Workshop", "Claims", "Customers", "Money"] as const;
export type KpiGroup = (typeof KPI_GROUPS)[number];

type Scoped = { [K in keyof CollectionMap]: CollectionMap[K] extends ScopedRecord ? K : never }[keyof CollectionMap];

const INVOICE_FIELDS = {
  workshopInvoices: ["invNo", "invDate", "jcNo", "partsAmt", "labourAmt"],
  counterInvoices: ["docNo", "docDate", "custName", "partsSale"],
} as const;

/** Reads each source once per request, inside the user's scope. */
export class SmartData {
  readonly today = todayIST();
  private memo = new Map<string, Promise<unknown>>();
  constructor(
    readonly user: SessionUser,
    readonly sp: SP,
    readonly period: Period,
  ) {}

  private once<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (!this.memo.has(key)) this.memo.set(key, fn());
    return this.memo.get(key) as Promise<T>;
  }

  rows<C extends Scoped>(collection: C): Promise<CollectionMap[C][]> {
    return this.once(collection, async () => (await loadScoped(this.user, collection, { dealer: this.sp.dealer, branch: this.sp.branch })).rows);
  }
  complaints() {
    return this.once("complaints!", () => visibleComplaints(this.user, { dealer: this.sp.dealer, branch: this.sp.branch }));
  }
  dockets() {
    return this.once("dockets!", () => loadDockets(this.user, { dealer: this.sp.dealer, branch: this.sp.branch }));
  }

  /** Imported invoices carry every file row: read only the needed financial years and fields. */
  invoices<C extends keyof typeof INVOICE_FIELDS>(collection: C): Promise<CollectionMap[C][]> {
    return this.once(collection, async () => {
      const scope = await resolveViewScope(this.user, { dealer: this.sp.dealer, branch: this.sp.branch });
      if (scope.empty) return [];
      const earliest = [this.period.prev.from, `${monthsBack(this.today, 5).slice(0, 7)}-01`].sort()[0];
      const latest = [this.period.to, this.today].sort()[1];
      const years: string[] = [];
      for (let y = Number(fyOf(earliest).slice(0, 4)); y <= Number(fyOf(latest).slice(0, 4)); y++) years.push(fyOf(`${y}-04-01`));
      const lists = await Promise.all(
        years.map((fy) =>
          getStore().list(collection, { fy, ...(scope.dealerId ? { dealerId: scope.dealerId } : {}), ...(scope.branchId ? { branchId: scope.branchId } : {}) } as never, { fields: INVOICE_FIELDS[collection] as never }),
        ),
      );
      return lists.flat().filter((r) => inScope(scope, r));
    });
  }

  kpi(k: Kpi): Promise<Source> {
    return this.once(`kpi:${k.key}`, async () => {
      const { recs, seen } = await k.load(this);
      // old records can lack a date or an amount
      return { seen, recs: recs.map((r) => ({ ...r, date: r.date || "", amount: r.amount || 0 })) };
    });
  }
}

const seenOf = (rows: ScopedRecord[]) => new Set(rows.map((r) => r.branchId));
const at = (r: ScopedRecord & { id: string }) => ({ id: r.id, dealerId: r.dealerId, branchId: r.branchId });
/** Indian date of a stored UTC time */
const istDate = (iso: string) => (iso ? todayIST(new Date(iso)) : "");

const jobRec = (j: JobCard, date: string): Rec => ({ ...at(j), href: `/job-cards/${j.id}`, ref: j.jobCardNo, party: j.customerName, date, status: j.status, amount: 0 });

/** Job cards by one of their dates; cancelled ones are never counted. */
const jobCards = (dateOf: (j: JobCard) => string | undefined) => async (d: SmartData): Promise<Source> => {
  const rows = await d.rows("jobCards");
  return { seen: seenOf(rows), recs: rows.filter((j) => j.status !== "Cancelled" && dateOf(j)).map((j) => jobRec(j, dateOf(j)!)) };
};
export const OPEN_JOB = (j: Pick<JobCard, "status">) => !["Closed", "Invoiced", "Cancelled"].includes(j.status);

const workshopMoney = (field: "labourAmt" | "partsAmt") => async (d: SmartData): Promise<Source> => {
  const rows: WorkshopInvoice[] = await d.invoices("workshopInvoices");
  return { seen: seenOf(rows), recs: rows.map((r) => ({ ...at(r), ref: r.invNo, party: r.jcNo ? `Job card ${r.jcNo}` : "", date: r.invDate, status: "Invoiced", amount: r[field] || 0 })) };
};

export const claimHref = (c: Claim) => `/claims/${c.claimType === "FSC" ? "fsc" : "warranty"}/${c.id}`;
const claims = (type: Claim["claimType"]) => async (d: SmartData) => (await d.rows("claims")).filter((c) => c.claimType === type);
const claimsPending = (type: Claim["claimType"]) => async (d: SmartData): Promise<Source> => {
  const rows = await claims(type)(d);
  return {
    seen: seenOf(rows),
    recs: rows
      .map((c) => ({ ...at(c), href: claimHref(c), ref: c.invoiceNo, party: type, date: c.invoiceDate, status: c.status, amount: claimPending(c.claimValue, c.creditValue, c.rejectionValue) }))
      .filter((r) => r.amount > 0),
  };
};
const claimRecovery = (type: Claim["claimType"]) => async (d: SmartData): Promise<Source> => {
  const rows = await claims(type)(d);
  return { seen: seenOf(rows), recs: rows.filter((c) => c.claimValue > 0).map((c) => ({ ...at(c), href: claimHref(c), ref: c.invoiceNo, party: type, date: c.invoiceDate, status: c.status, amount: c.claimValue, num: c.creditValue, den: c.claimValue })) };
};

const tatRec = (t: TatRecord, date: string): Rec => ({ ...at(t), href: `/tat/${t.id}`, ref: t.jobCardNo || t.registrationNo || t.frameNo, party: t.customerName, date, status: t.status, amount: 0 });

const services = async (d: SmartData) => {
  const [entries, vehicles] = await Promise.all([d.rows("serviceEntries"), d.rows("serviceVehicles")]);
  const by = new Map(vehicles.map((v) => [v.id, v]));
  return {
    seen: seenOf(entries),
    ended: entries.filter((e) => isValidDate(e.dueEndDate) && e.dueEndDate < d.today && by.has(e.vehicleId)),
    rec: (e: (typeof entries)[number]): Rec => {
      const v = by.get(e.vehicleId)!;
      return { ...at(e), href: `/service-tracker/${v.id}`, ref: `${v.registrationNo || v.frameNo} · ${serviceLabel(e.serviceNo)}`, party: v.customerName, date: e.dueEndDate, status: e.completedDate ? "Completed" : "Overdue", amount: 0 };
    },
  };
};

const complaints = (pick: (c: Awaited<ReturnType<SmartData["complaints"]>>[number]) => string) => async (d: SmartData): Promise<Source> => {
  const rows = await d.complaints();
  return {
    seen: seenOf(rows),
    recs: rows.filter((c) => pick(c)).map((c) => ({ ...at(c), href: `/complaints/${c.id}`, ref: c.ticketNo, party: c.customerName, date: pick(c), status: c.status, amount: 0 })),
  };
};

export const KPIS: Kpi[] = [
  {
    key: "vehiclesSold", label: "Vehicles sold", group: "Sales", modules: ["vehicles"], unit: "count", basis: "period", better: "up", tone: "green",
    source: "Vehicle Master", sourceHref: "/vehicles?status=SOLD",
    definition: "Vehicles with status SOLD, by registration (RTO) date. Sales to other dealers are not counted.",
    load: async (d) => {
      const rows = await d.rows("vehicles");
      return { seen: seenOf(rows), recs: rows.filter((v) => v.status === "SOLD").map((v) => ({ ...at(v), href: `/vehicles/${v.id}`, ref: v.registrationNo || v.chassisNo, party: v.customerName, date: v.registrationDate, status: v.status, amount: 0 })) };
    },
  },
  {
    key: "vehicleBilling", label: "Vehicle billed value", group: "Sales", modules: ["vehicleBilling"], unit: "money", basis: "period", better: "up", tone: "green",
    source: "Vehicle Billing", sourceHref: "/vehicle-billing",
    definition: "Tax invoices made in Vehicle Billing, by invoice date, including GST. In-progress and cancelled bills are not counted. This is billed value, not profit.",
    load: async (d) => {
      const rows = await d.rows("vehicleSales");
      return { seen: seenOf(rows), recs: rows.filter((s) => s.status === "Invoiced").map((s) => ({ ...at(s), href: `/vehicle-billing/${s.id}`, ref: s.invoiceNo, party: s.customerName, date: s.invoiceDate, status: s.status, amount: s.invoice?.price ?? 0 })) };
    },
  },
  {
    key: "stock", label: "Vehicles in stock", group: "Sales", modules: ["vehicles"], unit: "count", basis: "now", better: null, tone: "blue",
    source: "Vehicle Master", sourceHref: "/vehicles?status=STOCK",
    definition: "Vehicles with status STOCK today. Stock value is not shown because the DMS has no purchase cost.",
    load: async (d) => {
      const rows = await d.rows("vehicles");
      return { seen: seenOf(rows), recs: rows.filter((v) => v.status === "STOCK").map((v) => ({ ...at(v), href: `/vehicles/${v.id}`, ref: v.chassisNo, party: v.modelDescription, date: v.billingDate, status: v.status, amount: 0 })) };
    },
  },
  {
    key: "jobsOpened", label: "Job cards opened", group: "Workshop", modules: ["jobCards"], unit: "count", basis: "period", better: "up", tone: "blue",
    source: "Job Cards", sourceHref: "/job-cards", definition: "Job cards by job card date. Cancelled job cards are not counted.",
    load: jobCards((j) => j.jobCardDate),
  },
  {
    key: "jobsCompleted", label: "Job cards completed", group: "Workshop", modules: ["jobCards"], unit: "count", basis: "period", better: "up", tone: "teal",
    source: "Job Cards", sourceHref: "/job-cards", definition: "Job cards by job complete date. Uploaded job cards without a complete date are not counted.",
    load: jobCards((j) => j.jobCompletedDate),
  },
  // Hidden (client, 23 Dec 2026): the invoice is no longer entered on the job card.
  // {
  //   key: "jobsInvoiced", label: "Job cards invoiced", group: "Workshop", modules: ["jobCards"], unit: "count", basis: "period", better: "up", tone: "green",
  //   source: "Job Cards", sourceHref: "/job-cards", definition: "Job cards by the invoice date entered on the job card.",
  //   load: jobCards((j) => j.invoiceDate),
  // },
  {
    key: "jobsOpen", label: "Open job cards", group: "Workshop", modules: ["jobCards"], unit: "count", basis: "now", better: "down", tone: "orange",
    source: "Job Cards", sourceHref: "/job-cards", definition: "Job cards that are not Invoiced, Closed or Cancelled today.",
    load: async (d) => {
      const rows = await d.rows("jobCards");
      return { seen: seenOf(rows), recs: rows.filter(OPEN_JOB).map((j) => jobRec(j, j.jobCardDate)) };
    },
  },
  {
    key: "tatPercent", label: "TAT compliance", group: "Workshop", modules: ["tat"], unit: "percent", basis: "period", better: "up", tone: "teal",
    source: "TAT Management", sourceHref: "/tat",
    definition: "Finished TAT jobs that stayed within the TAT limit entered on the job ÷ all finished TAT jobs with a limit and a start time, by finish date. No pause time is deducted.",
    load: async (d) => {
      const rows = await d.rows("tat");
      return {
        seen: seenOf(rows),
        recs: rows
          .filter((t) => !TAT_ACTIVE_STATUSES.includes(t.status) && t.tatLimitHours > 0 && isValidDateTime(t.startDatetime) && isValidDateTime(t.stopDatetime || t.resolvedDatetime || t.deliveryDatetime))
          .map((t) => ({ ...tatRec(t, (t.resolvedDatetime || t.deliveryDatetime || t.stopDatetime || "").slice(0, 10)), num: tatState(t).breached ? 0 : 1, den: 1 })),
      };
    },
  },
  {
    key: "tatDelayed", label: "Jobs delayed now", group: "Workshop", modules: ["tat"], unit: "count", basis: "now", better: "down", tone: "red",
    source: "TAT Management", sourceHref: "/tat", definition: "Active TAT jobs that have already crossed their TAT limit.",
    load: async (d) => {
      const rows = await d.rows("tat");
      return { seen: seenOf(rows), recs: rows.filter((t) => TAT_ACTIVE_STATUSES.includes(t.status) && tatState(t).breached).map((t) => tatRec(t, t.startDatetime.slice(0, 10))) };
    },
  },
  {
    key: "labour", label: "Labour billed", group: "Workshop", modules: ["workshopReport"], unit: "money", basis: "period", better: "up", tone: "green", imported: true,
    source: "Workshop invoices (imported)", sourceHref: "/workshop-report", definition: "Labour amount of the imported job card invoices, by invoice date, as in the invoice file.",
    load: workshopMoney("labourAmt"),
  },
  {
    key: "workshopParts", label: "Workshop parts billed", group: "Workshop", modules: ["workshopReport"], unit: "money", basis: "period", better: "up", tone: "green", imported: true,
    source: "Workshop invoices (imported)", sourceHref: "/workshop-report", definition: "Parts amount of the imported job card invoices, by invoice date, before header discount.",
    load: workshopMoney("partsAmt"),
  },
  {
    key: "counterParts", label: "Counter parts sale", group: "Workshop", modules: ["workshopReport"], unit: "money", basis: "period", better: "up", tone: "green", imported: true,
    source: "Counter invoices (imported)", sourceHref: "/workshop-report", definition: "Parts sale of the imported counter invoices, by document date, before header discount.",
    load: async (d) => {
      const rows: CounterInvoice[] = await d.invoices("counterInvoices");
      return { seen: seenOf(rows), recs: rows.map((r) => ({ ...at(r), ref: r.docNo, party: r.custName, date: r.docDate, status: "Invoiced", amount: r.partsSale || 0 })) };
    },
  },
  {
    key: "warrantyPending", label: "Warranty claims pending", group: "Claims", modules: ["warranty"], unit: "money", basis: "now", better: "down", tone: "orange",
    source: "Warranty Claim", sourceHref: "/claims/warranty", definition: "Claim value less credit and rejection, of warranty claims with a balance today.",
    load: claimsPending("Warranty"),
  },
  {
    key: "fscPending", label: "FSC claims pending", group: "Claims", modules: ["fsc"], unit: "money", basis: "now", better: "down", tone: "orange",
    source: "FSC Claim", sourceHref: "/claims/fsc", definition: "Claim value less credit and rejection, of FSC claims with a balance today.",
    load: claimsPending("FSC"),
  },
  {
    key: "otherPending", label: "Other claims pending", group: "Claims", modules: ["otherClaims"], unit: "money", basis: "now", better: "down", tone: "purple",
    source: "Other Claim", sourceHref: "/other-claims", definition: "Claim value less credit and rejection, of other claims with a balance today.",
    load: async (d) => {
      const dept = otherClaimDepartmentFilter(d.user);
      const rows = (await d.rows("otherClaims")).filter((c) => !dept || c.claimDepartment === dept);
      return {
        seen: seenOf(rows),
        recs: rows
          .map((c) => ({ ...at(c), href: `/other-claims/${c.id}`, ref: c.documentsNo || "—", party: c.claimTypeOther || c.claimType, date: c.claimDate, status: c.claimSent === "Yes" ? "Sent" : "Not sent", amount: claimPending(c.claimValue, c.creditValue, c.rejectionValue) }))
          .filter((r) => r.amount > 0),
      };
    },
  },
  {
    key: "warrantyRecovery", label: "Warranty recovery", group: "Claims", modules: ["warranty"], unit: "percent", basis: "period", better: "up", tone: "green",
    source: "Warranty Claim", sourceHref: "/claims/warranty", definition: "Credit received so far ÷ value claimed, for the warranty claims with an invoice date in the period.",
    load: claimRecovery("Warranty"),
  },
  {
    key: "fscRecovery", label: "FSC recovery", group: "Claims", modules: ["fsc"], unit: "percent", basis: "period", better: "up", tone: "green",
    source: "FSC Claim", sourceHref: "/claims/fsc", definition: "Credit received so far ÷ value claimed, for the FSC claims with an invoice date in the period.",
    load: claimRecovery("FSC"),
  },
  {
    key: "accidentPending", label: "Insurance pending (accident)", group: "Claims", modules: ["accident"], unit: "money", basis: "now", better: "down", tone: "red",
    source: "Accident Claim", sourceHref: "/accident-claims", definition: "Insurance share not yet received, of accident claims today.",
    load: async (d) => {
      const rows = await d.rows("accidentClaims");
      return {
        seen: seenOf(rows),
        recs: rows.map((a) => ({ ...at(a), href: `/accident-claims/${a.id}`, ref: a.claimNo, party: a.customerName, date: a.intimationDate, status: a.status, amount: accidentAmounts(a).insurancePending })).filter((r) => r.amount > 0),
      };
    },
  },
  {
    key: "dockets", label: "Dockets on the way", group: "Claims", modules: ["courierDockets"], unit: "count", basis: "now", better: "down", tone: "blue",
    source: "Courier Docket Tracking", sourceHref: "/courier-dockets", definition: "Claim dockets sent by courier and not marked delivered today.",
    load: async (d) => {
      const rows = await d.dockets();
      return { seen: new Set(rows.map((r) => r.branchId)), recs: rows.filter((r) => r.status === "On The Way").map((r) => ({ id: r.id, dealerId: r.dealerId, branchId: r.branchId, href: `/courier-dockets/${r.id}`, ref: r.lrNo || r.claimNo, party: r.courierName, date: r.lrDate, status: r.status, amount: 0 })) };
    },
  },
  {
    key: "retention", label: "Service retention", group: "Customers", modules: ["serviceTracker"], unit: "percent", basis: "period", better: "up", tone: "teal",
    source: "Service Tracker", sourceHref: "/service-tracker",
    definition: "Scheduled services done by the last day of their due window ÷ all scheduled services whose due window ended in the period. No grace days are added.",
    load: async (d) => {
      const s = await services(d);
      return { seen: s.seen, recs: s.ended.map((e) => ({ ...s.rec(e), num: e.completedDate && e.completedDate <= e.dueEndDate ? 1 : 0, den: 1 })) };
    },
  },
  {
    key: "servicesOverdue", label: "Services overdue", group: "Customers", modules: ["serviceTracker"], unit: "count", basis: "now", better: "down", tone: "red",
    source: "Service Tracker", sourceHref: "/service-tracker", definition: "Scheduled services not done although their due window has ended.",
    load: async (d) => {
      const s = await services(d);
      return { seen: s.seen, recs: s.ended.filter((e) => !e.completedDate).map(s.rec) };
    },
  },
  {
    key: "complaintsNew", label: "Complaints received", group: "Customers", modules: ["complaints"], unit: "count", basis: "period", better: "down", tone: "orange",
    source: "Customer Complaints", sourceHref: "/complaints", definition: "Customer complaints by the date received. Internal vehicle alerts are not counted.",
    load: complaints((c) => istDate(c.createdAt)),
  },
  {
    key: "complaintsResolved", label: "Complaints resolved", group: "Customers", modules: ["complaints"], unit: "count", basis: "period", better: "up", tone: "green",
    source: "Customer Complaints", sourceHref: "/complaints", definition: "Complaints that are Resolved or Closed, by the date resolved.",
    load: complaints((c) => (c.status === "Open" || c.status === "In Process" ? "" : istDate(c.resolvedAt))),
  },
  {
    key: "complaintsReopened", label: "Complaints reopened", group: "Customers", modules: ["complaints"], unit: "count", basis: "period", better: "down", tone: "red",
    source: "Customer Complaints", sourceHref: "/complaints", definition: "Complaints received in the period that the customer reopened at least once.",
    load: complaints((c) => (c.reopenCount > 0 ? istDate(c.createdAt) : "")),
  },
  {
    key: "complaintsOpen", label: "Open complaints", group: "Customers", modules: ["complaints"], unit: "count", basis: "now", better: "down", tone: "red",
    source: "Customer Complaints", sourceHref: "/complaints", definition: "Customer complaints that are Open or In Process today.",
    load: complaints((c) => (c.status === "Open" || c.status === "In Process" ? istDate(c.createdAt) : "")),
  },
  {
    key: "outstanding", label: "Credit outstanding", group: "Money", modules: ["creditBills"], unit: "money", basis: "now", better: "down", tone: "orange",
    source: "Credit Bills", sourceHref: "/credit-bills", definition: "Credit bill amount less payments received, of bills with a balance today.",
    load: async (d) => {
      const rows = await d.rows("creditBills");
      return { seen: seenOf(rows), recs: rows.map((b) => ({ ...at(b), href: `/credit-bills/${b.id}`, ref: b.invoiceNo, party: b.customerName, date: b.invoiceDate, status: creditBillView(b, d.today).status, amount: creditBillView(b, d.today).dueAmount })).filter((r) => r.amount > 0) };
    },
  },
  {
    key: "creditBilled", label: "Credit billed", group: "Money", modules: ["creditBills"], unit: "money", basis: "period", better: null, tone: "blue",
    source: "Credit Bills", sourceHref: "/credit-bills", definition: "Credit bills by invoice date.",
    load: async (d) => {
      const rows = await d.rows("creditBills");
      return { seen: seenOf(rows), recs: rows.map((b) => ({ ...at(b), href: `/credit-bills/${b.id}`, ref: b.invoiceNo, party: b.customerName, date: b.invoiceDate, status: creditBillView(b, d.today).status, amount: b.billAmount })) };
    },
  },
  {
    key: "collected", label: "Credit collected", group: "Money", modules: ["creditBills"], unit: "money", basis: "period", better: "up", tone: "green",
    source: "Credit Bills", sourceHref: "/credit-bills", definition: "Payments received against credit bills, by payment date. The bill may be from an earlier period.",
    load: async (d) => {
      const rows = await d.rows("creditBills");
      return { seen: seenOf(rows), recs: rows.flatMap((b) => b.payments.map((p) => ({ ...at(b), id: `${b.id}~${p.id}`, href: `/credit-bills/${b.id}`, ref: b.invoiceNo, party: b.customerName, date: p.date, status: p.mode, amount: p.amount }))) };
    },
  },
];

export const kpisFor = (user: SessionUser) => KPIS.filter((k) => k.modules.some((m) => canAccess(user, m)));

/** What the DMS cannot measure yet, shown instead of a made-up number. */
export const NOT_AVAILABLE = [
  "Stock value, profit and margin: the DMS has no purchase cost or expense records.",
  "Spare parts stock, stock-outs and reorder: the DMS has no parts stock module.",
  "Complaint SLA %: the number of days allowed for a complaint has not been set.",
];

export interface Result {
  /** null = no data */
  value: number | null;
  num: number;
  den: number;
  records: number;
}

export const inPeriod = (k: Kpi, r: Rec, range: { from: string; to: string }) => k.basis === "now" || (!!r.date && inRange(r.date, range.from, range.to));

/** Value of a KPI for some branches (null = all in scope) and a period. */
export function measure(k: Kpi, s: Source, range: { from: string; to: string }, branches: ReadonlySet<string> | null = null): Result {
  const recs = s.recs.filter((r) => (!branches || branches.has(r.branchId)) && inPeriod(k, r, range));
  const known = branches ? [...branches].some((b) => s.seen.has(b)) : s.seen.size > 0;
  const none = { value: null, num: 0, den: 0, records: recs.length };
  if (!known || (k.imported && !recs.length)) return none;
  if (k.unit === "percent") {
    const num = round2(recs.reduce((t, r) => t + (r.num ?? 0), 0));
    const den = round2(recs.reduce((t, r) => t + (r.den ?? 0), 0));
    return den ? { value: round2((num / den) * 100), num, den, records: recs.length } : none;
  }
  const value = k.unit === "money" ? round2(recs.reduce((t, r) => t + r.amount, 0)) : recs.length;
  return { value, num: 0, den: 0, records: recs.length };
}

export const isMoneyRatio = (k: Kpi) => k.key.endsWith("Recovery");
export const showValue = (k: Kpi, v: number | null) => (v === null ? "No data" : k.unit === "money" ? moneyShort(v) : k.unit === "percent" ? `${count(Math.round(v * 10) / 10)}%` : count(v));
export const showRatio = (k: Kpi, r: Result) => (k.unit !== "percent" || !r.den ? "" : isMoneyRatio(k) ? `${moneyShort(r.num)} of ${moneyShort(r.den)}` : `${count(r.num)} of ${count(r.den)}`);

export interface Change {
  text: string;
  good: boolean | null;
}
/** Change against the previous equivalent period; "" when it cannot be compared. */
export function changeOf(k: Kpi, now: Result, before: Result | null): Change {
  if (!before || now.value === null || before.value === null) return { text: "", good: null };
  const diff = round2(now.value - before.value);
  if (!diff) return { text: "no change", good: null };
  const arrow = diff > 0 ? "▲" : "▼";
  const size = k.unit === "percent" ? `${count(Math.round(Math.abs(diff) * 10) / 10)} points` : before.value ? `${count(Math.round((Math.abs(diff) / before.value) * 100))}%` : `from ${showValue(k, 0)}`;
  return { text: `${arrow} ${size}`, good: k.better ? (diff > 0) === (k.better === "up") : null };
}

export interface KpiView {
  kpi: Kpi;
  now: Result;
  before: Result | null;
  change: Change;
}

export async function kpiViews(d: SmartData, list: Kpi[], branches: ReadonlySet<string> | null = null): Promise<KpiView[]> {
  return Promise.all(
    list.map(async (kpi) => {
      const s = await d.kpi(kpi);
      const now = measure(kpi, s, d.period, branches);
      const before = kpi.basis === "period" ? measure(kpi, s, d.period.prev, branches) : null;
      return { kpi, now, before, change: changeOf(kpi, now, before) };
    }),
  );
}

export interface BranchLine {
  branchId: string;
  dealerId: string;
  branch: string;
  code: string;
  dealer: string;
  views: KpiView[];
}

/** Same period, scope and formulas for every branch. `leave`: comma separated codes of the branches the user left out. */
export async function compareBranches(d: SmartData, list: Kpi[], leave = "") {
  const out = new Set(leave.split(","));
  const scope = await resolveViewScope(d.user, { dealer: d.sp.dealer, branch: d.sp.branch });
  const names = await nameMaps();
  const all = scope.empty ? [] : (await getStore().list("branches", scope.dealerId ? { dealerId: scope.dealerId } : {})).filter((b) => inScope(scope, { dealerId: b.dealerId, branchId: b.id }));
  all.sort((a, b) => (names.dealer.get(a.dealerId) ?? "").localeCompare(names.dealer.get(b.dealerId) ?? "") || a.name.localeCompare(b.name));
  const used = all.filter((b) => !out.has(b.code));
  const lines: BranchLine[] = await Promise.all(
    used.map(async (b) => ({ branchId: b.id, dealerId: b.dealerId, branch: b.name, code: b.code, dealer: names.dealer.get(b.dealerId) ?? "", views: await kpiViews(d, list, new Set([b.id])) })),
  );
  return {
    leftOut: all.filter((b) => out.has(b.code)).map((b) => ({ code: b.code, name: b.name })),
    lines,
    total: await kpiViews(d, list, new Set(used.map((b) => b.id))),
  };
}
