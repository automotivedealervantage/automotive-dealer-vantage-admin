import type { Metadata } from "next";
import { queryString } from "@/components/FilterBar";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { formatDate, formatTimestamp } from "@/lib/dates";
import { npsLabel } from "@/lib/psf";
import { monthLabel } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { listPsf } from "@/server/modules/psf";
import { nameMaps } from "@/server/scope";

export const metadata: Metadata = { title: "PSF / NPS (PDF)" };

/** Print / PDF of the PSF list with the same view and filters as the screen. */
export default async function PsfPrint({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("psf");
  const sp = await readSP(searchParams);
  const [list, names] = await Promise.all([listPsf(user, sp), nameMaps()]);
  const dealerId = sp.dealer ?? user.dealerId ?? "";
  const branchId = user.role === "BRANCH" ? (user.branchId ?? "") : (sp.branch ?? "");
  const s = list.summary;
  const period = list.month ? monthLabel(list.month, true) : sp.from || sp.to ? `${formatDate(sp.from) || "…"} to ${formatDate(sp.to) || "…"}` : "All months";
  return (
    <div className="print-page">
      <PrintToolbar backHref={`/psf${queryString(sp)}`} />
      <header className="print-head">
        <div>
          <p className="print-kicker">Automotive Dealer Vantage · Post Service Follow-up</p>
          <h1>PSF / NPS: {list.view === "current" ? "Current Month" : list.view === "previous" ? "Previous Month" : "History"}</h1>
          <p>
            {period} (by job card Closed date) · Dealer: {dealerId ? (names.dealer.get(dealerId) ?? "—") : "All dealers"} · Branch: {branchId ? (names.branch.get(branchId) ?? "—") : "All branches"}
          </p>
        </div>
        <dl>
          <dt>Generated</dt>
          <dd>{formatTimestamp(new Date().toISOString())} IST</dd>
          <dt>By</dt>
          <dd>{user.username}</dd>
        </dl>
      </header>
      <section className="print-section">
        <table className="table">
          <thead>
            <tr>
              <th className="num">Total PSF</th>
              <th className="num">Open</th>
              <th className="num">Closed</th>
              <th className="num">Promoters</th>
              <th className="num">Passives</th>
              <th className="num">Detractors</th>
              <th className="num">Total Calls</th>
              <th className="num">NPS</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="num">{s.total}</td>
              <td className="num">{s.open}</td>
              <td className="num">{s.closed}</td>
              <td className="num">{s.promoters}</td>
              <td className="num">{s.passives}</td>
              <td className="num">{s.detractors}</td>
              <td className="num">{s.calls}</td>
              <td className="num">
                <b>{npsLabel(s.nps)}</b>
              </td>
            </tr>
          </tbody>
        </table>
        <p className="muted" style={{ fontSize: 12 }}>
          NPS = ((Promoters − Detractors) / Total Calls) × 100. Total Calls = rated PSF only; N/A when no PSF is rated.
        </p>
      </section>
      <section className="print-section">
        <table className="table">
          <thead>
            <tr>
              <th>PSF No.</th>
              <th>Job Card No.</th>
              <th>Closed</th>
              <th>Customer</th>
              <th>Mobile</th>
              <th>Reg. No.</th>
              <th>Model</th>
              <th>Job Type</th>
              <th>Technician</th>
              <th>Service Adviser</th>
              <th className="num">Rating</th>
              <th>NPS Category</th>
              <th>Customer Complaint</th>
              <th>Dealer Voice</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {list.records.map((p) => (
              <tr key={p.id}>
                <td>{p.psfNo}</td>
                <td>{p.jobCardNo}</td>
                <td>{formatDate(p.closedDate)}</td>
                <td>{p.customerName}</td>
                <td>{p.customerMobile}</td>
                <td>{p.registrationNo}</td>
                <td>{p.model}</td>
                <td>{p.jobType}</td>
                <td>{p.technician}</td>
                <td>{p.serviceAdvisor}</td>
                <td className="num">{p.rating ?? ""}</td>
                <td>{p.npsCategory || "Not rated"}</td>
                <td style={{ whiteSpace: "pre-wrap" }}>{p.complaint}</td>
                <td style={{ whiteSpace: "pre-wrap" }}>{p.dealerVoice}</td>
                <td>{p.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
