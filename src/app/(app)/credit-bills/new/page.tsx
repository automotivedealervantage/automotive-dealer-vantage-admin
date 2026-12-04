import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, formScope } from "@/server/common";
import { creditBillSections } from "@/server/modules/finance";
import { createCreditBillAction } from "@/server/modules/finance.actions";

export const metadata: Metadata = { title: "New credit bill" };

export default async function NewCreditBillPage() {
  const user = await requireModule("creditBills");
  const [scope, customerTypes] = await Promise.all([formScope(user), customerTypeOptions(user)]);
  return (
    <>
      <PageHeader title="New credit bill" back={{ href: "/credit-bills", label: "Credit Bills" }} description="Payments are recorded on the bill page after saving." />
      <Card>
        <EntityForm sections={creditBillSections} scope={scope} dynamicOptions={{ customerType: customerTypes }} defaults={{ invoiceDate: todayIST() }} action={createCreditBillAction} submitLabel="Create credit bill" cancelHref="/credit-bills" />
      </Card>
    </>
  );
}
