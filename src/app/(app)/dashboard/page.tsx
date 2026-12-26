import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "@/components/AppLink";
import { BranchLocationNotice } from "@/components/attendance/BranchLocationNotice";
import { ManagerDashboard } from "@/components/attendance/ManagerDashboard";
import { FilterBar } from "@/components/FilterBar";
import { ServiceOverviewPanel } from "@/components/ServiceOverviewPanel";
import { BarList, ButtonLink, Card, GroupedColumns, PageHeader, Stats } from "@/components/ui";
import { formatDate, formatTimestamp, todayIST } from "@/lib/dates";
import { canAccess, canSeeAuditEntry, roleLabel } from "@/lib/permissions";
import { requireUser } from "@/server/auth/dal";
import { latestAudit } from "@/server/audit";
import { formScope, readSP } from "@/server/common";
import { resolveViewScope } from "@/server/scope";
import { branchesWithoutLocation } from "@/server/modules/attendance";
import { dashboardData } from "@/server/modules/dashboard";
import { serviceOverview } from "@/server/modules/service";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  // EMPLOYEE MANAGER: their own dashboard, only about the branch's employees
  if (user.department === "EMPLOYEE_MANAGER") {
    if (user.mustChange) redirect("/account?change=1");
    return <ManagerDashboard user={user} />;
  }
  const sp = await readSP(searchParams);
  const [data, scope, overview, noLocation] = await Promise.all([dashboardData(user, sp), formScope(user), canAccess(user, "serviceTracker") ? serviceOverview(user, sp, sp.svcMonth) : null, branchesWithoutLocation(user)]);
  const activityScope = await resolveViewScope(user, { dealer: sp.dealer, branch: sp.branch });
  const activity = (activityScope.empty ? [] : await latestAudit(activityScope, { limit: user.role === "SUPER_ADMIN" ? 12 : 25 }))
    .filter((l) => l.action !== "login" && l.action !== "logout" && canSeeAuditEntry(user, l))
    .slice(0, 8);

  return (
    <>
      <PageHeader
        title={`Welcome, ${user.displayName}`}
        description={`${roleLabel(user)} · ${formatDate(todayIST())}`}
      />
      <BranchLocationNotice branches={noLocation} />
      {user.role === "SUPER_ADMIN" && (
        <div style={{ marginBottom: 18 }}>
          <Card title="Admin setup" description="Manage dealer and branch accounts, their department passwords and status, and employee logins of any dealer.">
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <ButtonLink href="/admin/dealers" icon="building">
                Dealers
              </ButtonLink>
              <ButtonLink href="/admin/branches" icon="pin">
                Branches
              </ButtonLink>
              <ButtonLink href="/admin/dealers/new" icon="plus" variant="primary">
                Add dealer
              </ButtonLink>
              <ButtonLink href="/admin/branches/new" icon="plus" variant="primary">
                Add branch
              </ButtonLink>
              <ButtonLink href="/employees" icon="users">
                Employee logins
              </ButtonLink>
              <ButtonLink href="/employees/new" icon="plus" variant="primary">
                Add employee login
              </ButtonLink>
              <ButtonLink href="/admin/customer-types" icon="users">
                Customer types
              </ButtonLink>
              <ButtonLink href="/admin/audit-log" icon="list">
                Audit log
              </ButtonLink>
            </div>
          </Card>
        </div>
      )}
      {scope.mode !== "branch" && (
        <div className="card" style={{ marginBottom: 18 }}>
          <FilterBar action="/dashboard" sp={{ dealer: sp.dealer, branch: sp.branch }} scopeMode={scope.mode} scope={scope.options} hidden={sp.svcMonth ? { svcMonth: sp.svcMonth } : undefined} />
        </div>
      )}
      <Stats items={data.stats} />
      {overview && <ServiceOverviewPanel data={overview} monthParam="svcMonth" alerts={canAccess(user, "alerts")} scope={{ dealer: sp.dealer, branch: sp.branch }} />}

      <div className="grid-2" style={{ marginBottom: 18 }}>
        {data.trend && (
          <Card title="Warranty + FSC: claimed vs credited" description="Last 6 months, by invoice month">
            <GroupedColumns
              groups={data.trend}
              series={[
                { label: "Claim value", tone: "blue" },
                { label: "Credited", tone: "green" },
              ]}
            />
          </Card>
        )}
        {data.claimMix && (
          <Card title="Claim status" description="Warranty + FSC claims by status">
            <BarList items={data.claimMix} />
          </Card>
        )}
        {data.tat && (
          <Card title="TAT" description="Workshop jobs against their TAT limit" actions={<Link href="/tat" className="btn btn-ghost btn-sm">Open</Link>}>
            <BarList items={data.tat} />
          </Card>
        )}
        {data.vehicles && (
          <Card title="Vehicles" description="Vehicle Master by status" actions={<Link href="/vehicles" className="btn btn-ghost btn-sm">Open</Link>}>
            <BarList items={data.vehicles} />
          </Card>
        )}
        {data.alerts.length > 0 && (
          <Card title="Follow-ups by module" actions={<Link href="/alerts" className="btn btn-ghost btn-sm">View all</Link>}>
            <BarList items={data.alerts} />
          </Card>
        )}
      </div>

      <Card title="Recent activity" description="Latest changes in your scope">
        {activity.length === 0 ? (
          <p className="text-mute">No activity yet.</p>
        ) : (
          <ul className="timeline">
            {activity.map((a) => (
              <li key={a.id}>
                <b>{a.entity}</b> · {a.summary}
                <small>
                  {a.actor} · {formatTimestamp(a.createdAt)}
                </small>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
