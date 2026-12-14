import type { Metadata } from "next";
import { queryString } from "@/components/FilterBar";
import { GroupTable, Kpis, MonthTable, ReportCharts, SourceStatus } from "@/components/wpr/ReportView";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { ServiceReportView } from "@/components/wpr/ServiceReportView";
import { formatTimestamp } from "@/lib/dates";
import { fyLabel, monthLabel } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { buildReport, readWprFilters } from "@/server/wpr/report";
import { buildServiceReport } from "@/server/wpr/serviceReport";

export const metadata: Metadata = { title: "Workshop Performance Report (PDF)" };

/**
 * Print / PDF view (A4 landscape). Same calculation and components as the
 * screen, so the PDF always matches the filtered report. Page numbers come
 * from the @page rules in the stylesheet.
 */
export default async function WorkshopReportPrint({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("workshopReport");
  const sp = await readSP(searchParams);
  const filters = readWprFilters(sp);
  // the monthly PDF also carries the S401-style service report of that month
  const [report, names, service] = await Promise.all([buildReport(user, filters), nameMaps(), filters.month ? buildServiceReport(user, { dealer: sp.dealer, branch: sp.branch }, filters.month) : Promise.resolve(null)]);
  const dealer = report.scope.dealerId ? names.dealer.get(report.scope.dealerId) : "All dealers";
  const branch = report.scope.branchId ? names.branch.get(report.scope.branchId) : "All branches";
  const period = filters.month ? `${monthLabel(filters.month, true)} (${fyLabel(filters.fy)})` : `${fyLabel(filters.fy)} (April–March)`;
  const pending = report.all.totals.pendingMonths;

  return (
    <div className="print-page">
      <PrintToolbar backHref={`/workshop-report${queryString({ fy: filters.fy, month: filters.month ?? undefined, dealer: sp.dealer, branch: sp.branch })}`} />
      <header className="print-head">
        <div>
          <p className="print-kicker">Automotive Dealer Vantage · Workshop Performance Report</p>
          <h1>{filters.month ? "Monthly report" : "Financial year report"}</h1>
          <p>
            {period} · Dealer: {dealer} · Branch: {branch}
          </p>
        </div>
        <dl>
          <dt>Generated</dt>
          <dd>{formatTimestamp(report.generatedAt)} IST</dd>
          <dt>By</dt>
          <dd>{user.username}</dd>
          <dt>Status</dt>
          <dd>{pending.length ? `Incomplete: ${pending.map((m) => monthLabel(m)).join(", ")}` : "All data in"}</dd>
        </dl>
      </header>
      <Kpis report={report} />
      <section className="print-section">
        <h2>{filters.month ? `${monthLabel(filters.month, true)} statement` : "Month-wise, April to March"}</h2>
        <MonthTable report={report} />
      </section>
      {report.groups.length > 1 && (
        <section className="print-section">
          <h2>{report.groupBy === "dealer" ? "Dealer-wise" : "Branch-wise"}</h2>
          <GroupTable report={report} />
        </section>
      )}
      <section className="print-section print-break">
        <h2>Charts</h2>
        <ReportCharts report={report} />
      </section>
      {service && filters.month && (
        <>
          <section className="print-section print-break">
            <h2>Monthly service report, {monthLabel(filters.month, true)} (S401 style)</h2>
          </section>
          <ServiceReportView r={service} print />
        </>
      )}
      <section className="print-section">
        <h2>Source status</h2>
        <SourceStatus report={report} />
      </section>
      <p className="fine-print">
        Pending = data not uploaded or not entered (not zero). Job card invoices: profit parts = 28% of Parts Amt, header discount subtracted in full; counter invoices: profit parts = 28% of Taxable Amt less Header Disc and signed Round Off; labour and incentive 100%; non-profit parts in revenue only. Vehicle inflow counts statuses:{" "}
        {report.countedStatuses.join(", ")}. Whole rupees shown; full precision used in calculations.
      </p>
    </div>
  );
}
