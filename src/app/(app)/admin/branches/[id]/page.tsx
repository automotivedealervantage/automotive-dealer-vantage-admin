import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { notFound } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { ButtonLink, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { attendanceSettingsOf } from "@/lib/attendance";
import { valuesFrom } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { branchSections } from "@/server/modules/admin";
import { updateBranchAction } from "@/server/modules/admin.actions";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Branch" };

export default async function BranchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule("adminSetup");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const branch = await store.get("branches", id);
  if (!branch) notFound();
  const dealer = await store.get("dealers", branch.dealerId);
  const sections = branchSections(true);
  const defaults = { ...valuesFrom(sections, branch), active: branch.active ? "Active" : "Inactive" };
  return (
    <>
      <PageHeader title={branch.name} description={`Branch ID ${branch.code}`} back={{ href: "/admin/branches", label: "Branches" }} actions={<ButtonLink href={`/admin/access/${branch.dealerId}/${branch.id}`} icon="lock">Module access</ButtonLink>} />
      <SavedNotice sp={sp} text="Branch created." />
      <SectionTabs
        tabs={[
          {
            key: "account",
            label: "Branch account",
            content: (
              <>
                <Card title="Branch account">
                  <Details
                    items={[
                      { label: "Branch ID", value: branch.code },
                      { label: "Dealer", value: dealer ? <Link href={`/admin/dealers/${dealer.id}`}>{dealer.name}</Link> : "—" },
                      { label: "Status", value: branch.active ? "Active" : "Inactive", type: "badge" },
                      ...(branch.active ? [] : [{ label: "Inactive reason", value: branch.inactiveReason }]),
                      { label: "Dealer status", value: dealer?.active ? "Active" : "Inactive", type: "badge" },
                      { label: "Attendance location", value: <Link href={`/attendance/settings/${branch.id}`}>{attendanceSettingsOf(branch).latitude === null ? "Not set (set it)" : "Set (view or change)"}</Link> },
                      { label: "Created", value: branch.createdAt, type: "timestamp" },
                    ]}
                  />
                </Card>
              </>
            ),
          },
          {
            key: "edit",
            label: "Edit branch",
            content: (
              <>
                <Card title="Edit branch">
                  <EntityForm sections={sections} defaults={defaults} action={updateBranchAction.bind(null, branch.id)} submitLabel="Save changes" />
                </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
