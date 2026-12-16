import type { Metadata } from "next";
import { LocationFields } from "@/components/attendance/LocationFields";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import type { FormSection } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { branchSections } from "@/server/modules/admin";
import { createBranchAction } from "@/server/modules/admin.actions";
import { scopeOptions } from "@/server/scope";

export const metadata: Metadata = { title: "Add branch" };

export default async function NewBranchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("adminSetup");
  const sp = await readSP(searchParams);
  const { dealers } = await scopeOptions(user);
  const sections: FormSection[] = [
    { title: "Dealer", fields: [{ name: "dealerId", label: "Dealer", type: "select", required: true, dynamic: true }] },
    ...branchSections(false),
  ];
  return (
    <>
      <PageHeader title="Add branch" back={{ href: "/admin/branches", label: "Branches" }} description="The Branch ID is used to log in. Branch users see only this branch's data." />
      <Card>
        <EntityForm
          sections={sections}
          defaults={{ dealerId: dealers.some((d) => d.id === sp.dealer) ? sp.dealer! : "" }}
          dynamicOptions={{ dealerId: dealers.map((d) => ({ value: d.id, label: `${d.name} (${d.code})` })) }}
          action={createBranchAction}
          submitLabel="Create branch"
          cancelHref="/admin/branches"
        >
          <div className="form-section">
            <div className="form-section-title">Branch location for attendance (optional, can be set later from the dashboard)</div>
            <div className="form-grid">
              <LocationFields />
            </div>
          </div>
        </EntityForm>
      </Card>
    </>
  );
}
