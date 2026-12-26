import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listSales, SALE_STAGES, saleColumns } from "@/server/modules/vehicleBilling";

export const metadata: Metadata = { title: "Vehicle Billing" };

export default async function VehicleBillingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleBilling");
  const sp = await readSP(searchParams);
  const [{ rows, all }, scope] = await Promise.all([listSales(user, sp), formScope(user)]);
  const n = (stage: string) => String(all.filter((s) => (stage === "Invoiced" ? s.status === "Invoiced" : s.status === "In Progress")).length);
  return (
    <ListLayout
      title="Vehicle Billing"
      description="Stock vehicle sale in three steps: 1 RTO (customer details), 2 Finance & Insurance, 3 Tax Invoice (RTO and insurance details; the vehicle becomes SOLD and goes to Service Tracker)."
      path="/vehicle-billing"
      sp={sp}
      newHref="/vehicle-billing/new"
      newLabel="New billing"
      extraActions={
        <ButtonLink href="/vehicle-billing/masters" icon="gear">
          Billing Masters
        </ButtonLink>
      }
      stats={[
        { label: "In progress", value: n("In Progress"), tone: "orange", href: "/vehicle-billing?stage=Step%201%20of%203%20done" },
        { label: "Invoiced", value: n("Invoiced"), tone: "green", href: "/vehicle-billing?stage=Invoiced" },
      ]}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Invoice, chassis, engine, model, customer, mobile, financier, registration"
      date="Invoice date"
      selects={[{ name: "stage", label: "Step", options: SALE_STAGES }]}
      columns={saleColumns}
      rows={rows}
      emptyText="No vehicle billing yet. Start one with New billing."
    />
  );
}
