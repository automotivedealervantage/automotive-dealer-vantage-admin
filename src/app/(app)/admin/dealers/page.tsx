import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { queryString } from "@/components/FilterBar";
import { ButtonLink, Card, PageHeader, Stats } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { dealerColumns, listDealers } from "@/server/modules/admin";

export const metadata: Metadata = { title: "Dealers" };

export default async function DealersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule("adminSetup");
  const sp = await readSP(searchParams);
  const rows = await listDealers(sp);
  const active = rows.filter((r) => r.status === "Active").length;
  return (
    <>
      <PageHeader
        title="Dealers"
        description="Dealer accounts, their registered mobile for OTP reset, and department logins (Sales / Service / Admin)."
        actions={
          <>
            <ButtonLink href={`/api/export/dealers${queryString(sp)}`} icon="download">
              Export Excel
            </ButtonLink>
            <ButtonLink href="/admin/dealers/new" icon="plus" variant="primary">
              Add dealer
            </ButtonLink>
          </>
        }
      />
      <Stats
        items={[
          { label: "Total dealers", value: String(rows.length), tone: "blue" },
          { label: "Active", value: String(active), tone: "green" },
          { label: "Inactive", value: String(rows.length - active), tone: "gray" },
        ]}
      />
      <Card flush>
        <form className="filters" method="get">
          <div className="field field-grow">
            <label htmlFor="q">Search</label>
            <input id="q" name="q" className="input" defaultValue={sp.q ?? ""} placeholder="Dealer ID, name or mobile" />
          </div>
          <div className="field">
            <label htmlFor="status">Status</label>
            <select id="status" name="status" className="select" defaultValue={sp.status ?? ""}>
              <option value="">All</option>
              <option>Active</option>
              <option>Inactive</option>
            </select>
          </div>
          <div className="filter-actions">
            <button className="btn btn-primary">Apply</button>
          </div>
        </form>
        <DataTable columns={dealerColumns} rows={rows} emptyText="Add the first dealer to start." />
      </Card>
    </>
  );
}
