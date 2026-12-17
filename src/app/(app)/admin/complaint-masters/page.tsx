import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, PageHeader } from "@/components/ui";
import { CENTRAL_GROUP_ID, COMPLAINT_DEPARTMENTS } from "@/lib/complaints";
import type { FormSection } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { saveComplaintMasterAction } from "@/server/modules/adminComplaints.actions";
import { complaintMasters } from "@/server/modules/complaints";

export const metadata: Metadata = { title: "Complaint groups & types" };

function sections(kind: "group" | "type", central: boolean, isNew: boolean): FormSection[] {
  return [
    {
      fields: [
        { name: "name", label: kind === "group" ? "Group name" : "Type name", required: true, maxLength: 60 },
        ...(central ? [] : [{ name: "department", label: kind === "group" ? "Usual department" : "Department", type: "select" as const, required: true, options: COMPLAINT_DEPARTMENTS, hint: kind === "group" ? "Pre-filled for new types. Existing types keep their own." : undefined }]),
        ...(isNew ? [] : [{ name: "active", label: "Shown to customers", type: "select" as const, required: true, options: ["Yes", "No"] }]),
      ],
    },
  ];
}

export default async function ComplaintMastersPage() {
  await requireModule("adminSetup");
  const groups = await complaintMasters();
  return (
    <>
      <PageHeader
        title="Complaint groups & types"
        description="One list for every dealer and branch. Changes apply to new complaints only; earlier complaints keep the group, type and department they were created with. Nothing is deleted: set Shown to customers to No instead."
      />
      <SectionTabs
        tabs={[
          ...groups.map((g) => {
            const central = g.id === CENTRAL_GROUP_ID;
            return {
              key: g.id,
              label: g.active ? g.name : `${g.name} (off)`,
              count: g.types.length,
              content: (
                <>
                  <Card title={`${g.name}: group`} description={central ? "Complaints of this group go to Super Admin. Dealers and branches do not see them." : undefined} actions={<Badge value={g.active ? "Active" : "Disabled"} />}>
                    <EntityForm key={`${g.name}${g.department}${g.active}`} sections={sections("group", central, false)} defaults={{ name: g.name, department: g.department, active: g.active ? "Yes" : "No" }} action={saveComplaintMasterAction.bind(null, g.id, null)} submitLabel="Save group" />
                  </Card>
                  {g.types.map((t) => (
                    <Card key={t.id} title={t.name} actions={<Badge value={t.active ? "Active" : "Disabled"} />}>
                      <EntityForm key={`${t.name}${t.department}${t.active}`} sections={sections("type", central, false)} defaults={{ name: t.name, department: t.department, active: t.active ? "Yes" : "No" }} action={saveComplaintMasterAction.bind(null, g.id, t.id)} submitLabel="Save type" />
                    </Card>
                  ))}
                  <Card title={`Add a type to ${g.name}`} description={g.types.length ? undefined : "Customers see this group only after it has a type."}>
                    <EntityForm sections={sections("type", central, true)} defaults={{ department: g.department }} action={saveComplaintMasterAction.bind(null, g.id, "")} submitLabel="Add type" clearOnSuccess={["name"]} />
                  </Card>
                </>
              ),
            };
          }),
          {
            key: "new",
            label: "+ New group",
            content: (
              <Card title="Add a group">
                <EntityForm sections={sections("group", false, true)} action={saveComplaintMasterAction.bind(null, "", null)} submitLabel="Add group" clearOnSuccess={["name"]} />
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
