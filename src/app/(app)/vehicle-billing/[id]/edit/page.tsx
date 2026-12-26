import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { Card, Notice, PageHeader } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions } from "@/server/common";
import { serviceBranchChoice } from "@/server/modules/vehicles";
import { billingMasters, modifySections, nameOptions } from "@/server/modules/vehicleBilling";
import { modifyInvoicedSaleAction } from "@/server/modules/vehicleBilling.actions";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Modify bill" };

/** Changes a bill after its Tax Invoice (a bill in progress is changed in its own steps). */
export default async function ModifyBillPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("vehicleBilling");
  const { id } = await params;
  const s = ensureVisible(user, await getStore().get("vehicleSales", id));
  const back = `/vehicle-billing/${s.id}`;
  if (s.status !== "Invoiced" || !s.invoice || !s.finance) redirect(back);
  const vehicle = ensureVisible(user, await getStore().get("vehicles", s.vehicleId));
  const [masters, customerTypes, serviceBranch] = await Promise.all([billingMasters(s.dealerId), customerTypeOptions(user), serviceBranchChoice(vehicle)]);
  const names = (kind: "Financier" | "Insurance", current?: string) => nameOptions(masters.filter((m) => m.kind === kind), current);
  return (
    <>
      <PageHeader title={`Modify bill ${s.invoiceNo}`} description={`${s.chassisNo} · ${s.modelDescription}`} back={{ href: back, label: s.invoiceNo }} />
      <Card>
        <Notice kind="info">Customer, registration and insurance changes also go to the Vehicle Master and Service Tracker. The old values stay in the bill&apos;s History. Print the bill again after saving.</Notice>
        <EntityForm
          sections={modifySections}
          defaults={{
            ...valuesFrom(modifySections, s),
            rtoPrice: String(s.rto.price),
            financePrice: String(s.finance.price),
            price: String(s.invoice.price),
            received: String(s.invoice.received),
            serviceBranchId: serviceBranch.value,
            reason: "",
            branchId: s.branchId,
          }}
          dynamicOptions={{ customerType: customerTypes, financierName: names("Financier", s.financierName), insuranceCompany: names("Insurance", s.insuranceCompany), serviceBranchId: serviceBranch.options }}
          action={modifyInvoicedSaleAction.bind(null, s.id)}
          submitLabel="Save changes"
          cancelHref={back}
        />
      </Card>
    </>
  );
}
