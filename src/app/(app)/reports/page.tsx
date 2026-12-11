import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, Empty, PageHeader, Tabs } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { buildReports } from "@/server/modules/reports";

export const metadata: Metadata = { title: "Reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("reportOtherClaims");
  const sp = await readSP(searchParams);
  const filters = { dealer: sp.dealer, branch: sp.branch, from: sp.from, to: sp.to };
  const [sections, scope] = await Promise.all([buildReports(user, filters), formScope(user)]);
  const qs = queryString(filters);
  // one report at a time: the tab picked on top (kept in the URL, so Apply keeps it)
  const active = sections.find((s) => s.key === sp.tab) ?? sections[0];
  return (
    <>
      <PageHeader title="Reports" description="Branch-wise summaries of every module you can access. The date range uses each module's main date. Export downloads the detailed Excel with the same filters." />
      <Card flush>
        <FilterBar action="/reports" sp={filters} scopeMode={scope.mode} scope={scope.options} date="Date" hidden={active ? { tab: active.key } : undefined} />
      </Card>
      {sections.length === 0 ? (
        <Empty title="No reports available for your role" />
      ) : (
        <>
          <div style={{ marginTop: 16 }} />
          <Tabs active={active.key} items={sections.map((s) => ({ key: s.key, label: s.title, href: `/reports${queryString({ ...filters, tab: s.key })}` }))} />
          <Card
            flush
            title={active.title}
            description={active.description}
            actions={
              <div style={{ display: "flex", gap: 8 }}>
                <Link className="btn btn-ghost btn-sm" href={`${active.href}${qs}`}>
                  Open list
                </Link>
                <ButtonLink href={`/api/export/${active.exportKey}${qs}`} icon="download" size="sm">
                  Export Excel
                </ButtonLink>
              </div>
            }
          >
            <DataTable key={active.key} columns={active.columns} rows={active.rows} initialPageSize={10} emptyText="No records for these filters." />
          </Card>
        </>
      )}
    </>
  );
}
