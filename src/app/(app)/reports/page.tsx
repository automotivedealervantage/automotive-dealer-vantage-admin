import type { Metadata } from "next";
import Link from "next/link";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, Empty, PageHeader } from "@/components/ui";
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
  return (
    <>
      <PageHeader title="Reports" description="Branch-wise summaries of every module you can access. The date range uses each module's main date. Export downloads the detailed Excel with the same filters." />
      <Card flush>
        <FilterBar action="/reports" sp={filters} scopeMode={scope.mode} scope={scope.options} date="Date" />
      </Card>
      <nav className="tabs" style={{ marginTop: 16 }} aria-label="Report sections">
        {sections.map((s) => (
          <a key={s.key} className="tab" href={`#${s.key}`}>
            {s.title}
          </a>
        ))}
      </nav>
      <div className="stack">
        {sections.length === 0 && <Empty title="No reports available for your role" />}
        {sections.map((s) => (
          <section id={s.key} key={s.key} style={{ scrollMarginTop: 80 }}>
            <Card
              flush
              title={s.title}
              description={s.description}
              actions={
                <div style={{ display: "flex", gap: 8 }}>
                  <Link className="btn btn-ghost btn-sm" href={`${s.href}${qs}`}>
                    Open list
                  </Link>
                  <ButtonLink href={`/api/export/${s.exportKey}${qs}`} icon="download" size="sm">
                    Export Excel
                  </ButtonLink>
                </div>
              }
            >
              <DataTable columns={s.columns} rows={s.rows} initialPageSize={10} emptyText="No records for these filters." />
            </Card>
          </section>
        ))}
      </div>
    </>
  );
}
