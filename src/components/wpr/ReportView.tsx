import Link from "@/components/AppLink";
import type { ReactNode } from "react";
import { INFLOW_CATEGORIES, monthLabel, type MonthFigures, type SourceState } from "@/lib/wpr";
import type { GroupFigures, WprReport } from "@/server/wpr/report";
import { ColumnChart, LineChart, type ChartPoint } from "./Charts";

/**
 * The report body: KPI tiles, charts, the April-March table, the dealer /
 * branch breakdown, source status and review items. The screen and the
 * print/PDF view render this same component from the same calculation, so
 * they always match.
 */

const inr0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

function rupees(v: number | null, exact = false): string {
  if (v === null) return "";
  return `₹ ${(exact ? inr2 : inr0).format(v)}`;
}

type RowKey = keyof MonthFigures | `inflow:${string}`;

interface TableRow {
  key: RowKey;
  label: string;
  money?: boolean;
  strong?: boolean;
  group?: string;
}

const ROWS: TableRow[] = [
  ...INFLOW_CATEGORIES.map((c, i) => ({ key: `inflow:${c}` as RowKey, label: c, group: i === 0 ? "Vehicle inflow" : undefined })),
  { key: "totalJobCards", label: "Total job cards", strong: true },
  { key: "workshopPartsSale", label: "Workshop parts sale", money: true, group: "Parts" },
  { key: "counterPartsSale", label: "Counter parts sale", money: true },
  { key: "totalPartsSale", label: "Total parts sale", money: true, strong: true },
  { key: "fscParts", label: "FSC parts", money: true, group: "Non-profit parts" },
  { key: "warrantyParts", label: "Warranty parts", money: true },
  { key: "nonProfitParts", label: "Total non-profit parts", money: true, strong: true },
  { key: "workshopLabour", label: "Workshop labour", money: true, group: "Labour" },
  { key: "fscLabour", label: "FSC & PDI labour", money: true },
  { key: "warrantyPartsLabour", label: "Warranty parts labour", money: true },
  { key: "otherLabour", label: "Other labour", money: true },
  { key: "totalLabour", label: "Total labour", money: true, strong: true },
  { key: "incentive", label: "Incentive", money: true, group: "Totals" },
  { key: "revenue", label: "Revenue", money: true, strong: true },
  { key: "workshopPartsProfit", label: "Profit parts – job card (28% of Parts Amt)", money: true, group: "Net profit" },
  { key: "workshopHeaderDisc", label: "Less: job card header discount", money: true },
  { key: "counterPartsProfit", label: "Profit parts – counter (28% of Taxable Amt)", money: true },
  { key: "counterAdjust", label: "Less: counter header disc and round off", money: true },
  { key: "netProfit", label: "Net profit", money: true, strong: true },
];

function cellValue(m: MonthFigures | null, key: RowKey): number | null {
  if (!m) return null;
  if (key.startsWith("inflow:")) return m.inflow ? m.inflow[key.slice(7) as (typeof INFLOW_CATEGORIES)[number]] : null;
  const v = m[key as keyof MonthFigures];
  return typeof v === "number" ? v : null;
}

function totalValue(g: GroupFigures, key: RowKey): number | null {
  if (key.startsWith("inflow:")) return g.totals.inflow ? g.totals.inflow[key.slice(7) as (typeof INFLOW_CATEGORIES)[number]] : null;
  const v = g.totals[key as keyof typeof g.totals];
  return typeof v === "number" ? v : null;
}

function Cell({ v, money, started }: { v: number | null; money?: boolean; started: boolean }) {
  if (!started) return <td className="num text-mute">—</td>;
  if (v === null) return <td className="num pending-cell">Pending</td>;
  return <td className={`num ${v < 0 ? "text-red" : ""}`}>{money ? rupees(v) : inr0.format(v)}</td>;
}

