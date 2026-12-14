import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { FilterBar, queryString } from "@/components/FilterBar";
import { SectionTabs } from "@/components/SectionTabs";
import { ButtonLink, Card, Notice, PageHeader } from "@/components/ui";
import { GroupTable, Kpis, MonthTable, ReportCharts, SourceStatus } from "@/components/wpr/ReportView";
import { ServiceReportView } from "@/components/wpr/ServiceReportView";
import { todayIST } from "@/lib/dates";
import { formatDate } from "@/lib/dates";
import { fyLabel, fyOptions, monthLabel, monthOf, MONTH_FILTER_OPTIONS } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { buildReport, readWprFilters } from "@/server/wpr/report";
import { buildServiceReport, serviceReportMonth } from "@/server/wpr/serviceReport";

export const metadata: Metadata = { title: "Workshop Performance Report" };

export default async function WorkshopReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("workshopReport");
  const sp = await readSP(searchParams);
  const filters = readWprFilters(sp);
  const serviceMonth = serviceReportMonth(filters.fy, filters.month);
  const [report, scope, names, service] = await Promise.all([buildReport(user, filters), formScope(user), nameMaps(), buildServiceReport(user, { dealer: sp.dealer, branch: sp.branch }, serviceMonth)]);
  const scopeQuery = { dealer: sp.dealer, branch: sp.branch, fy: filters.fy };
  const printMonth = filters.month ?? (report.months.includes(monthOf(todayIST())) ? monthOf(todayIST()) : report.months[0]);
  const periodLabel = filters.month ? monthLabel(filters.month, true) : fyLabel(filters.fy);

  return (
    <>
      <PageHeader
        title="Workshop Performance Report"
        description={`${periodLabel} · ${report.groupBy === "dealer" ? "All dealers" : report.branches.length === 1 ? report.branches[0].name : `${report.branches.length} branches`}. Live figures from job cards, invoice imports, claims and monthly values.`}
        actions={
          <>
            {user.role === "SUPER_ADMIN" && (
              <ButtonLink href="/workshop-report/settings" icon="gear" variant="ghost">
                Rules
              </ButtonLink>
            )}
            <ButtonLink href={`/workshop-report/imports${queryString({ source: "job-card-invoices", tab: "invoices", month: printMonth, dealer: sp.dealer, branch: sp.branch })}`} icon="list" variant="ghost">
              Job card invoices
            </ButtonLink>
            <ButtonLink href={`/workshop-report/imports${queryString({ source: "counter-invoices", tab: "invoices", month: printMonth, dealer: sp.dealer, branch: sp.branch })}`} icon="list" variant="ghost">
              Counter invoices
            </ButtonLink>
            <ButtonLink href={`/print/workshop-report${queryString({ ...scopeQuery, month: printMonth })}`} icon="printer">
              Monthly PDF
            </ButtonLink>
            <ButtonLink href={`/print/workshop-report${queryString(scopeQuery)}`} icon="printer" variant="primary">
              Full FY PDF
            </ButtonLink>
          </>
        }
      />
      <FilterBar
        action="/workshop-report"
        sp={sp}
        scopeMode={scope.mode}
        scope={scope.options}
        selects={[
          { name: "fy", label: "Financial year", options: fyOptions(todayIST()).map((f) => ({ value: f, label: fyLabel(f) })), allLabel: "Current FY" },
          { name: "month", label: "Month", options: MONTH_FILTER_OPTIONS, allLabel: "Full year" },
        ]}
      />
      {report.scope.empty ? (
        <Notice kind="error">The selected dealer or branch was not found in your access.</Notice>
      ) : !report.branches.length ? (
        <Notice kind="info">No active branch in this selection.</Notice>
      ) : (
        <div className="stack">
          <SectionTabs
            tabs={[
                {
                  key: "summary",
                  label: "Summary",
                  content: (
                    <div className="stack">
              <Kpis report={report} />
              <ReportCharts report={report} />
                    </div>
                  ),
                },
                {
                  key: "months",
                  label: filters.month ? "Month statement" : "Month-wise",
                  content: (
                    <div className="stack">
              <Card
                title={filters.month ? `${monthLabel(filters.month, true)} statement` : "April to March"}
                description="Pending = not uploaded or not entered yet (never shown as zero). A dot on a month marks it incomplete; hover it to see what is missing."
                flush
              >
                <MonthTable report={report} />
              </Card>
                    </div>
                  ),
                },
                {
                  key: "service",
                  label: `Service report (${monthLabel(serviceMonth)})`,
                  content: (
                    <div className="stack">
                      <Notice kind="info">
                        Monthly service report in the style of the TVS DMS report S401, for {monthLabel(serviceMonth, true)}
                        {filters.month ? "" : " (choose a month in the filter to see another one)"}. Built from this DMS: vehicles, job cards, Service Tracker, invoice imports, claims and PSF.
                      </Notice>
                      <ServiceReportView r={service} />
                    </div>
                  ),
                },
                report.groups.length > 1 && {
                  key: "groups",
                  label: report.groupBy === "dealer" ? "Dealer-wise" : "Branch-wise",
                  content: (
                    <div className="stack">
                <Card title={report.groupBy === "dealer" ? "Dealer-wise" : "Branch-wise"} description={`${periodLabel}. Choose a ${report.groupBy} in the filter to see its own report.`} flush>
                  <GroupTable report={report} />
                </Card>
                    </div>
                  ),
                },
                {
                  key: "sources",
                  label: "Source status",
                  content: (
                    <div className="stack">
              <Card
                title="Source status"
                description="In = records exist · Nil = confirmed none for the month · 2/3 = branches in. Confirm a nil month or enter the manual values in Monthly Values."
                actions={
                  <ButtonLink href={`/workshop-report/monthly${queryString(scopeQuery)}`} size="sm" icon="calendar">
                    Monthly values
                  </ButtonLink>
                }
                flush
              >
                <SourceStatus report={report} />
              </Card>
                    </div>
                  ),
                },
                report.review.length > 0 && {
                  key: "review",
                  label: "Needs review",
                  count: report.review.length,
                  content: (
                    <div className="stack">
                <Card title={`Needs review (${report.review.length})`} description="Flagged during import or missing amounts. The agreed formula is applied as is; these are shown so they can be checked." flush>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>Reference</th>
                          <th>Date</th>
                          <th>Branch</th>
                          <th>Issue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.review.map((r, i) => (
                          <tr key={`${r.ref}-${i}`}>
                            <td>{r.kind}</td>
                            <td className="mono">{r.href ? <Link href={r.href}>{r.ref}</Link> : r.ref}</td>
                            <td>{formatDate(r.date)}</td>
                            <td>{names.branch.get(r.branchId) ?? "—"}</td>
                            <td>{r.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
                    </div>
                  ),
                },
            ]}
          />
          <p className="fine-print">
            Rules: job card invoices (S301): workshop parts sale = 100% of Parts Amt, profit parts = 28% of Parts Amt, header discount subtracted in full; counter invoices (P101): counter parts sale = Taxable Amt, profit parts = 28% of Taxable Amt less Header Disc and the signed Round Off; labour and incentive count 100%; non-profit parts (FSC + warranty) are in revenue but not in net profit. Vehicle inflow counts job cards with status{" "}
            {report.countedStatuses.join(", ")}
            {report.isDefaultRule ? " (default rule, owner to confirm)" : ""}. Amounts are shown in whole rupees; calculations keep full precision.
          </p>
        </div>
      )}
    </>
  );
}
