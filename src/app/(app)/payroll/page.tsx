import type { Metadata } from "next";
import { ActionButton } from "@/components/ActionButton";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, Notice, PageHeader, Stats } from "@/components/ui";
import { monthName, weekdayNames, weeklyOffRuleOn } from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { payrollColumns, payrollView } from "@/server/modules/payroll";
import { finalizeSalaryAction } from "@/server/modules/payroll.actions";
import { attendanceSettingsOf } from "@/lib/attendance";

export const metadata: Metadata = { title: "Salary / Payroll" };

export default async function PayrollPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("payroll");
  const sp = await readSP(searchParams);
  const [view, scope] = await Promise.all([payrollView(user, sp), formScope(user)]);
  const { branch, month } = view;
  const complete = month < todayIST().slice(0, 7);
  const finalize = branch ? finalizeSalaryAction.bind(null, branch.id, month) : null;
  const settings = branch ? attendanceSettingsOf(branch) : null;
  const rule = settings ? weeklyOffRuleOn(settings.weeklyOff, `${month}-01`) : null;
  return (
    <>
      <PageHeader
        title="Salary / Payroll"
        description="Simple monthly salary: per day salary = monthly salary ÷ actual working days (calendar days − weekly offs); deduction days = leave + absent + half days × 0.5; weekly off is paid; no late-coming deduction. A slip can be finalised only when every working day is marked and approved."
        actions={
          branch ? (
            <ButtonLink href={`/api/export/payroll${queryString({ ...sp, branch: branch.id, month })}`} icon="download">
              Export to Excel
            </ButtonLink>
          ) : undefined
        }
      />
      <FilterBar action="/payroll" sp={sp} scopeMode={scope.mode} scope={scope.options} inputs={[{ name: "month", label: "Salary month", type: "month", value: month }]} />
      {view.problem ? (
        <Notice>{view.problem}</Notice>
      ) : (
        <>
          <Notice>
            {branch!.name} · {monthName(month)} · weekly off {rule ? weekdayNames(rule.days) : "not set (every day is a working day)"}
            {settings && settings.weeklyOff.length > 1 ? " (see the branch's weekly-off rules for changes during the month)" : ""}.{" "}
            {complete ? "Review the preview, resolve the rows that need attention, then finalise." : "This month is not over yet: the preview is for checking only; slips can be finalised after the month ends."}
          </Notice>
          <Stats items={view.stats} />
          <Card
            flush
            actions={
              complete && finalize && view.readyIds.length > 0 ? (
                <ActionButton
                  action={finalize.bind(null, view.readyIds)}
                  label={`Finalise all ready (${view.readyIds.length})`}
                  icon="lock"
                  variant="primary"
                  confirm={`Finalise ${view.readyIds.length} salary slip(s) for ${monthName(month)}? Final slips are locked and the attendance of the month can no longer be changed for them.`}
                />
              ) : undefined
            }
          >
            <DataTable
              columns={payrollColumns}
              rows={view.rows}
              bulkActions={complete && finalize ? [{ label: "Finalise selected", action: finalize, icon: "lock", confirm: `Finalise {n} selected salary slip(s) for ${monthName(month)}?` }] : []}
              emptyText="No employees in this branch for the month."
              initialPageSize={50}
            />
          </Card>
        </>
      )}
    </>
  );
}
