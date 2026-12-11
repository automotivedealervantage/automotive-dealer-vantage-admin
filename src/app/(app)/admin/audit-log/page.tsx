import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { AUDIT_ACTIONS, auditColumns, listAudit } from "@/server/modules/admin";
import { scopeOptions } from "@/server/scope";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditLogPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("auditLog");
  const sp = await readSP(searchParams);
  const [rows, scope] = await Promise.all([listAudit(sp), scopeOptions(user, { includeInactive: true })]);
  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every login, change, delete, export and email, with who did it and when. Entries cannot be edited. Shows the newest 200 entries of each dealer and branch; choose dates to see older ones (up to 1,000 each)."
        actions={
          <ButtonLink href={`/api/export/audit${queryString(sp)}`} icon="download">
            Export Excel
          </ButtonLink>
        }
      />
      <Card flush>
        <FilterBar
          action="/admin/audit-log"
          sp={sp}
          scopeMode="super"
          scope={scope}
          search="User, record or details"
          date="Date"
          selects={[{ name: "action", label: "Action", options: AUDIT_ACTIONS }]}
        />
        <DataTable columns={auditColumns} rows={rows} initialPageSize={50} emptyTitle="No audit entries" emptyText="Nothing matches these filters." />
      </Card>
    </>
  );
}
