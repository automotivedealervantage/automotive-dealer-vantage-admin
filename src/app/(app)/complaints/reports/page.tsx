import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { SectionTabs } from "@/components/SectionTabs";
import { ButtonLink, Card, PageHeader, Stats } from "@/components/ui";
import { COMPLAINT_HANDLERS } from "@/lib/complaints";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { complaintEmployeeColumns, complaintMasters, complaintRatingColumns, complaintReport, complaintSummaryColumns } from "@/server/modules/complaints";

export const metadata: Metadata = { title: "Complaint reports & ratings" };

export default async function ComplaintReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("complaints");
  const sp = await readSP(searchParams);
  const [r, scope, groups] = await Promise.all([complaintReport(user, sp), formScope(user), complaintMasters()]);
  return (
    <>
      <PageHeader
        title="Complaint reports & ratings"
        description="Averages use only complaints the customer has rated."
        back={{ href: "/complaints", label: "Customer complaints" }}
        actions={
          <>
            <ButtonLink href={`/api/export/complaint-employees${queryString(sp)}`} icon="download">
              Employee report
            </ButtonLink>
            <ButtonLink href={`/api/export/complaint-ratings${queryString(sp)}`} icon="download">
              Customer ratings
            </ButtonLink>
          </>
        }
      />
      <Stats
        items={[
          { label: "Complaints", value: String(r.total), tone: "blue" },
          { label: "Open / In Process", value: String(r.pending), tone: "orange" },
          { label: "Average rating", value: r.rating.average === null ? "—" : `${r.rating.average} / 5`, tone: "green", sub: `${r.rating.ratings} rated` },
        ]}
      />
      <div style={{ marginBottom: 18 }}>
        <Card flush>
          <FilterBar
            action="/complaints/reports"
            sp={sp}
            scopeMode={scope.mode}
            scope={scope.options}
            date="Created"
            selects={[
              { name: "employee", label: "Employee", options: r.employeeOptions },
              { name: "department", label: "Department", options: user.role === "SUPER_ADMIN" ? COMPLAINT_HANDLERS : COMPLAINT_HANDLERS.slice(0, -1) },
              { name: "group", label: "Group", options: groups.map((g) => ({ value: g.id, label: g.name })) },
              { name: "type", label: "Type", options: groups.flatMap((g) => g.types.map((t) => ({ value: t.id, label: `${g.name} / ${t.name}` }))) },
            ]}
          />
        </Card>
      </div>
      <SectionTabs
        tabs={[
          {
            key: "employees",
            label: "Employees",
            content: (
              <Card flush title="Employee rating report" description="The rating belongs to the employee who resolved the complaint.">
                <DataTable columns={complaintEmployeeColumns} rows={r.employees} emptyText="Employees appear here once complaints are assigned or resolved." />
              </Card>
            ),
          },
          { key: "ratings", label: "Customer feedback", count: r.rated.length, content: <Card flush><DataTable columns={complaintRatingColumns} rows={r.rated} emptyText="Ratings appear when customers close their complaints." /></Card> },
          { key: "groups", label: "Group & type", content: <Card flush><DataTable columns={complaintSummaryColumns("Group / type")} rows={r.groups} /></Card> },
          { key: "departments", label: "Department", content: <Card flush><DataTable columns={complaintSummaryColumns("Department")} rows={r.departments} /></Card> },
          { key: "branches", label: "Dealer & branch", content: <Card flush><DataTable columns={complaintSummaryColumns("Dealer / branch")} rows={r.branches} /></Card> },
        ]}
      />
    </>
  );
}
