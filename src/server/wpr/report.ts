import "server-only";
import { todayIST } from "@/lib/dates";
import { round2 } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import type { Branch, WprSourceKey } from "@/lib/types";
import {
  computeMonth,
  fyMonths,
  fyOf,
  INFLOW_CATEGORIES,
  inflowCategory,
  isFy,
  monthOf,
  PARTS_MARGIN,
  resolveMonth,
  totalsOf,
  type InflowCategory,
  type MonthFigures,
  type MonthInputs,
  type SourceState,
  type WprTotals,
} from "@/lib/wpr";
import type { SP } from "@/server/common";
import { inScope, resolveViewScope } from "@/server/scope";
import { getStore } from "@/server/store";
import { wprSettings } from "./settings";

/**
 * Report calculation service (spec section 13: one query layer for the
 * dashboard, the month table and the PDF, so all three always match).
 *
 * The unit of calculation is one branch-month. For every source a
 * branch-month is "data" (records exist), "nil" (the branch confirmed there
 * were none) or "pending" (nothing uploaded / entered). A scope (dealer or
 * all) adds its branches together; a head is Pending only when no branch has
 * it, and Partial while some branches are still pending.
 */

export type ManualKey = "warrantyPartsLabour" | "otherLabour" | "incentive";
export const MANUAL_KEYS: ManualKey[] = ["warrantyPartsLabour", "otherLabour", "incentive"];

type HeadKey = keyof MonthInputs;
const HEAD_SOURCE: Record<HeadKey, WprSourceKey | ManualKey> = {
  inflow: "jobCards",
  workshopPartsSale: "workshopInvoices",
  workshopHeaderDisc: "workshopInvoices",
  workshopProfitGross: "workshopInvoices",
  workshopLabour: "workshopInvoices",
  counterPartsSale: "counterInvoices",
  counterProfitGross: "counterInvoices",
  counterAdjust: "counterInvoices",
  fscParts: "fscClaims",
  fscLabour: "fscClaims",
  warrantyParts: "warrantyClaims",
  warrantyPartsLabour: "warrantyPartsLabour",
  otherLabour: "otherLabour",
  incentive: "incentive",
};

export const HEAD_LABEL: Record<WprSourceKey | ManualKey, string> = {
  jobCards: "Job cards",
  workshopInvoices: "Job card invoices",
  counterInvoices: "Counter invoices",
  fscClaims: "FSC claims",
  warrantyClaims: "Warranty claims",
  warrantyPartsLabour: "Warranty parts labour",
  otherLabour: "Other labour",
  incentive: "Incentive",
};

const SOURCE_KEYS: WprSourceKey[] = ["jobCards", "workshopInvoices", "counterInvoices", "fscClaims", "warrantyClaims"];

interface Unit {
  /** per source: has records */
  has: Record<WprSourceKey, boolean>;
  nil: Record<WprSourceKey, boolean>;
  inflow: Record<InflowCategory, number>;
  sums: Omit<MonthInputs, "inflow">;
  /** FSC claims of the month without parts / labour amounts */
  fscMissing: number;
}

function emptyUnit(): Unit {
  return {
    has: { jobCards: false, workshopInvoices: false, counterInvoices: false, fscClaims: false, warrantyClaims: false },
    nil: { jobCards: false, workshopInvoices: false, counterInvoices: false, fscClaims: false, warrantyClaims: false },
    inflow: Object.fromEntries(INFLOW_CATEGORIES.map((c) => [c, 0])) as Record<InflowCategory, number>,
    sums: {
      workshopPartsSale: 0,
      workshopHeaderDisc: 0,
      workshopProfitGross: 0,
      workshopLabour: 0,
      counterPartsSale: 0,
      counterProfitGross: 0,
      counterAdjust: 0,
      fscParts: 0,
      fscLabour: 0,
      warrantyParts: 0,
      warrantyPartsLabour: null,
      otherLabour: null,
      incentive: null,
    },
    fscMissing: 0,
  };
}

export interface ReviewItem {
  kind: string;
  ref: string;
  date: string;
  branchId: string;
  href?: string;
  message: string;
}

export interface GroupFigures {
  key: string;
  label: string;
  months: MonthFigures[];
  totals: WprTotals;
}

export interface WprReport {
  fy: string;
  month: string | null;
  months: string[];
  scope: { dealerId: string | null; branchId: string | null; empty: boolean };
  branches: Branch[];
  /** whole scope */
  all: GroupFigures;
  /** per branch, or per dealer when the scope is every dealer */
  groups: GroupFigures[];
  groupBy: "branch" | "dealer";
  countedStatuses: string[];
  isDefaultRule: boolean;
  review: ReviewItem[];
  generatedAt: string;
}

export interface WprFilters {
  fy: string;
  month: string | null;
  dealer?: string;
  branch?: string;
}

export function readWprFilters(sp: SP): WprFilters {
  const fy = isFy(sp.fy) ? sp.fy : fyOf(todayIST());
  const month = resolveMonth(fy, sp.month);
  return { fy, month, dealer: sp.dealer, branch: sp.branch };
}

