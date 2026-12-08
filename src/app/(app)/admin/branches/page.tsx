import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, PageHeader, Stats } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { branchColumns, listBranches } from "@/server/modules/admin";
import { deleteBranchesAction, setBranchesActiveAction } from "@/server/modules/admin.actions";
import { scopeOptions } from "@/server/scope";

export const metadata: Metadata = { title: "Branches" };

export default async function BranchesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("adminSetup");
  const sp = await readSP(searchParams);
  const [rows, scope] = await Promise.all([listBranches(sp), scopeOptions(user, { includeInactive: true })]);
  const active = rows.filter((r) => r.status === "Active").length;
  return (
    <>
      <PageHeader
        title="Branches"
        description="Branch accounts under each dealer. Branch users only ever see their own branch's data. Tick rows to activate, deactivate or delete (only branches with no data can be deleted)."
        actions={
          <>
            <ButtonLink href={`/api/export/branches${queryString(sp)}`} icon="download">
              Export Excel
            </ButtonLink>
            <ButtonLink href={`/admin/branches/new${sp.dealer ? `?dealer=${sp.dealer}` : ""}`} icon="plus" variant="primary">
              Add branch
            </ButtonLink>
          </>
        }
      />
      <Stats
        items={[
          { label: "Total branches", value: String(rows.length), tone: "blue" },
          { label: "Active", value: String(active), tone: "green" },
          { label: "Inactive", value: String(rows.length - active), tone: "gray" },
        ]}
      />
      <Card flush>
          <FilterBar
            action="/admin/branches"
            sp={{ q: sp.q, dealer: sp.dealer, status: sp.status }}
            scopeMode="super"
            scope={{ dealers: scope.dealers, branches: [] }}
            dealerOnly
            search="Branch ID, name or mobile"
            selects={[{ name: "status", label: "Status", options: ["Active", "Inactive"] }]}
          />
        <DataTable
          columns={branchColumns}
          rows={rows}
          deleteAction={deleteBranchesAction}
          deleteLabel="branches"
          bulkActions={[
            { label: "Activate", icon: "check", variant: "success", action: setBranchesActiveAction.bind(null, true) },
            { label: "Deactivate", icon: "lock", action: setBranchesActiveAction.bind(null, false), confirm: "Deactivate {n} branch(es)? Their users will no longer be able to log in." },
          ]}
        />
      </Card>
    </>
  );
}
