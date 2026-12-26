import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { RECEIVING_DEALER_AUTOFILL, transferSections } from "@/server/modules/vehicles";
import { transferAction } from "@/server/modules/vehicles.actions";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Other dealer sale" };

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("otherDealerSale");
  const { id } = await params;
  const v = ensureVisible(user, await getStore().get("vehicles", id));
  return (
    <>
      <PageHeader title="Other dealer sale" back={{ href: `/vehicles/${v.id}`, label: v.chassisNo }} description="Record a stock vehicle sold to another (sub) dealer." />
      <div className="stack">
        <Card title="Vehicle">
          <Details
            items={[
              { label: "Chassis no.", value: v.chassisNo },
              { label: "Model", value: v.modelDescription },
              { label: "Billing date", value: v.billingDate, type: "date" },
              { label: "Status", value: v.status, type: "badge" },
            ]}
          />
        </Card>
        {v.status !== "STOCK" ? (
          <Notice kind="warn">Only a vehicle in STOCK can be sold to another dealer.</Notice>
        ) : (
          <Card title="Receiving dealer">
            <EntityForm
              sections={transferSections}
              defaults={{ dealerSaleDate: todayIST(), remark: v.remark }}
              autofill={RECEIVING_DEALER_AUTOFILL}
              action={transferAction.bind(null, v.id)}
              submitLabel="Save other dealer sale"
              cancelHref={`/vehicles/${v.id}`}
            />
          </Card>
        )}
      </div>
    </>
  );
}
