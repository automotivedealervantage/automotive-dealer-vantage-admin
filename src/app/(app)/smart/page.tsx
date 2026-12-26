import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { SmartBar, smartHref } from "@/components/SmartBar";
import { Badge, BarList, ButtonLink, Card, GroupedColumns, PageHeader, Stats } from "@/components/ui";
import { daysBetween, isValidDate } from "@/lib/dates";
import { AGE_BANDS, ageBand, monthsBack } from "@/lib/smart";
import type { Stat, Tone } from "@/lib/table";
import { monthLabel } from "@/lib/wpr";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { collectAlerts } from "@/server/modules/alerts";
import { KPI_GROUPS, kpisFor, kpiViews, NOT_AVAILABLE, showRatio, showValue, type KpiView } from "@/server/smart/kpis";
import { smartData } from "@/server/smart/reports";

export const metadata: Metadata = { title: "Owner Dashboard" };

const TONES: Tone[] = ["blue", "green", "orange"];

export default async function OwnerDashboard({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("smartManagement");
  const sp = await readSP(searchParams);
  const d = smartData(user, sp);
  const kpis = kpisFor(user);
  const [views, scope, alerts] = await Promise.all([kpiViews(d, kpis), formScope(user), collectAlerts(user, { dealer: sp.dealer, branch: sp.branch })]);

  const tile = ({ kpi, now, before, change }: KpiView): Stat => ({
    label: kpi.label,
    value: showValue(kpi, now.value),
    tone: now.value === null ? "gray" : kpi.tone,
    href: smartHref(`/smart/kpi/${kpi.key}`, sp),
    sub: [
      showRatio(kpi, now),
      kpi.unit === "money" && now.value !== null ? `${now.records} ${now.records === 1 ? "record" : "records"}` : "",
      kpi.basis === "now" ? "as of today" : change.text ? `${change.text}${before!.value ? ` (was ${showValue(kpi, before!.value)})` : ""}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
  });

  const months = [5, 4, 3, 2, 1, 0].map((n) => monthsBack(`${d.today.slice(0, 7)}-01`, n).slice(0, 7));
  const trend = async (title: string, keys: string[]) => {
    const sources = await Promise.all(kpis.filter((k) => keys.includes(k.key)).map(async (k, i) => ({ k, tone: TONES[i], recs: (await d.kpi(k)).recs })));
    // a source never used is left out, not drawn as zero
    const list = sources.filter((x) => x.recs.length);
    const groups = months.map((m) => ({ label: monthLabel(m), values: list.map((l) => l.recs.filter((x) => x.date.startsWith(m)).reduce((t, x) => t + x.amount, 0)) }));
    return groups.some((g) => g.values.some(Boolean)) ? { title, groups, series: list.map((l) => ({ label: l.k.label, tone: l.tone })) } : null;
  };
  const ageing = async (title: string, keys: string[], report: string) => {
    const recs = (await Promise.all(kpis.filter((k) => keys.includes(k.key)).map(async (k) => (await d.kpi(k)).recs))).flat();
    const items = AGE_BANDS.map((label, i) => ({
      label,
      tone: (["green", "blue", "orange", "red", "gray"] as Tone[])[i],
      value: recs.filter((r) => ageBand(isValidDate(r.date) ? Math.max(0, daysBetween(r.date, d.today)) : null) === label).reduce((t, r) => t + r.amount, 0),
    })).filter((x) => x.label !== "No date" || x.value > 0);
    return recs.length ? { title, items, report } : null;
  };
  const [trends, ages] = await Promise.all([
    Promise.all([trend("Vehicle billed value", ["vehicleBilling"]), trend("Labour and parts billed", ["labour", "workshopParts", "counterParts"]), trend("Credit billed and collected", ["creditBilled", "collected"])]),
    Promise.all([ageing("Pending claims by age", ["warrantyPending", "fscPending", "otherPending"], "claims"), ageing("Credit outstanding by age", ["outstanding"], "credit")]),
  ]);
  const urgent = alerts.filter((a) => a.priority === "Critical" || a.priority === "High");

  return (
    <>
      <PageHeader
        title="Owner Dashboard"
        description="Business health from the records already in the DMS. Click any figure to see the records behind it."
        actions={
          <>
            {user.role !== "BRANCH" && canAccess(user, "smartCompare") && (
              <ButtonLink href={smartHref("/smart/compare", sp)} icon="swap">
                Compare branches
              </ButtonLink>
            )}
            {canAccess(user, "smartReports") && (
              <ButtonLink href={smartHref("/smart/reports", sp)} icon="list">
                Reports
              </ButtonLink>
            )}
          </>
        }
      />
      <SmartBar action="/smart" sp={sp} scope={scope} period={d.period} />
      {KPI_GROUPS.map((g) => {
        const items = views.filter((v) => v.kpi.group === g).map(tile);
        return items.length ? (
          <section key={g} aria-label={g}>
            <h2 style={{ fontSize: 15, margin: "18px 0 10px" }}>{g}</h2>
            <Stats items={items} />
          </section>
        ) : null;
      })}
      <div className="grid-2" style={{ marginBottom: 18 }}>
        <Card
          title={`Needs attention (${urgent.length})`}
          description="Critical and High items of Follow-up & Alerts, as of today"
          actions={
            canAccess(user, "alerts") && (
              <Link href="/alerts" className="btn btn-ghost btn-sm">
                Open all
              </Link>
            )
          }
        >
          {urgent.length === 0 ? (
            <p className="text-mute">Nothing critical or high.</p>
          ) : (
            <ul className="timeline">
              {urgent.slice(0, 8).map((a) => (
                <li key={a.id}>
                  <Badge value={a.priority} /> <Link href={a.href}>{a.reference}</Link>
                  <small>
                    {a.module} · {a.detail}
                    {a.ageDays ? ` · ${a.ageDays} days` : ""}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {ages.map(
          (a) =>
            a && (
              <Card
                key={a.title}
                title={a.title}
                description="Balance as of today, by days since the invoice / claim date"
                actions={
                  canAccess(user, "smartReports") && (
                    <Link href={smartHref("/smart/reports", sp, { tab: a.report })} className="btn btn-ghost btn-sm">
                      Open list
                    </Link>
                  )
                }
              >
                <BarList items={a.items} format="money" />
              </Card>
            ),
        )}
        {trends.map(
          (t) =>
            t && (
              <Card key={t.title} title={t.title} description="Last 6 months including this one, in ₹. Billed value, not profit.">
                <GroupedColumns groups={t.groups} series={t.series} />
              </Card>
            ),
        )}
      </div>
      <Card>
        <details>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>How each figure is calculated</summary>
          <ul style={{ margin: "12px 0 0", paddingLeft: 18, display: "grid", gap: 6, fontSize: 13 }}>
            {kpis.map((k) => (
              <li key={k.key}>
                <b>{k.label}</b>: {k.definition} <span className="text-mute">Source: {k.source}.</span>
              </li>
            ))}
            {NOT_AVAILABLE.map((t) => (
              <li key={t}>
                <b>Not shown</b>: {t}
              </li>
            ))}
          </ul>
        </details>
      </Card>
    </>
  );
}
