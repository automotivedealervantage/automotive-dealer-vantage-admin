import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { FilterBar, queryString } from "@/components/FilterBar";
import { Card, Notice, PageHeader } from "@/components/ui";
import { MonthlyForm } from "@/components/wpr/MonthlyForm";
import { formatTimestamp, todayIST } from "@/lib/dates";
import { fyLabel, fyOptions, monthLabel, resolveMonth } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { getStore } from "@/server/store";
import { buildReport, readWprFilters } from "@/server/wpr/report";
import { saveMonthlyAction } from "@/server/wpr/monthly.actions";

export const metadata: Metadata = { title: "Monthly values" };

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const show = (v: number | null | undefined) => (v === null || v === undefined ? <span className="pending-cell">Not entered</span> : `₹ ${inr.format(v)}`);

export default async function MonthlyValuesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("workshopReport");
  const sp = await readSP(searchParams);
  const filters = readWprFilters({ ...sp, month: undefined });
  const scope = await formScope(user);
  const branchId = user.role === "BRANCH" ? user.branchId ?? "" : sp.branch ?? "";
  const base = { fy: filters.fy, dealer: sp.dealer, branch: sp.branch };

  const header = (
    <>
      <PageHeader
        title="Monthly values"
        description="Warranty parts labour, other labour and incentive are entered per branch and month; everything else comes from job cards, imports and claims."
      />
      <FilterBar
        action="/workshop-report/monthly"
        sp={{ ...sp, month: undefined }}
        scopeMode={scope.mode}
        scope={scope.options}
        selects={[{ name: "fy", label: "Financial year", options: fyOptions(todayIST()).map((f) => ({ value: f, label: fyLabel(f) })), allLabel: "Current FY" }]}
      />
    </>
  );
  if (!branchId) {
    return (
      <>
        {header}
        <Notice kind="info">Select a branch and apply to enter or review its monthly values.</Notice>
      </>
    );
  }

  const report = await buildReport(user, { ...filters, branch: branchId, dealer: user.role === "SUPER_ADMIN" ? sp.dealer : undefined });
  const branch = report.branches.find((b) => b.id === branchId);
  if (report.scope.empty || !branch) {
    return (
      <>
        {header}
        <Notice kind="error">The selected branch was not found in your access, or it is inactive.</Notice>
      </>
    );
  }
  const entries = await getStore().list("wprMonthly", { branchId: branch.id, fy: filters.fy });
  const byMonth = new Map(entries.map((e) => [e.month, e]));
  const edit = resolveMonth(filters.fy, sp.month);
  const editFig = edit ? report.all.months.find((m) => m.month === edit) : undefined;
  const editEntry = edit ? byMonth.get(edit) : undefined;

  return (
    <>
      {header}
      <div className="stack">
        {edit && editFig && !editFig.started && <Notice kind="warn">{monthLabel(edit, true)} has not started yet.</Notice>}
        {edit && editFig?.started && (
          <Card title={`${branch.name} · ${monthLabel(edit, true)}`} description="Blank = not entered. Every change is kept below with who, when and why.">
            <MonthlyForm
              key={`${edit}-${editEntry?.updatedAt ?? "new"}`}
              action={saveMonthlyAction}
              fy={filters.fy}
              month={edit}
              monthName={monthLabel(edit, true)}
              dealerId={branch.dealerId}
              branchId={branch.id}
              values={{ warrantyPartsLabour: editEntry?.warrantyPartsLabour ?? null, otherLabour: editEntry?.otherLabour ?? null, incentive: editEntry?.incentive ?? null }}
              nil={editEntry?.nil ?? {}}
              hasData={Object.fromEntries((["jobCards", "workshopInvoices", "counterInvoices", "fscClaims", "warrantyClaims"] as const).map((k) => [k, editFig.sources[k].state === "data"]))}
              note={editEntry?.note ?? ""}
              updatedAt={editEntry?.updatedAt ?? ""}
              closeHref={`/workshop-report/monthly${queryString(base)}`}
            />
            {editEntry && editEntry.history.length > 0 && (
              <div className="history">
                <h3>Change history</h3>
                <ol className="timeline">
                  {[...editEntry.history].reverse().map((h, i) => (
                    <li key={i}>
                      <strong>{h.field}</strong>:{" "}
                      {h.field.startsWith("Confirmed") ? (h.to ? "yes" : "no") : `${h.from === null ? "not entered" : `₹ ${inr.format(h.from)}`} → ${h.to === null ? "not entered" : `₹ ${inr.format(h.to)}`}`}
                      <small>
                        {formatTimestamp(h.at)} · {h.by}
                        {h.reason ? ` · ${h.reason}` : ""}
                      </small>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Card>
        )}
        <Card title={`${branch.name} · ${fyLabel(filters.fy)}`} description="Choose a month to enter or change its values." flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="num">Warranty parts labour</th>
                  <th className="num">Other labour</th>
                  <th className="num">Incentive</th>
                  <th>Still pending</th>
                  <th>Last change</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {report.all.months.map((m) => {
                  const e = byMonth.get(m.month);
                  return (
                    <tr key={m.month} className={m.month === edit ? "row-active" : ""}>
                      <td>{monthLabel(m.month, true)}</td>
                      {m.started ? (
                        <>
                          <td className="num">{show(e?.warrantyPartsLabour)}</td>
                          <td className="num">{show(e?.otherLabour)}</td>
                          <td className="num">{show(e?.incentive)}</td>
                          <td className="wrap">{m.pending.length ? m.pending.join(", ") : <span className="text-green">Complete</span>}</td>
                          <td>{e ? formatTimestamp(e.updatedAt) : "—"}</td>
                          <td>
                            <Link className="btn btn-sm btn-secondary" href={`/workshop-report/monthly${queryString({ ...base, month: m.month })}`}>
                              {e ? "Edit" : "Enter"}
                            </Link>
                          </td>
                        </>
                      ) : (
                        <td colSpan={6} className="text-mute">
                          Not started
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
