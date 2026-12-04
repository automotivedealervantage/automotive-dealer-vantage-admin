import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { canDelete } from "@/lib/permissions";
import { BILL_TYPES } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { CREDIT_STATUSES, creditBillColumns, listCreditBills } from "@/server/modules/finance";
import { deleteCreditBillsAction } from "@/server/modules/finance.actions";

export const metadata: Metadata = { title: "Credit Bills" };

export default async function CreditBillsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("creditBills");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listCreditBills(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Credit Bills"
      description="Workshop bills given on credit. Record each Cash or UPI payment; a bill is Credited when payments reach the bill amount."
      path="/credit-bills"
      sp={sp}
      exportKey="credit-bills"
      newHref="/credit-bills/new"
      newLabel="New credit bill"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Invoice no., customer, remarks"
      date="Invoice date"
      selects={[
        { name: "status", label: "Status", options: CREDIT_STATUSES },
        { name: "billType", label: "Bill type", options: BILL_TYPES },
      ]}
      columns={creditBillColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteCreditBillsAction : undefined}
      deleteLabel="credit bills (with their payments)"
    />
  );
}