export function Kpis({ report }: { report: WprReport }) {
  const t = report.all.totals;
  const period = report.month ? monthLabel(report.month, true) : "FY to date";
  const pending = t.pendingMonths.length;
  const items: { label: string; value: string; sub?: string; hero?: boolean }[] = [
    { label: "Net profit", value: rupees(t.netProfit) || "Pending", sub: "Labour + profit parts (after discounts) + incentive", hero: true },
    { label: "Revenue", value: rupees(t.revenue) || "Pending", sub: "Parts + non-profit parts + labour + incentive" },
    { label: "Total job cards", value: t.totalJobCards === null ? "Pending" : inr0.format(t.totalJobCards), sub: "Vehicle inflow" },
    { label: "Total parts sale", value: rupees(t.totalPartsSale) || "Pending", sub: "Workshop + counter" },
    { label: "Non-profit parts", value: rupees(t.nonProfitParts) || "Pending", sub: "FSC + warranty parts" },
    { label: "Total labour", value: rupees(t.totalLabour) || "Pending", sub: "Workshop, FSC, warranty, other" },
    { label: "Incentive", value: rupees(t.incentive) || "Pending" },
  ];
  return (
    <div className="kpi-band">
      <div className="kpi-meta">
        <span>{period}</span>
        {pending > 0 ? (
          <span className="kpi-warn">
            {pending} month{pending === 1 ? "" : "s"} incomplete: totals include only the data available
          </span>
        ) : t.startedMonths > 0 ? (
          <span className="kpi-ok">All data in for the period</span>
        ) : null}
      </div>
      <div className="kpis">
        {items.map((k) => (
          <div key={k.label} className={`kpi ${k.hero ? "kpi-hero" : ""}`}>
            <span className="kpi-label">{k.label}</span>
            <span className={`kpi-value ${k.value === "Pending" ? "is-pending" : ""}`}>{k.value}</span>
            {k.sub && <span className="kpi-sub">{k.sub}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function points(g: GroupFigures, pick: (m: MonthFigures) => Record<string, number | null> | null): ChartPoint[] {
  return g.months.map((m) => ({ month: m.month, started: m.started, values: m.started ? pick(m) : null }));
}

export function ReportCharts({ report }: { report: WprReport }) {
  const g = report.all;
  return (
    <div className="chart-grid">
      <ChartCard title="Vehicle inflow by category" note="Counted job cards per month">
        <ColumnChart
          title="Vehicle inflow by category"
          series={INFLOW_CATEGORIES.map((c) => ({ key: c, label: c }))}
          points={points(g, (m) => (m.inflow ? { ...m.inflow } : null))}
        />
      </ChartCard>
      <ChartCard title="Workshop vs counter parts sale" note="Parts sale per month">
        <ColumnChart
          title="Workshop vs counter parts sale"
          grouped
          money
          series={[
            { key: "w", label: "Workshop parts" },
            { key: "c", label: "Counter parts" },
          ]}
          points={points(g, (m) => (m.workshopPartsSale === null && m.counterPartsSale === null ? null : { w: m.workshopPartsSale, c: m.counterPartsSale }))}
        />
      </ChartCard>
      <ChartCard title="Labour breakup" note="Workshop, FSC & PDI, warranty parts and other labour">
        <ColumnChart
          title="Labour breakup"
          money
          series={[
            { key: "w", label: "Workshop" },
            { key: "f", label: "FSC & PDI" },
            { key: "wp", label: "Warranty parts" },
            { key: "o", label: "Other" },
          ]}
          points={points(g, (m) => (m.totalLabour === null ? null : { w: m.workshopLabour, f: m.fscLabour, wp: m.warrantyPartsLabour, o: m.otherLabour }))}
        />
      </ChartCard>
      <ChartCard title="Revenue vs net profit" note="Monthly trend">
        <LineChart
          title="Revenue vs net profit"
          series={[
            { key: "r", label: "Revenue" },
            { key: "p", label: "Net profit" },
          ]}
          points={points(g, (m) => (m.revenue === null && m.netProfit === null ? null : { r: m.revenue, p: m.netProfit }))}
        />
      </ChartCard>
    </div>
  );
}

function ChartCard({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="card chart-card">
      <div className="card-header">
        <div>
          <h2>{title}</h2>
          <p>{note}</p>
        </div>
      </div>
      <div className="card-body">{children}</div>
    </section>
  );
}

/** April-March grid (FY view) or the single month with FY-to-date (month view). */
export function MonthTable({ report }: { report: WprReport }) {
  const g = report.all;
  const cols = report.month ? g.months.filter((m) => m.month === report.month) : g.months;
  return (
    <div className="table-wrap">
      <table className="table wpr-table">
        <thead>
          <tr>
            <th scope="col">Head</th>
            {cols.map((m) => (
              <th key={m.month} scope="col" className="num" title={m.pending.length ? `Pending: ${m.pending.join(", ")}` : m.started ? "Complete" : "Not started"}>
                {monthLabel(m.month)}
                {m.started && !m.complete && <span className="dot-pending" aria-label="incomplete" />}
              </th>
            ))}
            {!report.month && (
              <th scope="col" className="num total-col">
                FY total
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => {
            // `group` is set on the first row of each group only
            const head = r.group ?? "";
            return (
              <FragmentRows key={r.key} head={head} colSpan={cols.length + (report.month ? 1 : 2)}>
                <tr className={r.strong ? "row-strong" : ""}>
                  <th scope="row">{r.label}</th>
                  {cols.map((m) => (
                    <Cell key={m.month} v={cellValue(m, r.key)} money={r.money} started={m.started} />
                  ))}
                  {!report.month && <Cell v={totalValue(g, r.key)} money={r.money} started={g.totals.startedMonths > 0} />}
                </tr>
              </FragmentRows>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FragmentRows({ head, colSpan, children }: { head: string; colSpan: number; children: ReactNode }) {
  return (
    <>
      {head && (
        <tr className="row-group">
          <th colSpan={colSpan}>{head}</th>
        </tr>
      )}
      {children}
    </>
  );
}

const STATE_TEXT: Record<SourceState["state"], string> = { data: "In", nil: "Nil", pending: "Pending", partial: "" };
const SOURCE_ROWS: [keyof MonthFigures["sources"], string][] = [
  ["jobCards", "Job cards"],
  ["workshopInvoices", "Job card invoices"],
  ["counterInvoices", "Counter invoices"],
  ["fscClaims", "FSC claims"],
  ["warrantyClaims", "Warranty claims"],
  ["manual", "Monthly values"],
];

/** Which sources are in, confirmed nil, partial or pending, per month. */
export function SourceStatus({ report, monthlyHref }: { report: WprReport; monthlyHref?: string }) {
  const months = report.all.months.filter((m) => m.started && (!report.month || m.month === report.month));
  if (!months.length) return <p className="text-mute">No month of this FY has started yet.</p>;
  return (
    <div className="table-wrap">
      <table className="table wpr-table status-table">
        <thead>
          <tr>
            <th scope="col">Source</th>
            {months.map((m) => (
              <th key={m.month} scope="col" className="num">
                {monthLabel(m.month)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {SOURCE_ROWS.map(([k, label]) => (
            <tr key={k}>
              <th scope="row">{k === "manual" && monthlyHref ? <Link href={monthlyHref}>{label}</Link> : label}</th>
              {months.map((m) => {
                const s = m.sources[k];
                return (
                  <td key={m.month} className="num">
                    <span className={`state state-${s.state}`} title={`${s.done} of ${s.of} branch(es) in`}>
                      {s.state === "partial" ? `${s.done}/${s.of}` : STATE_TEXT[s.state]}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Dealer-wise (all dealers) or branch-wise breakdown for the selected period. */
export function GroupTable({ report }: { report: WprReport }) {
  if (report.groups.length < 2) return null;
  const cols: [keyof GroupFigures["totals"], string, boolean][] = [
    ["totalJobCards", "Job cards", false],
    ["totalPartsSale", "Parts sale", true],
    ["nonProfitParts", "Non-profit parts", true],
    ["totalLabour", "Labour", true],
    ["incentive", "Incentive", true],
    ["revenue", "Revenue", true],
    ["netProfit", "Net profit", true],
  ];
  return (
    <div className="table-wrap">
      <table className="table wpr-table">
        <thead>
          <tr>
            <th scope="col">{report.groupBy === "dealer" ? "Dealer" : "Branch"}</th>
            {cols.map(([k, label]) => (
              <th key={k} scope="col" className="num">
                {label}
              </th>
            ))}
            <th scope="col" className="num">
              Months complete
            </th>
          </tr>
        </thead>
        <tbody>
          {[...report.groups, report.all].map((g) => (
            <tr key={g.key} className={g.key === "all" ? "row-strong" : ""}>
              <th scope="row">{g.key === "all" ? "Total" : g.label}</th>
              {cols.map(([k, , money]) => {
                const v = g.totals[k] as number | null;
                return <Cell key={k} v={v} money={money} started={g.totals.startedMonths > 0} />;
              })}
              <td className="num">
                {g.totals.completeMonths}/{g.totals.startedMonths}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
