import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { ButtonLink, Card, Details, Notice, PageHeader, SavedNotice } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { branchColumns, dealerSections, listBranches, salesModelSections } from "@/server/modules/admin";
import { deleteBranchesAction, saveSalesModelAction, setBranchesActiveAction, updateDealerAction } from "@/server/modules/admin.actions";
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
  // central Sales / branch-wise Service model
  const activeBranches = (await getStore().list("branches", { dealerId: dealer.id })).filter((b) => b.active).sort((a, b) => a.name.localeCompare(b.name));
  const modelOn = !!dealer.salesModelActive && !!dealer.centralSalesBranchId;
  const modelDefaults: Record<string, string> = { salesModel: modelOn ? "central" : "branch", centralSalesBranchId: modelOn ? dealer.centralSalesBranchId ?? "" : "" };
  for (const b of activeBranches) modelDefaults[`svc_${b.id}`] = b.serviceEnabled === false ? "Disabled" : "Enabled";
  return (
    <>
      <PageHeader title={dealer.name} description={`Dealer ID ${dealer.code}`} back={{ href: "/admin/dealers", label: "Dealers" }} actions={<ButtonLink href={`/admin/access/${dealer.id}`} icon="lock">Module access</ButtonLink>} />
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
            key: "model",
            label: "Sales & service model",
            content: (
              <div className="stack">
                <Card title="Current access by branch" description={dealer.salesModelChangedAt ? `Last changed by ${dealer.salesModelChangedBy} on ${new Date(dealer.salesModelChangedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}.` : "Not changed yet: every branch has its own Sales and Service logins."} flush>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Branch</th>
                          <th>Sales login (PDI, Sales, RTO, Vehicle Master)</th>
                          <th>Service login</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeBranches.map((b) => (
                          <tr key={b.id}>
                            <td>
                              {b.name} ({b.code})
                            </td>
                            <td>{!modelOn ? "Sales" : b.id === dealer.centralSalesBranchId ? "Sales (central branch)" : "Service-only: the Sales password still signs in, with Service access"}</td>
                            <td>{b.serviceEnabled === false ? "Disabled (no workshop)" : "Enabled"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
                {activeBranches.length < 2 ? (
                  <Notice kind="info">This dealer has one active branch: it keeps its Sales and Service logins. The central Sales model is set up when a second branch is added.</Notice>
                ) : (
                  <Card title="Change the model" description="Applies from the next page the users open. No login, vehicle, job card, Service Tracker row or history is moved or deleted. Dealer-level logins can enter new vehicles (PDI) only for the central branch.">
                    <EntityForm sections={salesModelSections(activeBranches)} defaults={modelDefaults} action={saveSalesModelAction.bind(null, dealer.id)} submitLabel="Save model" />
                  </Card>
                )}
              </div>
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
