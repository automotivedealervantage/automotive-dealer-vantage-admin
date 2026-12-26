import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { ButtonLink, Card, PageHeader, SavedNotice } from "@/components/ui";
import { monthName, nextMonth, prevMonth } from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import type { Column } from "@/lib/table";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { ALL, incentiveSchemes, schemeSections } from "@/server/modules/payroll";
import { saveSchemeAction } from "@/server/modules/payroll.actions";
import { getStore } from "@/server/store";
import { DealerPicker } from "../../vehicle-billing/masters/DealerPicker";

export const metadata: Metadata = { title: "Incentive Schemes" };

const columns: Column[] = [
  { key: "name", label: "Scheme", link: true },
  { key: "minAttendance", label: "Attendance needed (%)", type: "number" },
  { key: "amount", label: "Incentive", type: "money" },
  { key: "branch", label: "Branch" },
  { key: "department", label: "Department" },
  { key: "from", label: "From" },
  { key: "to", label: "Last month" },
  { key: "status", label: "Status", type: "badge" },
];

/** The dealer's incentive schemes: added to the salary on their own when an employee's attendance qualifies. */
export default async function SchemesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("incentiveSchemes");
  if (user.role === "BRANCH") notFound();
  const sp = await readSP(searchParams);
  const store = getStore();
  const dealerId = user.role === "DEALER" ? (user.dealerId ?? "") : (sp.dealer ?? "");
  const header = (
    <PageHeader
      title="Incentive Schemes"
      description="The incentive is added to the salary of every employee of the branch and department whose attendance of the month reaches the limit. A change counts for every salary that is not finalised yet."
      back={{ href: "/payroll", label: "Salary / Payroll" }}
    />
  );
  if (!dealerId) {
    const dealers = (await store.list("dealers")).sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        {header}
        <DealerPicker dealers={dealers} value="" path="/payroll/schemes" />
      </>
    );
  }
  const [list, branches] = await Promise.all([incentiveSchemes(dealerId), store.list("branches", { dealerId })]);
  const editing = sp.id ? list.find((s) => s.id === sp.id) : undefined;
  if (sp.id && !editing) notFound();
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const now = todayIST().slice(0, 7);
  const months = [prevMonth(now), now];
  while (months.length < 14) months.push(nextMonth(months[months.length - 1]));
  // an older month of the scheme being changed stays in the list under its name
  const monthOptions = [...new Set([...months, editing?.fromMonth ?? "", editing?.toMonth ?? ""])].filter(Boolean).sort().map((m) => ({ value: m, label: monthName(m) }));
  const base = `/payroll/schemes?dealer=${dealerId}`;
  return (
    <>
      {header}
      <SavedNotice sp={sp} />
      <div className="stack">
        <Card title={editing ? `Edit ${editing.name}` : "New scheme"} actions={editing && <ButtonLink href={base}>Add new instead</ButtonLink>}>
          <EntityForm
            key={editing?.id ?? "new"}
            sections={schemeSections}
            defaults={
              editing
                ? { name: editing.name, minAttendance: String(editing.minAttendance), amount: String(editing.amount), forBranchId: editing.forBranchId || ALL, department: editing.department || ALL, fromMonth: editing.fromMonth, toMonth: editing.toMonth }
                : { minAttendance: "100", forBranchId: ALL, department: ALL, fromMonth: now }
            }
            dynamicOptions={{
              forBranchId: [{ value: ALL, label: "All branches" }, ...branches.filter((b) => b.active || b.id === editing?.forBranchId).sort((a, b) => a.name.localeCompare(b.name)).map((b) => ({ value: b.id, label: `${b.name} (${b.code})` }))],
              fromMonth: monthOptions,
              toMonth: monthOptions,
            }}
            action={saveSchemeAction.bind(null, dealerId, editing?.id ?? "")}
            submitLabel={editing ? "Save changes" : "Add scheme"}
          />
        </Card>
        <Card title={`Schemes (${list.length})`} flush>
          <DataTable
            columns={columns}
            rows={list.map((s) => ({
              id: s.id,
              href: `${base}&id=${s.id}`,
              name: s.name,
              minAttendance: s.minAttendance,
              amount: s.amount,
              branch: s.forBranchId ? (branchName.get(s.forBranchId) ?? "—") : "All branches",
              department: s.department || "All departments",
              from: monthName(s.fromMonth),
              to: s.toMonth ? monthName(s.toMonth) : "No end",
              status: s.toMonth && s.toMonth < now ? "Ended" : s.fromMonth > now ? "Upcoming" : "Active",
            }))}
            emptyTitle="No incentive scheme yet"
            emptyText="Add one, e.g. 100% Attendance."
          />
        </Card>
      </div>
    </>
  );
}
