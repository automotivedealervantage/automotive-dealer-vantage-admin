import type { Metadata } from "next";
import { CalendarLegend, MonthNav, TeamCalendar } from "@/components/attendance/AttendanceCalendar";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, PageHeader, Stats } from "@/components/ui";
import { formatDate, todayIST } from "@/lib/dates";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { approvalColumns, dayRegister, monthParam, monthSheet, pendingApprovals, registerColumns } from "@/server/modules/attendance";
import { approveManyAttendanceAction } from "@/server/modules/attendance.actions";

export const metadata: Metadata = { title: "Attendance Dashboard" };

export default async function AttendanceDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("attendance");
  const sp = await readSP(searchParams);
  const today = todayIST();
  const scopeSp = { dealer: sp.dealer, branch: sp.branch };
  const [{ rows, stats }, pending, scope] = await Promise.all([dayRegister(user, { ...scopeSp, date: today }), pendingApprovals(user, scopeSp), formScope(user)]);
  const manage = canAccess(user, "attendanceManage");
  // Super Admin: the calendar of one dealer at a time, not of every dealer together
  const calendar = scope.mode !== "super" || sp.dealer ? await monthSheet(user, { ...scopeSp, month: sp.month }) : null;
  const month = monthParam(sp);
  return (
    <>
      <PageHeader
        title="Attendance Dashboard"
        description={`Today, ${formatDate(today)}. Employees punch in / out from the ADV Attendance app (/staff); missed punches are entered here as manual attendance.`}
        actions={
          <>
            {canAccess(user, "attendanceQr") && (
              <ButtonLink href="/attendance/qr" icon="grid">
                Branch QR screen
              </ButtonLink>
            )}
            <ButtonLink href="/attendance/register" icon="list">
              Attendance register
            </ButtonLink>
            {manage && (
              <ButtonLink href="/attendance/new" icon="plus" variant="primary">
                Manual attendance
              </ButtonLink>
            )}
          </>
        }
      />
      {scope.mode !== "branch" && <FilterBar action="/attendance" sp={sp} scopeMode={scope.mode} scope={scope.options} />}
      <Stats items={stats} />
      {calendar && calendar.rows.length > 0 && (
        <Card title="Month calendar" description="Employees of each status per date. Select a date to open its register.">
          <MonthNav month={month} href={(m) => `/attendance${queryString({ ...scopeSp, month: m })}`}>
            <ButtonLink href={`/attendance/register${queryString({ ...scopeSp, view: "sheet", month })}`} icon="grid" size="sm">
              Month sheet
            </ButtonLink>
          </MonthNav>
          <TeamCalendar month={month} rows={calendar.rows} dayHref={(d) => `/attendance/register${queryString({ ...scopeSp, date: d })}`} />
          <CalendarLegend />
        </Card>
      )}
      <Card title={`Pending approvals (${pending.length})`} description="Manual entries, corrections and app punches outside the branch rules (location not verified)." flush>
        <DataTable
          columns={approvalColumns}
          rows={pending}
          bulkActions={manage ? [{ label: "Approve selected", action: approveManyAttendanceAction, icon: "check", variant: "success", confirm: "Approve {n} selected attendance request(s)?" }] : []}
          emptyText="Nothing is waiting for approval."
          initialPageSize={10}
        />
      </Card>
      <Card title="Today's attendance" description="Every active employee is listed; a missing punch shows as Not marked (never assumed Present or Absent). Open a row to see its details or enter it manually." flush>
        <DataTable columns={registerColumns} rows={rows} emptyText="No active employees." initialPageSize={25} />
      </Card>
    </>
  );
}
