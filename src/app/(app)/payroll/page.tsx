import type { Metadata } from "next";
import { ActionButton } from "@/components/ActionButton";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, Notice, PageHeader, Stats } from "@/components/ui";
import { monthName, weekdayNames, weeklyOffRuleOn } from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { payrollColumns, payrollHistory, payrollView } from "@/server/modules/payroll";
import { finalizeSalaryAction, markSalaryPaidAction } from "@/server/modules/payroll.actions";
import { money } from "@/lib/format";
import { attendanceSettingsOf } from "@/lib/attendance";

export const metadata: Metadata = { title: "Salary / Payroll" };

export default async function PayrollPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("payroll");
  const sp = await readSP(searchParams);
  const [view, scope] = await Promise.all([payrollView(user, sp), formScope(user)]);
  const { branch, month } = view;
  const complete = month < todayIST().slice(0, 7);
  const finalize = branch ? finalizeSalaryAction.bind(null, branch.id, month) : null;
  const markPaid = branch ? markSalaryPaidAction.bind(null, branch.id, month) : null;
  const history = branch ? await payrollHistory(user, branch) : [];
  const settings = branch ? attendanceSettingsOf(branch) : null;
  const rule = settings ? weeklyOffRuleOn(settings.weeklyOff, `${month}-01`) : null;
  return (
    <>
      <PageHeader
        title="Salary / Payroll"
        description="Simple monthly salary: per day salary = monthly salary ÷ actual working days (calendar days − weekly offs); deduction days = leave + absent + half days × 0.5; weekly off is paid, and work on a weekly off is paid on top; incentives are added and the month's advances taken off; no late-coming deduction. A slip can be finalised only when every working day is marked and approved."
        actions={
          branch ? (
            <>
            {canAccess(user, "payrollEntries") && (
              <ButtonLink href={`/payroll/entries${queryString({ dealer: branch.dealerId, branch: branch.id, month })}`} icon="rupee">
                Advance &amp; Incentive
              </ButtonLink>
            )}
            <ButtonLink href={`/api/export/payroll${queryString({ ...sp, branch: branch.id, month })}`} icon="download">
              Export to Excel
            </ButtonLink>
            </>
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
              bulkActions={[
                ...(complete && finalize ? [{ label: "Finalise selected", action: finalize, icon: "lock", confirm: `Finalise {n} selected salary slip(s) for ${monthName(month)}?` }] : []),
                ...(markPaid && (view.unpaidIds?.length ?? 0) > 0
                  ? [{ label: "Mark selected as paid", action: markPaid, icon: "check", confirm: `Mark the final salary of {n} selected employee(s) for ${monthName(month)} as paid today by bank transfer? Open a slip to set another date, mode or reference.` }]
                  : []),
              ]}
              emptyText="No employees in this branch for the month."
              initialPageSize={50}
            />
          </Card>
          {history.length > 0 && (
            <Card title="Payroll history" description={`${branch!.name}: final salary slips by month. Choose a month above to open it.`} flush>
              <DataTable
                columns={[
                  { key: "monthLabel", label: "Salary month", link: true },
                  { key: "slips", label: "Final slips", type: "number" },
                  { key: "net", label: "Total net salary", type: "money" },
                  { key: "paid", label: "Paid" },
                  { key: "unpaidNet", label: "Not paid yet", type: "money" },
                  { key: "lastFinalized", label: "Last finalised", type: "timestamp" },
                ]}
                rows={history.map((h) => ({
                  id: h.month,
                  href: `/payroll${queryString({ ...sp, branch: branch!.id, month: h.month })}`,
                  monthLabel: monthName(h.month),
                  slips: h.slips,
                  net: h.net,
                  paid: `${h.paid} / ${h.slips}`,
                  unpaidNet: h.unpaidNet,
                  lastFinalized: h.lastFinalized,
                }))}
                emptyText="No final payroll yet."
              />
              <p className="text-mute" style={{ padding: "8px 14px", margin: 0 }}>
                Total net of the listed months: {money(history.reduce((a, h) => a + h.net, 0))}
              </p>
            </Card>
          )}
        </>
      )}
    </>
  );
}