export async function buildReport(user: SessionUser, f: WprFilters): Promise<WprReport> {
  const store = getStore();
  const scope = await resolveViewScope(user, { dealer: f.dealer, branch: f.branch });
  const months = fyMonths(f.fy);
  const settings = await wprSettings();
  const base = {
    fy: f.fy,
    month: f.month,
    months,
    scope,
    countedStatuses: settings.countedStatuses,
    isDefaultRule: settings.isDefault,
    generatedAt: new Date().toISOString(),
  };

  const where: Record<string, string> = {};
  if (scope.dealerId) where.dealerId = scope.dealerId;
  if (scope.branchId) where.branchId = scope.branchId;
  const fyWhere = { ...where, fy: f.fy };

  const [allBranches, jobCards, workshop, counter, claims, manual] = scope.empty
    ? [[], [], [], [], [], []]
    : await Promise.all([
        store.list("branches", scope.dealerId ? { dealerId: scope.dealerId } : {}),
        store.list("jobCards", fyWhere as never, { fields: ["month", "jobType", "status", "jobCardNo"] }),
        store.list("workshopInvoices", fyWhere as never, { fields: ["month", "invNo", "invDate", "partsAmt", "labourAmt", "headerDisc", "partsBase", "flags"] }),
        store.list("counterInvoices", fyWhere as never, { fields: ["month", "docNo", "docDate", "partsSale", "hDisc", "roundOff", "partsBase", "flags"] }),
        store.list("claims", where as never, { fields: ["claimType", "invoiceNo", "invoiceDate", "claimValue", "partsAmount", "labourAmount"] }),
        store.list("wprMonthly", fyWhere as never),
      ]);

  const branches = allBranches.filter((b) => inScope(scope, { dealerId: b.dealerId, branchId: b.id })).sort((a, b) => a.name.localeCompare(b.name));
  const branchIds = new Set(branches.map((b) => b.id));
  const counted = new Set(settings.countedStatuses);
  const units = new Map<string, Unit>();
  const unit = (branchId: string, month: string) => {
    const k = `${branchId}|${month}`;
    let u = units.get(k);
    if (!u) {
      u = emptyUnit();
      units.set(k, u);
    }
    return u;
  };
  const review: ReviewItem[] = [];
  const known = (r: { branchId: string; month?: string }) => branchIds.has(r.branchId) && !!r.month && months.includes(r.month);

  for (const j of jobCards) {
    if (!known(j)) continue;
    const u = unit(j.branchId, j.month);
    u.has.jobCards = true;
    const c = inflowCategory(j.jobType);
    if (c && counted.has(j.status)) u.inflow[c]++;
  }
  for (const w of workshop) {
    if (!known(w)) continue;
    const u = unit(w.branchId, w.month);
    u.has.workshopInvoices = true;
    u.sums.workshopPartsSale! += w.partsAmt;
    u.sums.workshopHeaderDisc! += w.headerDisc;
    u.sums.workshopProfitGross! += round2(w.partsAmt * PARTS_MARGIN);
    u.sums.workshopLabour! += w.labourAmt;
  }
  for (const c of counter) {
    if (!known(c)) continue;
    const u = unit(c.branchId, c.month);
    u.has.counterInvoices = true;
    u.sums.counterPartsSale! += c.partsSale;
    const gross = round2(c.partsSale * PARTS_MARGIN);
    u.sums.counterProfitGross! += gross;
    u.sums.counterAdjust! += c.hDisc + (c.roundOff ?? 0);
    if (gross - c.hDisc - (c.roundOff ?? 0) < 0) review.push({ kind: "Counter invoice", ref: c.docNo, date: c.docDate, branchId: c.branchId, message: "Header Disc is more than 28% of the parts sale (negative profit parts)." });
  }
  for (const c of claims) {
    const month = monthOf(c.invoiceDate);
    if (!known({ branchId: c.branchId, month })) continue;
    const u = unit(c.branchId, month);
    if (c.claimType === "FSC") {
      u.has.fscClaims = true;
      u.sums.fscParts! += c.partsAmount ?? 0;
      u.sums.fscLabour! += c.labourAmount ?? 0;
      if (c.partsAmount == null || c.labourAmount == null) {
        u.fscMissing++;
        review.push({ kind: "FSC claim", ref: c.invoiceNo, date: c.invoiceDate, branchId: c.branchId, href: `/claims/fsc/${c.id}`, message: "Parts Amount / Labour Amount not entered." });
      }
    } else {
      u.has.warrantyClaims = true;
      u.sums.warrantyParts! += c.claimValue;
    }
  }
  for (const m of manual) {
    if (!known(m)) continue;
    const u = unit(m.branchId, m.month);
    for (const k of MANUAL_KEYS) u.sums[k] = m[k];
    for (const s of SOURCE_KEYS) u.nil[s] = !!m.nil?.[s];
  }

  const today = todayIST();
  const current = monthOf(today);

  /** A branch is expected to report a month from the month it was set up (or once it has data for it). */
  const expected = (b: Branch, month: string) => month >= monthOf(b.createdAt) || units.has(`${b.id}|${month}`);

  function figuresFor(group: Branch[]): MonthFigures[] {
    return months.map((month) => {
      const started = month <= current;
      const members = group.filter((b) => expected(b, month));
      const of = members.length;
      const sources = {} as MonthFigures["sources"];
      const stateOf = (done: number, data: number): SourceState => ({
        state: !of || done === 0 ? "pending" : done < of ? "partial" : data > 0 ? "data" : "nil",
        done,
        of,
      });
      for (const s of SOURCE_KEYS) {
        let done = 0;
        let data = 0;
        for (const b of members) {
          const u = units.get(`${b.id}|${month}`);
          if (u?.has[s]) {
            done++;
            data++;
          } else if (u?.nil[s]) done++;
        }
        sources[s] = stateOf(done, data);
      }
      let manualDone = 0;
      for (const b of members) {
        const u = units.get(`${b.id}|${month}`);
        if (u && MANUAL_KEYS.every((k) => u.sums[k] !== null)) manualDone++;
      }
      sources.manual = stateOf(manualDone, manualDone);

      const sum = (k: Exclude<HeadKey, "inflow">): number | null => {
        const src = HEAD_SOURCE[k];
        let any = false;
        let total = 0;
        for (const b of members) {
          const u = units.get(`${b.id}|${month}`);
          if (!u) continue;
          if (MANUAL_KEYS.includes(src as ManualKey)) {
            const v = u.sums[k];
            if (v !== null) {
              any = true;
              total += v;
            }
          } else if (u.has[src as WprSourceKey] || u.nil[src as WprSourceKey]) {
            any = true;
            total += u.sums[k] ?? 0;
          }
        }
        return any ? total : null;
      };
      let inflow: Record<InflowCategory, number> | null = null;
      if (sources.jobCards.done > 0) {
        inflow = Object.fromEntries(INFLOW_CATEGORIES.map((c) => [c, 0])) as Record<InflowCategory, number>;
        for (const b of members) {
          const u = units.get(`${b.id}|${month}`);
          if (u) for (const c of INFLOW_CATEGORIES) inflow[c] += u.inflow[c];
        }
      }
      const inputs: MonthInputs = {
        inflow,
        workshopPartsSale: sum("workshopPartsSale"),
        workshopHeaderDisc: sum("workshopHeaderDisc"),
        workshopProfitGross: sum("workshopProfitGross"),
        workshopLabour: sum("workshopLabour"),
        counterPartsSale: sum("counterPartsSale"),
        counterProfitGross: sum("counterProfitGross"),
        counterAdjust: sum("counterAdjust"),
        fscParts: sum("fscParts"),
        fscLabour: sum("fscLabour"),
        warrantyParts: sum("warrantyParts"),
        warrantyPartsLabour: sum("warrantyPartsLabour"),
        otherLabour: sum("otherLabour"),
        incentive: sum("incentive"),
      };
      const fig = computeMonth(month, inputs, sources, started);
      // Completeness from the source states: a Partial head (some branches pending) is not complete.
      const pending: string[] = [];
      if (started) {
        for (const s of SOURCE_KEYS) {
          const st = sources[s];
          if (st.state === "pending") pending.push(HEAD_LABEL[s]);
          else if (st.state === "partial") pending.push(`${HEAD_LABEL[s]} (${st.done}/${st.of} branches)`);
        }
        for (const k of MANUAL_KEYS) {
          const entered = members.filter((b) => units.get(`${b.id}|${month}`)?.sums[k] != null).length;
          if (entered < of) pending.push(of > 1 && entered ? `${HEAD_LABEL[k]} (${entered}/${of} branches)` : HEAD_LABEL[k]);
        }
        const missing = members.reduce((n, b) => n + (units.get(`${b.id}|${month}`)?.fscMissing ?? 0), 0);
        if (missing) pending.push(`FSC amounts on ${missing} claim(s)`);
        if (!of) pending.push("No active branch");
      }
      return { ...fig, pending, complete: started && pending.length === 0 };
    });
  }

  const group = (key: string, label: string, list: Branch[]): GroupFigures => {
    const ms = figuresFor(list);
    const shown = f.month ? ms.filter((m) => m.month === f.month) : ms;
    return { key, label, months: ms, totals: totalsOf(shown) };
  };

  const all = group("all", "All", branches);
  const groupBy: "branch" | "dealer" = !scope.dealerId && user.role === "SUPER_ADMIN" ? "dealer" : "branch";
  let groups: GroupFigures[] = [];
  if (groupBy === "branch") groups = branches.map((b) => group(b.id, b.name, [b]));
  else {
    const dealers = await store.list("dealers");
    groups = dealers
      .filter((d) => branches.some((b) => b.dealerId === d.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => group(d.id, d.name, branches.filter((b) => b.dealerId === d.id)));
  }

  const inPeriod = (date: string) => (f.month ? monthOf(date) === f.month : true);
  return {
    ...base,
    branches,
    all,
    groups,
    groupBy,
    review: review.filter((r) => inPeriod(r.date)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 200),
  };
}
