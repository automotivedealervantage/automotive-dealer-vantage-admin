import { DataTable } from "@/components/DataTable";
import { BarList, ButtonLink, Card, Notice, PageHeader, Stats } from "@/components/ui";
import { monthName } from "@/lib/attendance";
import { formatDate } from "@/lib/dates";
import { canAccess, navFor, roleLabel, type SessionUser } from "@/lib/permissions";
import { approvalColumns } from "@/server/modules/attendance";
import { approveManyAttendanceAction } from "@/server/modules/attendance.actions";
import { employeeDashboard } from "@/server/modules/employeeDashboard";

/** EMPLOYEE MANAGER home page: the branch's employees, attendance and (with permission) payroll. */
export async function ManagerDashboard({ user }: { user: SessionUser }) {
  // attendance or employees is switched off for this dealer: only what is left
  if (!canAccess(user, "attendance") || !canAccess(user, "employees")) {
    const left = navFor(user).flatMap((g) => g.items).filter((i) => i.module !== "dashboard");
    return (
      <>
        <PageHeader title={`Welcome, ${user.displayName}`} description={`${roleLabel(user)} · ${user.dealerName ?? ""}`} />
        <Card title="Manage">
          {left.length === 0 ? (
            <Notice>No module is switched on for this login. Ask your dealer&apos;s Admin.</Notice>
          ) : (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              {left.map((i) => (
                <ButtonLink key={i.href} href={i.href}>
                  {i.label}
                </ButtonLink>
              ))}
            </div>
          )}
        </Card>
      </>
    );
  }
  const manage = canAccess(user, "attendanceManage");
  const d = await employeeDashboard(user);
  const payroll = canAccess(user, "payroll");
  return (
    <>
      <PageHeader
        title={`Welcome, ${user.displayName}`}
        description={`${roleLabel(user)} · ${user.dealerName ?? ""} · ${formatDate(d.today)}`}
        actions={
          <>
            <ButtonLink href="/employees/new" icon="plus">
              New employee
            </ButtonLink>
            {manage && (
              <ButtonLink href="/attendance/new" icon="plus" variant="primary">
                Manual attendance
              </ButtonLink>
            )}
          </>
        }
      />
      <Stats items={d.stats} />

      <div className="grid-2" style={{ marginBottom: 18 }}>
        <Card title="Needs your attention" description="Open an item to finish it.">
          {d.attention.length === 0 ? (
            <Notice kind="success">Everything is up to date.</Notice>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {d.attention.map((a) => (
                <div key={a.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <span>
                    <b>{a.count}</b> · {a.label}
                  </span>
                  <ButtonLink href={a.href} variant="ghost" size="sm">
                    Open
                  </ButtonLink>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Manage" description="Employees, attendance and salary of this branch.">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <ButtonLink href="/employees" icon="users">
              Employees
            </ButtonLink>
            <ButtonLink href="/attendance" icon="calendar">
              Today&apos;s attendance
            </ButtonLink>
            <ButtonLink href="/attendance/register" icon="list">
              Attendance register
            </ButtonLink>
            {manage && (
              <ButtonLink href="/attendance/approvals" icon="check">
                Approvals
              </ButtonLink>
            )}
            {canAccess(user, "attendanceQr") && (
              <ButtonLink href="/attendance/qr" icon="grid">
                Branch QR screen
              </ButtonLink>
            )}
            {payroll && (
              <ButtonLink href="/payroll" icon="rupee">
                Salary / Payroll
              </ButtonLink>
            )}
            <ButtonLink href="/api/export/employees" icon="download">
              Employee list (Excel)
            </ButtonLink>
            <ButtonLink href={`/api/export/attendance-month?month=${d.month}`} icon="download">
              Month attendance (Excel)
            </ButtonLink>
            {d.payroll && (
              <ButtonLink href={`/api/export/payroll?month=${d.payroll.month}`} icon="download">
                Payroll (Excel)
              </ButtonLink>
            )}
          </div>
        </Card>
        <Card title={`Attendance, ${monthName(d.month)}`} description="Employee days of the whole team up to today.">
          <BarList items={d.monthTotals} />
        </Card>
        <Card title="Employees by department" description="Active employees.">
          <BarList items={d.departments} />
        </Card>
      </div>

      {manage && d.pending.length > 0 && (
        <Card title={`Pending approvals (${d.pending.length})`} description="Manual entries, corrections and app punches outside the branch rules." flush>
          <DataTable
            columns={approvalColumns}
            rows={d.pending}
            bulkActions={[{ label: "Approve selected", action: approveManyAttendanceAction, icon: "check", variant: "success", confirm: "Approve {n} selected attendance request(s)?" }]}
            emptyText="Nothing is waiting for approval."
            initialPageSize={10}
          />
        </Card>
      )}

      {d.payroll && !d.payroll.problem && (
        <Card
          title={`Payroll, ${monthName(d.payroll.month)}`}
          description="Salary of the last complete month."
          actions={
            <ButtonLink href={`/payroll?month=${d.payroll.month}`} icon="rupee" size="sm">
              Open payroll
            </ButtonLink>
          }
        >
          <Stats items={d.payroll.stats} />
        </Card>
      )}

      <Card title="My team" description={`Every active employee: today, and the month of ${monthName(d.month)} so far. Open a row for the employee's details and login.`} flush>
        <DataTable columns={d.teamColumns} rows={d.team} emptyText="No employees in this branch yet." initialPageSize={25} />
      </Card>
    </>
  );
}
