import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { canDelete } from "@/lib/permissions";
import { ButtonLink } from "@/components/ui";
import { EMPLOYEE_DEPARTMENTS, EMPLOYEE_DESIGNATIONS } from "@/lib/types";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { employeeColumnsFor, listEmployees } from "@/server/modules/employees";
import { deleteEmployeesAction } from "@/server/modules/employees.actions";

export const metadata: Metadata = { title: "Employees" };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("employees");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listEmployees(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Employees"
      description="Staff of each branch by department. Employee IDs are given automatically (first 4 letters of the name + running number) and are also the Employee login ID (attendance app). Job cards take the service advisor and technician from this list."
      path="/employees"
      sp={sp}
      exportKey="employees"
      newHref="/employees/new"
      newLabel="New employee"
      extraActions={
        <ButtonLink href="/uploads/employees" icon="upload">
          Bulk import
        </ButtonLink>
      }
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Name, code, mobile"
      selects={[
        { name: "department", label: "Department", options: [...EMPLOYEE_DEPARTMENTS] },
        { name: "designation", label: "Designation", options: [...EMPLOYEE_DESIGNATIONS] },
        { name: "status", label: "Status", options: ["Active", "Inactive"] },
        { name: "role", label: "Role", options: ["Employee", "Employee Manager"] },
        { name: "login", label: "Employee login", options: ["Login set", "Not set"] },
      ]}
      columns={employeeColumnsFor(user)}
      rows={rows}
      deleteAction={canDelete(user) ? deleteEmployeesAction : undefined}
      deleteLabel="employees"
      emptyText="No employees yet. Add the branch's service advisors and technicians."
    />
  );
}
