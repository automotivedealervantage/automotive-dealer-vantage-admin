import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { queryString } from "@/components/FilterBar";
import { SmartBar, smartHref } from "@/components/SmartBar";
import { ButtonLink, Card, Notice, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { resolvePeriod, smartFilters } from "@/lib/smart";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { showRatio, showValue } from "@/server/smart/kpis";
import { kpiRecords } from "@/server/smart/reports";

export const metadata: Metadata = { title: "KPI records" };

export default async function KpiPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("smartManagement");
  const { key } = await params;
  const sp = await readSP(searchParams);
  const [data, scope] = await Promise.all([kpiRecords(user, key, sp), formScope(user)]);
  if (!data) notFound();
  const { kpi, view } = data;
  const ratio = showRatio(kpi, view.now);
  return (
    <>
      <PageHeader
        title={kpi.label}
        description={kpi.definition}
        back={{ href: smartHref("/smart", sp), label: "Owner Dashboard" }}
        actions={
          <>
            <ButtonLink href={kpi.sourceHref}>Open {kpi.source}</ButtonLink>
            <ButtonLink href={`/api/export/smart-kpi${queryString({ ...smartFilters(sp), kpi: key })}`} icon="download">
              Export Excel
            </ButtonLink>
          </>
        }
      />
      <SmartBar action={`/smart/kpi/${key}`} sp={sp} scope={scope} period={resolvePeriod(sp, todayIST())} />
      {kpi.basis === "now" && <Notice>This figure is the position as of today, so the period does not change it.</Notice>}
      <Card flush title={`${showValue(kpi, view.now.value)}${ratio ? ` (${ratio})` : ""}`} description={`${data.rows.length} records${view.change.text ? `, ${view.change.text} against the previous period` : ""}`}>
        <DataTable columns={data.columns} rows={data.rows} emptyText="No records for these filters." />
      </Card>
    </>
  );
}
