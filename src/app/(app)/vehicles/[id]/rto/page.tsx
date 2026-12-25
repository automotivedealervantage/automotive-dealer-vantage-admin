import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions } from "@/server/common";
import { rtoSections, serviceBranchChoice } from "@/server/modules/vehicles";
import { rtoUpdateAction } from "@/server/modules/vehicles.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "RTO update" };

export default async function RtoPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("vehicles");
  const { id } = await params;
  const v = ensureVisible(user, await getStore().get("vehicles", id));
  const [customerTypes, names, serviceBranch] = await Promise.all([customerTypeOptions(user), nameMaps(), serviceBranchChoice(v)]);
  const blocked = v.status === "OTHER DEALER SOLD";
  return (
    <>
      <PageHeader title={v.status === "SOLD" ? "Edit RTO details" : "RTO update (retail sale)"} back={{ href: `/vehicles/${v.id}`, label: v.chassisNo }} />
      <div className="stack">
        <Card title="Vehicle">
          <Details
            items={[
              { label: "Chassis no.", value: v.chassisNo },
              { label: "Engine no.", value: v.engineNo },
              { label: "Model", value: v.modelDescription },
              { label: "Billing date", value: v.billingDate, type: "date" },
              { label: "Status", value: v.status, type: "badge" },
              { label: "Branch", value: names.branch.get(v.branchId) },
            ]}
          />
        </Card>
        {blocked ? (
          <Notice kind="warn">This vehicle was sold to another dealer, so an RTO update is not allowed.</Notice>
        ) : (
          <Card title="Customer & registration">
            <Notice kind="info">
              Saving marks the vehicle <b>SOLD</b> and adds it once to the <b>Service Tracker</b> of the selected service branch with sale date = registration date and services 1-6 (1-3 free, 4-6 paid).
            </Notice>
            <EntityForm
              sections={rtoSections}
              defaults={{ ...valuesFrom(rtoSections, v), salesBranchName: v.salesBranchName || names.branch.get(v.branchId) || "", serviceBranchId: serviceBranch.value, branchId: v.branchId }}
              dynamicOptions={{ customerType: customerTypes, serviceBranchId: serviceBranch.options }}
              action={rtoUpdateAction.bind(null, v.id)}
              submitLabel={v.status === "SOLD" ? "Save RTO details" : "Save & mark SOLD"}
              cancelHref={`/vehicles/${v.id}`}
            />
          </Card>
        )}
      </div>
    </>
  );
}
