import type { Metadata } from "next";
import { queryString } from "@/components/FilterBar";
import { InflowSummary } from "@/components/InflowSummary";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { formatDate, formatTimestamp } from "@/lib/dates";
import { METRIC_LABELS } from "@/lib/serviceInflow";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { buildInflowReport } from "@/server/modules/serviceInflow";
import { nameMaps, resolveViewScope } from "@/server/scope";

export const metadata: Metadata = { title: "Service Inflow vs Delivered (PDF)" };

/** Print / PDF view of the report with the same filters (and picked figure / tab) as the screen. */
export default async function ServiceInflowPrint({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("serviceInflow");
  const sp = await readSP(searchParams);
  const [report, names] = await Promise.all([buildInflowReport(user, sp), nameMaps()]);
  const f = report.filters;
  const scope = await resolveViewScope(user, f);
  const dealerId = scope.dealerId ?? "";
  const branchId = scope.branchId ?? "";
  const back = `/service-inflow${queryString({ dealer: f.dealer, branch: f.branch, model: f.model, from: f.from, to: f.to, m: f.metric, d: f.date, t: f.type, tab: f.tab })}`;
  return (
    <div className="print-page">
      <PrintToolbar backHref={back} />
      <header className="print-head">
        <div>
          <p className="print-kicker">Automotive Dealer Vantage · Workshop report</p>
          <h1>Service Inflow vs Delivered Details</h1>
          <p>
            {formatDate(f.from)}
            {f.to !== f.from ? ` to ${formatDate(f.to)}` : ""} · Dealer: {names.dealer.get(dealerId) ?? "—"} · Branch: {branchId ? (names.branch.get(branchId) ?? "—") : "All branches"} · Model: {f.model ?? "All models"}
          </p>
        </div>
        <dl>
          <dt>Generated</dt>
          <dd>{formatTimestamp(report.generatedAt)} IST</dd>
          <dt>By</dt>
          <dd>{user.username}</dd>
        </dl>
      </header>
      {report.problem ? (
        <p>{report.problem}</p>
      ) : (
        <>
          <section className="print-section">
            <h2>Summary</h2>
            <InflowSummary rows={report.rows} total={report.total} />
          </section>
          <section className="print-section print-break">
            <h2>
              Details – Vehicle list{f.tab ? ` (${f.tab})` : ""}
              {f.metric ? ` · ${METRIC_LABELS[f.metric]} · ${f.date ? formatDate(f.date) : "whole range"}${f.type ? ` · ${f.type}` : ""}` : ""}
            </h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th className="num">No.</th>
                    <th>Customer name</th>
                    <th>Mobile no.</th>
                    <th>Reg no.</th>
                    <th>Job date</th>
                    <th>Job no.</th>
                    <th>Job type</th>
                    <th>Job status</th>
                    <th className="num">Job age (days)</th>
                    <th>Technician name</th>
                    <th>Service advisor name</th>
                  </tr>
                </thead>
                <tbody>
                  {report.details.map((r) => (
                    <tr key={r.id}>
                      <td className="num">{r.no}</td>
                      <td>{r.customerName}</td>
                      <td>{r.customerMobile}</td>
                      <td>{r.registrationNo}</td>
                      <td>{formatDate(String(r.jobCardDate))}</td>
                      <td className="mono">{r.jobCardNo}</td>
                      <td>{r.type}</td>
                      <td>{r.status}</td>
                      <td className="num">{r.age ?? "—"}</td>
                      <td>{r.technician}</td>
                      <td>{r.serviceAdvisor}</td>
                    </tr>
                  ))}
                  {report.details.length === 0 && (
                    <tr>
                      <td colSpan={11}>No vehicles for these filters.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          <p className="fine-print">
            Delivered = status Closed on its closed date; UnAllocated, Allocated, Suspended, Job Complete and Invoiced are pending. Pending at end of day = opening + new − delivered. Same day delivery % = same day in
            &amp; out ÷ new reported × 100. Cancelled job cards are not counted. Only Free Service, Paid Service and Running Repair job cards.
          </p>
        </>
      )}
    </div>
  );
}
