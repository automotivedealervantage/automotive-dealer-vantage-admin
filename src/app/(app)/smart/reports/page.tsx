import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { queryString } from "@/components/FilterBar";
import { SmartBar, smartHref } from "@/components/SmartBar";
import { ButtonLink, Card, Notice, PageHeader, Tabs } from "@/components/ui";
import { smartFilters } from "@/lib/smart";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { reportsFor, smartData } from "@/server/smart/reports";

export const metadata: Metadata = { title: "MIS Reports" };

export default async function SmartReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("smartManagement");
  const sp = await readSP(searchParams);
  const d = smartData(user, sp);
  const reports = reportsFor(user);
  const active = reports.find((r) => r.key === sp.tab) ?? reports[0];
  const leave = active.key === "branches" ? sp.leave : undefined;
  const [rows, scope] = await Promise.all([active.rows(d, sp), formScope(user)]);
  const qs = queryString({ ...smartFilters(sp), leave });
  return (
    <>
      <PageHeader title="MIS Reports" description="Excel and PDF use the same dates, dealer and branch as the screen." back={{ href: smartHref("/smart", sp), label: "Owner Dashboard" }} />
      <SmartBar action="/smart/reports" sp={sp} scope={scope} period={d.period} hidden={{ tab: active.key, ...(leave ? { leave } : {}) }} />
      <Tabs active={active.key} items={reports.map((r) => ({ key: r.key, label: r.title, href: smartHref("/smart/reports", sp, { tab: r.key }) }))} />
      {leave && <Notice kind="warn">Branches left out: {leave.split(",").join(", ")}</Notice>}
      <Card
        flush
        title={active.title}
        description={active.description}
        actions={
          <div style={{ display: "flex", gap: 8 }}>
            <ButtonLink href={`/print/smart/${active.key}${qs}`} icon="file" size="sm">
              PDF
            </ButtonLink>
            <ButtonLink href={`/api/export/smart-${active.key}${qs}`} icon="download" size="sm">
              Export Excel
            </ButtonLink>
          </div>
        }
      >
        <DataTable key={active.key} columns={active.columns(user)} rows={rows} emptyText="No records for these filters." />
      </Card>
    </>
  );
}
