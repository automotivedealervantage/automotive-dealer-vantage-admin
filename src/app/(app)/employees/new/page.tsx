import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { canAccess, canGrantManager } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope } from "@/server/common";
import { canSeeSalary, employeeSections } from "@/server/modules/employees";
import { createEmployeeAction } from "@/server/modules/employees.actions";

export const metadata: Metadata = { title: "New employee" };

export default async function NewEmployeePage() {
  const user = await requireModule("employees");
  const scope = await formScope(user);
  const login = canAccess(user, "attendanceManage");
  const manager = canGrantManager(user);
  return (
    <>
      <PageHeader title="New employee" back={{ href: "/employees", label: "Employees" }} />
      <Card>
        <EntityForm
          sections={employeeSections("create", { salary: canSeeSalary(user), login, manager })}
          scope={scope}
          defaults={{ active: "Active", department: "Service", designation: "Technician", ...(login ? { appLogin: "Mobile number as password" } : {}), ...(manager ? { role: "Employee", managerPayroll: "Yes" } : {}) }}
          action={createEmployeeAction}
          submitLabel="Save employee"
          cancelHref="/employees"
        />
      </Card>
    </>
  );
}
