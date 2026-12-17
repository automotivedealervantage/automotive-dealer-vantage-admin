import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { COMPLAINT_HANDLERS, COMPLAINT_STATUSES } from "@/lib/complaints";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { complaintColumns, complaintMasters, listComplaints } from "@/server/modules/complaints";

export const metadata: Metadata = { title: "Customer complaints" };

export default async function ComplaintsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("complaints");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope, groups] = await Promise.all([listComplaints(user, sp), formScope(user), complaintMasters()]);
  return (
    <ListLayout
      title="Customer complaints"
      description="Complaints sent by customers from the website. Only the customer can close a complaint, after you mark it Resolved."
      path="/complaints"
      sp={sp}
      exportKey="complaints"
      extraActions={
        <ButtonLink href="/complaints/reports" icon="chart">
          Reports & ratings
        </ButtonLink>
      }
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Complaint no., customer, mobile, reg. or frame no."
      date="Created"
      selects={[
        { name: "status", label: "Status", options: COMPLAINT_STATUSES },
        { name: "group", label: "Group", options: groups.map((g) => ({ value: g.id, label: g.name })) },
        { name: "department", label: "Department", options: user.role === "SUPER_ADMIN" ? COMPLAINT_HANDLERS : COMPLAINT_HANDLERS.slice(0, -1) },
        { name: "repeat", label: "Repeat", options: ["Yes", "No"] },
      ]}
      columns={complaintColumns}
      rows={rows}
      emptyText="New complaints from the website appear here at once."
    />
  );
}
