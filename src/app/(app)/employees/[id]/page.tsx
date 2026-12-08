import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Badge, Card, PageHeader } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { employeeSections } from "@/server/modules/employees";
import { updateEmployeeAction } from "@/server/modules/employees.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Employee" };

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("employees");
  const { id } = await params;
  const e = ensureVisible(user, await getStore().get("employees", id));
  const names = await nameMaps();
  return (
    <>
      <PageHeader
        title={e.name}
        description={
          <>
            {e.designation} · <Badge value={e.active ? "Active" : "Inactive"} /> · {names.branch.get(e.branchId)} ({names.dealer.get(e.dealerId)})
          </>
        }
        back={{ href: "/employees", label: "Employees" }}
      />
      <Card title="Edit employee">
        <EntityForm
          sections={employeeSections}
          defaults={{ ...valuesFrom(employeeSections, e), active: e.active ? "Active" : "Inactive", branchId: e.branchId }}
          action={updateEmployeeAction.bind(null, e.id)}
          submitLabel="Save employee"
          cancelHref="/employees"
        />
      </Card>
    </>
  );
}
