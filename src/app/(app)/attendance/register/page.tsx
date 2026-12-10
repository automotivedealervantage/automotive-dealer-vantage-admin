import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, PageHeader, Stats, Tabs } from "@/components/ui";
import { monthName } from "@/lib/attendance";
import { formatDate, todayIST } from "@/lib/dates";
import { canAccess } from "@/lib/permissions";
import { EMPLOYEE_DEPARTMENTS } from "@/lib/types";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { dayRegister, employeeMonth, employeeMonthColumns, monthColumns, monthParam, monthRegister, registerColumns } from "@/server/modules/attendance";

export const metadata: Metadata = { title: "Attendance Register" };

const STATES = ["Present", "Punched in", "Missing punch out", "Half Day", "Leave", "Absent", "Weekly Off", "Not marked", "Rejected", "Pending approval"];

export default async function AttendanceRegisterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("attendance");
  const sp = await readSP(searchParams);
  const view = sp.view === "month" || sp.view === "employee" ? sp.view : "day";
  const scope = await formScope(user);
  const manage = canAccess(user, "attendanceManage");
  const exportBtn = (key: string) => (
    <ButtonLink href={`/api/export/${key}${queryString(sp)}`} icon="download">
      Export to Excel
    </ButtonLink>
  );
  const tabs = (
    <Tabs
      active={view === "employee" ? "month" : view}
      items={[
        { key: "day", label: "Day register", href: "/attendance/register" },
        { key: "month", label: "Month summary", href: `/attendance/register?view=month${sp.month ? `&month=${sp.month}` : ""}` },
      ]}
    />
  );

  if (view === "employee") {
    const month = monthParam(sp);
    const data = await employeeMonth(user, sp.employee ?? "", month);
    if (!data) notFound();
    const e = data.employee;
    return (
      <>
        <PageHeader
          title={`${e.name} (${e.employeeCode}) – ${monthName(month)}`}
          description={`${e.designation}${e.department ? ` · ${e.department}` : ""}. Every date up to today; open a date to see it or enter attendance.`}
          back={{ href: `/attendance/register?view=month&month=${month}`, label: "Month summary" }}
          actions={
            <>
              {exportBtn("attendance-employee")}
              {manage && (
                <ButtonLink href={`/attendance/new?employee=${e.id}`} icon="plus" variant="primary">
                  Manual attendance
                </ButtonLink>
              )}
            </>
          }
        />
        <FilterBar action="/attendance/register" sp={sp} scopeMode="branch" scope={scope.options} inputs={[{ name: "month", label: "Month", type: "month", value: month }]} hidden={{ view: "employee", employee: e.id }} />
        <Card flush>
          <DataTable columns={employeeMonthColumns} rows={data.rows} emptyText="No dates yet in this month." initialPageSize={50} />
        </Card>
      </>
    );
  }

  if (view === "month") {
    const { rows, month } = await monthRegister(user, sp);
    return (
      <>
        <PageHeader title="Attendance Register" description={`Month summary for ${monthName(month)} (dates up to today). Open an employee for the day-by-day view.`} actions={exportBtn("attendance-month")} />
        {tabs}
        <FilterBar
          action="/attendance/register"
          sp={sp}
          scopeMode={scope.mode}
          scope={scope.options}
          search="Name, Employee ID, mobile"
          inputs={[{ name: "month", label: "Month", type: "month", value: month }]}
          selects={[{ name: "department", label: "Department", options: [...EMPLOYEE_DEPARTMENTS] }]}
          hidden={{ view: "month" }}
        />
        <Card flush>
          <DataTable columns={monthColumns} rows={rows} emptyText="No employees." initialPageSize={50} />
        </Card>
      </>
    );
  }

  const { rows, stats, date } = await dayRegister(user, sp);
  return (
    <>
      <PageHeader
        title="Attendance Register"
        description={`Attendance of ${formatDate(date)}${date === todayIST() ? " (today)" : ""}. Every active employee is listed.`}
        actions={
          <>
            {exportBtn("attendance-day")}
            {manage && (
              <ButtonLink href={`/attendance/new?date=${date}`} icon="plus" variant="primary">
                Manual attendance
              </ButtonLink>
            )}
          </>
        }
      />
      {tabs}
      <FilterBar
        action="/attendance/register"
        sp={sp}
        scopeMode={scope.mode}
        scope={scope.options}
        search="Name, Employee ID, mobile"
        inputs={[{ name: "date", label: "Date", type: "date", value: date }]}
        selects={[
          { name: "department", label: "Department", options: [...EMPLOYEE_DEPARTMENTS] },
          { name: "state", label: "Status", options: STATES },
        ]}
      />
      <Stats items={stats} />
      <Card flush>
        <DataTable columns={registerColumns} rows={rows} emptyText="No employees match." initialPageSize={50} />
      </Card>
    </>
  );
}
