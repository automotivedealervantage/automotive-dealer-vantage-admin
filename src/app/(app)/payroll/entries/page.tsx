import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { FilterBar } from "@/components/FilterBar";
import { Card, Notice, PageHeader, Stats } from "@/components/ui";
import { monthName } from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope, loadScoped, readSP } from "@/server/common";
import { monthParam } from "@/server/modules/attendance";
import { listSalaryEntries, SALARY_ENTRY_KINDS, salaryEntryColumns, salaryEntrySections } from "@/server/modules/payroll";
import { cancelSalaryEntriesAction, saveSalaryEntryAction } from "@/server/modules/payroll.actions";
import { nameMaps } from "@/server/scope";

export const metadata: Metadata = { title: "Advance & Incentive" };

export default async function SalaryEntriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("payrollEntries");
  const sp = await readSP(searchParams);
  const month = monthParam(sp);
  // Super Admin first picks a dealer: the employee list would hold every dealer's employees
  const choose = user.role === "SUPER_ADMIN" && !sp.dealer;
  const [{ rows, stats }, scope, employees, names] = await Promise.all([listSalaryEntries(user, sp, month), formScope(user), choose ? [] : loadScoped(user, "employees", sp).then((r) => r.rows), nameMaps()]);
  const options = employees
    .filter((e) => e.active && e.employeeCode && e.id !== user.managerEmployeeId)
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode, "en-IN", { numeric: true }))
    .map((e) => ({ value: e.id, label: `${e.employeeCode} - ${e.name}${user.role === "BRANCH" ? "" : ` (${names.branch.get(e.branchId) ?? "—"})`}` }));
  return (
    <>
      <PageHeader
        title="Advance & Incentive"
        description="An advance is taken off, and an incentive added to, the salary of the month of its date. Both can be entered until that month's slip is finalised."
        back={{ href: "/payroll", label: "Salary / Payroll" }}
      />
      <FilterBar action="/payroll/entries" sp={sp} scopeMode={scope.mode} scope={scope.options} inputs={[{ name: "month", label: "Salary month", type: "month", value: month }]} selects={[{ name: "kind", label: "Type", options: SALARY_ENTRY_KINDS }]} />
      <div className="stack">
        <Card title="New entry">
          {choose ? (
            <Notice>Select the dealer above and Apply to enter an advance or incentive.</Notice>
          ) : (
            <EntityForm sections={salaryEntrySections} defaults={{ kind: "Advance", date: todayIST() }} dynamicOptions={{ employeeId: options }} action={saveSalaryEntryAction} submitLabel="Save entry" clearOnSuccess={["employeeId", "amount", "note"]} />
          )}
        </Card>
        <Stats items={stats} />
        <Card title={monthName(month)} flush>
          <DataTable
            columns={salaryEntryColumns}
            rows={rows}
            bulkActions={[{ label: "Cancel selected", action: cancelSalaryEntriesAction, icon: "x", confirm: "Cancel {n} selected entry(s)? They stay in the list but no longer count in the salary." }]}
            emptyText="No advance or incentive in this month."
          />
        </Card>
      </div>
    </>
  );
}
