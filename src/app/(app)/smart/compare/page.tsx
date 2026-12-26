import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "@/components/AppLink";
import { SmartBar, smartHref } from "@/components/SmartBar";
import { ButtonLink, Card, Empty, Notice, PageHeader } from "@/components/ui";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP, type SP } from "@/server/common";
import { compareBranches, KPI_GROUPS, kpisFor, showRatio, showValue, type KpiView } from "@/server/smart/kpis";
import { smartData } from "@/server/smart/reports";

export const metadata: Metadata = { title: "Branch Comparison" };

function Cell({ v, href }: { v: KpiView; href: string }) {
  const sub = [showRatio(v.kpi, v.now), v.change.text].filter(Boolean).join(" · ");
  return (
    <td className="num">
      {v.now.value === null ? <span className="text-mute">No data</span> : <Link href={href}>{showValue(v.kpi, v.now.value)}</Link>}
      {sub && <small style={{ display: "block", color: "var(--ink-mute)" }}>{sub}</small>}
    </td>
  );
}

export default async function BranchComparison({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("smartCompare");
  if (user.role === "BRANCH") redirect("/smart");
  // a comparison always covers every branch of the dealer
  const sp: SP = await readSP(searchParams);
  delete sp.branch;
  const d = smartData(user, sp);
  const kpis = kpisFor(user);
  const [{ lines, leftOut, total }, scope] = await Promise.all([compareBranches(d, kpis, sp.leave), formScope(user)]);
  const rankBy = kpis.findIndex((k) => k.key === sp.rank && k.better);
  if (rankBy >= 0) {
    const sign = kpis[rankBy].better === "up" ? -1 : 1;
    const of = (l: (typeof lines)[number]) => l.views[rankBy].now.value;
    // branches without data go last
    lines.sort((a, b) => (of(a) === null || of(b) === null ? Number(of(a) === null) - Number(of(b) === null) : sign * (of(a)! - of(b)!)));
  }
  const codes = leftOut.map((b) => b.code);
  const link = (leave: string[]) => smartHref("/smart/compare", sp, { rank: sp.rank, leave: leave.join(",") });
  return (
    <>
      <PageHeader
        title="Branch Comparison"
        description="Same dates and same formulas for every branch. Percentages show the count behind them."
        back={{ href: smartHref("/smart", sp), label: "Owner Dashboard" }}
        actions={
          canAccess(user, "smartReports") && (
            <ButtonLink href={smartHref("/smart/reports", sp, { tab: "branches", leave: sp.leave })} icon="download">
              Excel / PDF
            </ButtonLink>
          )
        }
      />
      <SmartBar
        action="/smart/compare"
        sp={sp}
        scope={scope}
        dealerOnly
        period={d.period}
        hidden={sp.leave ? { leave: sp.leave } : undefined}
        selects={[{ name: "rank", label: "Rank branches by", allLabel: "No ranking (A to Z)", options: kpis.filter((k) => k.better).map((k) => ({ value: k.key, label: `${k.label} (${k.better === "up" ? "higher" : "lower"} is better)` })) }]}
      />
      {leftOut.length > 0 && (
        <Notice kind="warn">
          Left out of the table and the total:{" "}
          {leftOut.map((b) => (
            <Link key={b.code} href={link(codes.filter((c) => c !== b.code))} style={{ marginRight: 10 }}>
              {b.name} (add back)
            </Link>
          ))}
        </Notice>
      )}
      {lines.length === 0 ? (
        <Empty title="No branches to compare" />
      ) : (
        <Card flush title={rankBy >= 0 ? `Ranked by ${kpis[rankBy].label}` : "All branches"} description={rankBy >= 0 ? `Best first: ${kpis[rankBy].better === "up" ? "higher" : "lower"} is better. Branches without data are last.` : "Choose a KPI above to rank the branches."}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">KPI</th>
                  {lines.map((l, i) => (
                    <th scope="col" className="num" key={l.branchId}>
                      <Link href={smartHref("/smart", sp, { dealer: l.dealerId, branch: l.branchId })}>
                        {rankBy >= 0 && l.views[rankBy].now.value !== null ? `${i + 1}. ` : ""}
                        {l.branch}
                      </Link>
                      {user.role === "SUPER_ADMIN" && <small style={{ display: "block" }}>{l.dealer}</small>}
                      {lines.length > 1 && (
                        <Link href={link([...codes, l.code])} style={{ display: "block", fontSize: 11, fontWeight: 400 }}>
                          Leave out
                        </Link>
                      )}
                    </th>
                  ))}
                  <th scope="col" className="num">
                    Total
                  </th>
                </tr>
              </thead>
              {KPI_GROUPS.filter((g) => kpis.some((k) => k.group === g)).map((g) => (
                <tbody key={g}>
                  <tr>
                    <th scope="rowgroup" colSpan={lines.length + 2} style={{ textAlign: "left" }}>
                      {g}
                    </th>
                  </tr>
                  {kpis.map((k, i) =>
                    k.group === g ? (
                      <tr key={k.key}>
                        <th scope="row" title={k.definition} style={{ textAlign: "left", fontWeight: 500 }}>
                          {k.label}
                          {k.basis === "now" && <small style={{ display: "block", color: "var(--ink-mute)" }}>as of today</small>}
                        </th>
                        {lines.map((l) => (
                          <Cell key={l.branchId} v={l.views[i]} href={smartHref(`/smart/kpi/${k.key}`, sp, { dealer: l.dealerId, branch: l.branchId })} />
                        ))}
                        <td className="num">
                          <b>{showValue(k, total[i].now.value)}</b>
                          {showRatio(k, total[i].now) && <small style={{ display: "block", color: "var(--ink-mute)" }}>{showRatio(k, total[i].now)}</small>}
                        </td>
                      </tr>
                    ) : null,
                  )}
                </tbody>
              ))}
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
