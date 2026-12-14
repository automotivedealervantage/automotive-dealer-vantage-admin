import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { ButtonLink, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { branchColumns, dealerSections, listBranches } from "@/server/modules/admin";
import { deleteBranchesAction, setBranchesActiveAction, updateDealerAction } from "@/server/modules/admin.actions";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Dealer" };

export default async function DealerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule("adminSetup");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const dealer = await getStore().get("dealers", id);
  if (!dealer) notFound();
  const branches = await listBranches({ dealer: dealer.id });
  const sections = dealerSections(true);
  const defaults = { ...valuesFrom(sections, dealer), active: dealer.active ? "Active" : "Inactive" };
  return (
    <>
      <PageHeader title={dealer.name} description={`Dealer ID ${dealer.code}`} back={{ href: "/admin/dealers", label: "Dealers" }} />
      <SavedNotice sp={sp} text="Dealer created." />
      <SectionTabs
        tabs={[
          {
            key: "account",
            label: "Dealer account",
            content: (
              <>
                <Card title="Dealer account">
                  <Details
                    items={[
                      { label: "Dealer ID", value: dealer.code },
                      { label: "City", value: dealer.city ?? "" },
                      { label: "Status", value: dealer.active ? "Active" : "Inactive", type: "badge" },
                      ...(dealer.active ? [] : [{ label: "Inactive reason", value: dealer.inactiveReason }]),
                      { label: "Created", value: dealer.createdAt, type: "timestamp" },
                      { label: "Last updated", value: dealer.updatedAt, type: "timestamp" },
                    ]}
                  />
                </Card>
              </>
            ),
          },
          {
            key: "edit",
            label: "Edit dealer",
            content: (
              <>
                <Card title="Edit dealer">
                  <EntityForm sections={sections} defaults={defaults} action={updateDealerAction.bind(null, dealer.id)} submitLabel="Save changes" />
                </Card>
              </>
            ),
          },
          {
            key: "branches",
            label: "Branches",
            count: branches.length,
            content: (
              <>
                <Card
                  flush
                  title={`Branches (${branches.length})`}
                  actions={
                    <ButtonLink href={`/admin/branches/new?dealer=${dealer.id}`} icon="plus" size="sm">
                      Add branch
                    </ButtonLink>
                  }
                >
                  <DataTable
                    columns={branchColumns}
                    rows={branches}
                    emptyText="This dealer has no branches yet."
                    initialPageSize={10}
                    deleteAction={deleteBranchesAction}
                    deleteLabel="branches"
                    bulkActions={[
                      { label: "Activate", icon: "check", variant: "success", action: setBranchesActiveAction.bind(null, true) },
                      { label: "Deactivate", icon: "lock", action: setBranchesActiveAction.bind(null, false), confirm: "Deactivate {n} branch(es)? Their users will no longer be able to log in." },
                    ]}
                  />
                </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
