import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { smartHref } from "@/components/SmartBar";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { formatDate } from "@/lib/dates";
import { count, money } from "@/lib/format";
import type { CellValue, Column } from "@/lib/table";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { reportInfo, reportsFor, smartData } from "@/server/smart/reports";

export const metadata: Metadata = { title: "MIS report (PDF)" };

const numeric = (c: Column) => c.type === "money" || c.type === "number" || c.type === "days";
const show = (c: Column, v: CellValue | undefined) => (v === null || v === undefined || v === "" ? "—" : c.type === "money" ? money(Number(v)) : c.type === "date" ? formatDate(String(v)) : numeric(c) ? count(Number(v)) : String(v));

/** Print / PDF of a report with the same dates and scope as the screen. */
export default async function SmartPrint({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("smartManagement");
  const { key } = await params;
  const sp = await readSP(searchParams);
  const report = reportsFor(user).find((r) => r.key === key);
  if (!report) notFound();
  const [rows, info] = await Promise.all([report.rows(smartData(user, sp), sp), reportInfo(user, sp)]);
  const columns = report.columns(user).filter((c) => !c.exportOnly);
  // the branch report has more columns than a page is wide: one line per KPI, one column per branch
  const turned = key === "branches";
  const total = (c: Column) => (c.total && rows.length ? show(c, rows.reduce((t, r) => t + (Number(r[c.key]) || 0), 0)) : "");
  return (
    <div className="print-page">
      <PrintToolbar backHref={smartHref("/smart/reports", sp, { tab: key, leave: sp.leave })} />
      <header className="print-head">
        <div>
          <p className="print-kicker">Automotive Dealer Vantage · Smart Management</p>
          <h1>{report.title}</h1>
          <p>{report.description}</p>
        </div>
        <dl>
          {info.map(([label, value]) => (
            <div key={label} style={{ display: "contents" }}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </header>
      <section className="print-section">
        {turned ? (
          <table className="table">
            <thead>
              <tr>
                <th>KPI</th>
                {rows.map((r) => (
                  <th className="num" key={r.id}>
                    {r.branch}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {columns.slice(1).map((c) => (
                <tr key={c.key}>
                  <td>{c.label}</td>
                  {rows.map((r) => (
                    <td className="num" key={r.id}>
                      {show(c, r[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={numeric(c) ? "num" : undefined}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {columns.map((c) => (
                    <td key={c.key} className={numeric(c) ? "num" : undefined}>
                      {show(c, r[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns.length}>No records for these filters.</td>
                </tr>
              )}
              {columns.some((c) => c.total) && rows.length > 0 && (
                <tr>
                  {columns.map((c, i) => (
                    <td key={c.key} className={numeric(c) ? "num" : undefined}>
                      <b>{i === 0 ? "Total" : total(c)}</b>
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
