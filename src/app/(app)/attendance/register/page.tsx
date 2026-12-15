import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalendarLegend, EmployeeCalendar, MonthNav, MonthSheet, TeamCalendar } from "@/components/attendance/AttendanceCalendar";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, Empty, PageHeader, Stats, Tabs } from "@/components/ui";
import { LOCATION_FILTERS, monthName, TIMING_FILTERS } from "@/lib/attendance";
import { addDays, formatDate, todayIST } from "@/lib/dates";
import { canAccess } from "@/lib/permissions";
import { EMPLOYEE_DEPARTMENTS } from "@/lib/types";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { dayRegister, employeeMonth, employeeMonthColumns, monthColumns, monthParam, monthRegister, monthSheet, registerColumns, sheetTotal } from "@/server/modules/attendance";

export const metadata: Metadata = { title: "Attendance Register" };

const STATES = ["Present", "Punched in", "Missing punch out", "Half Day", "Leave", "Absent", "Weekly Off", "Not marked", "Rejected", "Pending approval"];
const VIEWS = ["calendar", "sheet", "month", "employee"] as const;
const PATH = "/attendance/register";

export default async function AttendanceRegisterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("attendance");
  const sp = await readSP(searchParams);
  const view = VIEWS.find((v) => v === sp.view) ?? "day";
  const scope = await formScope(user);
  const manage = canAccess(user, "attendanceManage");
  const exportBtn = (key: string) => (
    <ButtonLink href={`/api/export/${key}${queryString(sp)}`} icon="download">
      Export to Excel
    </ButtonLink>
  );
  // dealer, branch, department and search stay when changing the view
  const keep = { dealer: sp.dealer, branch: sp.branch, department: sp.department, q: sp.q };
  const monthOf = sp.month ?? sp.date?.slice(0, 7);
  const tab = (v: string) => `${PATH}${queryString({ ...keep, view: v, month: monthOf })}`;
  const tabs = (
    <Tabs
      active={view === "employee" ? "calendar" : view}
      items={[
        { key: "day", label: "Day", href: `${PATH}${queryString(keep)}` },
        { key: "calendar", label: "Calendar", href: tab("calendar") },
        { key: "sheet", label: "Month sheet", href: tab("sheet") },
        { key: "month", label: "Month summary", href: tab("month") },
      ]}
    />
  );
  const stateSelect = { name: "state", label: "Status", options: STATES };
  const moreSelects = [
    { name: "gps", label: "Location", options: [...LOCATION_FILTERS] },
    { name: "timing", label: "Late / early / missing", options: [...TIMING_FILTERS] },
  ];
  const departments = { name: "department", label: "Department", options: [...EMPLOYEE_DEPARTMENTS] };

  if (view === "employee") {
    const month = monthParam(sp);
    const data = await employeeMonth(user, sp.employee ?? "", month, sp);
    if (!data) notFound();
    const e = data.employee;
    const n = (s: Parameters<typeof sheetTotal>[1]) => String(sheetTotal(data, s));
    const noLocation = data.days.filter((d) => d.location === "missing").length;
    return (
      <>
        <PageHeader
          title={`${e.name} (${e.employeeCode})`}
          description={`${e.designation}${e.department ? ` · ${e.department}` : ""} · ${monthName(month)}`}
          back={{ href: `${PATH}?view=calendar&month=${month}`, label: "Team calendar" }}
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
        <Stats
          items={[
            { label: "Present", value: n("Present"), tone: "green" },
            { label: "Half day", value: n("Half Day"), tone: "orange" },
            { label: "Leave", value: n("Leave"), tone: "purple" },
            { label: "Absent", value: n("Absent"), tone: "red" },
            { label: "Weekly off", value: n("Weekly Off"), tone: "blue", sub: "whole month" },
            { label: "Not marked", value: n("Not marked"), tone: "gray" },
            ...(noLocation ? [{ label: "Location not shared", value: String(noLocation), tone: "red" as const }] : []),
          ]}
        />
        <Card>
          <MonthNav month={month} href={(m) => `${PATH}${queryString({ view: "employee", employee: e.id, month: m, state: sp.state, gps: sp.gps, timing: sp.timing })}`} />
          <EmployeeCalendar month={month} days={data.days} filter={sp.state} />
          <CalendarLegend />
        </Card>
        <FilterBar
          action={PATH}
          sp={sp}
          scopeMode="branch"
          scope={scope.options}
          inputs={[{ name: "month", label: "Month", type: "month", value: month }]}
          selects={[stateSelect, ...moreSelects]}
          hidden={{ view: "employee", employee: e.id }}
        />
        <Card title="Day by day" description="Open a date to see its details." flush>
          <DataTable columns={employeeMonthColumns} rows={data.rows} emptyText="No days match these filters." initialPageSize={50} />
        </Card>
      </>
    );
  }

  if (view === "calendar" || view === "sheet") {
    const { rows, month } = await monthSheet(user, sp);
    const sheet = view === "sheet";
    return (
      <>
        <PageHeader
          title="Attendance Register"
          description={sheet ? "Every employee and every date of the month. Select a letter to open that day." : "The team's attendance on each date. Select a date to open its register."}
          actions={exportBtn("attendance-sheet")}
        />
        {tabs}
        <FilterBar
          action={PATH}
          sp={sp}
          scopeMode={scope.mode}
          scope={scope.options}
          search="Name, Employee ID, mobile"
          inputs={[{ name: "month", label: "Month", type: "month", value: month }]}
          selects={[departments, stateSelect]}
          hidden={{ view }}
        />
        <Card>
          <MonthNav month={month} href={(m) => `${PATH}${queryString({ ...keep, state: sp.state, view, month: m })}`}>
            <span className="text-mute">
              {rows.length} {rows.length === 1 ? "employee" : "employees"}
            </span>
          </MonthNav>
          {rows.length === 0 ? (
            <Empty title="No employees found">Change the filters, or add employees first.</Empty>
          ) : sheet ? (
            <MonthSheet rows={rows} month={month} filter={sp.state} />
          ) : (
            <TeamCalendar month={month} rows={rows} filter={sp.state} dayHref={(d) => `${PATH}${queryString({ ...keep, state: sp.state, date: d })}`} />
          )}
          <CalendarLegend />
        </Card>
      </>
    );
  }

  if (view === "month") {
    const { rows, month } = await monthRegister(user, sp);
    return (
      <>
        <PageHeader title="Attendance Register" description={`Totals for ${monthName(month)}, up to today. Open an employee for their calendar.`} actions={exportBtn("attendance-month")} />
        {tabs}
        <FilterBar
          action={PATH}
          sp={sp}
          scopeMode={scope.mode}
          scope={scope.options}
          search="Name, Employee ID, mobile"
          inputs={[{ name: "month", label: "Month", type: "month", value: month }]}
          selects={[departments]}
          hidden={{ view: "month" }}
        />
        <Card flush>
          <DataTable columns={monthColumns} rows={rows} emptyText="No employees." initialPageSize={50} />
        </Card>
      </>
    );
  }

  const { rows, stats, date } = await dayRegister(user, sp);
  const today = todayIST();
  const dayLink = (d: string) => `${PATH}${queryString({ ...sp, view: undefined, month: undefined, date: d })}`;
  return (
    <>
      <PageHeader
        title="Attendance Register"
        description={`${formatDate(date)}${date === today ? " (today)" : ""}. Every active employee is listed.`}
        actions={
          <>
            {exportBtn("attendance-day")}
            {manage && date <= today && (
              <ButtonLink href={`/attendance/new?date=${date}`} icon="plus" variant="primary">
                Manual attendance
              </ButtonLink>
            )}
          </>
        }
      />
      {tabs}
      <FilterBar
        action={PATH}
        sp={sp}
        scopeMode={scope.mode}
        scope={scope.options}
        search="Name, Employee ID, mobile"
        inputs={[{ name: "date", label: "Date", type: "date", value: date }]}
        selects={[departments, stateSelect, ...moreSelects]}
      />
      <Stats items={stats} />
      <Card
        title={formatDate(date)}
        actions={
          <div style={{ display: "flex", gap: 8 }}>
            <ButtonLink href={dayLink(addDays(date, -1))} size="sm">
              Previous day
            </ButtonLink>
            {date !== today && (
              <ButtonLink href={dayLink(today)} size="sm">
                Today
              </ButtonLink>
            )}
            {date < today && (
              <ButtonLink href={dayLink(addDays(date, 1))} size="sm">
                Next day
              </ButtonLink>
            )}
          </div>
        }
        flush
      >
        <DataTable columns={registerColumns} rows={rows} emptyText="No employees match." initialPageSize={50} />
      </Card>
    </>
  );
}
