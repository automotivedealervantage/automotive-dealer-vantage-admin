import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { FilterBar } from "@/components/FilterBar";
import { Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { customerTypeColumns, customerTypeSections, listCustomerTypes } from "@/server/modules/admin";
import { createCustomerTypeAction, deleteCustomerTypesAction } from "@/server/modules/admin.actions";

export const metadata: Metadata = { title: "Customer types" };

export default async function CustomerTypesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("adminSetup");
  const sp = await readSP(searchParams);
  const [rows, scope] = await Promise.all([listCustomerTypes(user, sp), formScope(user)]);
  return (
    <>
      <PageHeader title="Customer types" description="Customer types are set per branch and appear in vehicle, TAT, accident, credit bill and motor/chassis forms." />
      <div className="stack">
        <Card title="Add customer type">
          <EntityForm sections={customerTypeSections} scope={scope} action={createCustomerTypeAction} submitLabel="Add customer type" />
        </Card>
        <Card flush>
          <FilterBar action="/admin/customer-types" sp={sp} scopeMode="super" scope={scope.options} search="Customer type" />
          <DataTable columns={customerTypeColumns} rows={rows} deleteAction={deleteCustomerTypesAction} deleteLabel="customer types" />
        </Card>
      </div>
    </>
  );
}
