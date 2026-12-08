import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { Notice } from "@/components/ui";
import { canDelete } from "@/lib/permissions";
import { EMPLOYEE_DESIGNATIONS } from "@/lib/types";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { employeeColumns, listEmployees } from "@/server/modules/employees";
import { deleteEmployeesAction } from "@/server/modules/employees.actions";

export const metadata: Metadata = { title: "Employees" };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("employees");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listEmployees(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Employees"
      description="Workshop staff of each branch. Job cards take the service advisor and technician from this list."
      path="/employees"
      sp={sp}
      exportKey="employees"
      newHref="/employees/new"
      newLabel="New employee"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Name, code, mobile"
      selects={[
        { name: "designation", label: "Designation", options: [...EMPLOYEE_DESIGNATIONS] },
        { name: "status", label: "Status", options: ["Active", "Inactive"] },
      ]}
      before={sp.saved ? <Notice kind="success">Employee saved.</Notice> : undefined}
      columns={employeeColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteEmployeesAction : undefined}
      deleteLabel="employees"
      emptyText="No employees yet. Add the branch's service advisors and technicians."
    />
  );
}
