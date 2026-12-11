import type { Metadata } from "next";
import { ActionButton } from "@/components/ActionButton";
import { EmployeeLoginForm } from "@/components/attendance/EmployeeLoginForm";
import { ManagerAccessForm } from "@/components/attendance/ManagerAccessForm";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { canAccess, canGrantManager } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { DESIGNATION_DEPARTMENT } from "@/lib/types";
import { canSeeSalary, employeeSections } from "@/server/modules/employees";
import { updateEmployeeAction } from "@/server/modules/employees.actions";
import { endEmployeeSessionsAction, removeEmployeePasswordAction, saveManagerAccessAction, setEmployeePasswordAction, setMobilePasswordAction } from "@/server/modules/employeeLogin.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Employee" };

export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("employees");
  const { id } = await params;
  const e = ensureVisible(user, await getStore().get("employees", id));
  const created = (await searchParams).created === "manager" && !!e.managerAccess?.branchIds.length;
  const names = await nameMaps();
  const sections = employeeSections("edit", { salary: canSeeSalary(user) });
  const manage = canAccess(user, "attendanceManage");
  const loginDoc = manage && e.employeeCode ? await getStore().get("employeeLogins", e.employeeCode) : null;
  const login = loginDoc && loginDoc.employeeId === e.id ? loginDoc : null;
  const hasPassword = !!login?.passwordHash;
  const grant = canGrantManager(user);
  // login controls of a manager (or one's own) are for the dealer Admin / Super Admin only
  const loginLocked = !grant && (user.managerEmployeeId === e.id || !!e.managerAccess?.branchIds.length);
  const dealerBranches = grant ? (await getStore().list("branches", { dealerId: e.dealerId })).filter((b) => b.active).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const managerBranches = (e.managerAccess?.branchIds ?? []).map((id) => names.branch.get(id) ?? id).join(", ");
  return (
    <>
      <PageHeader
        title={e.employeeCode ? `${e.name} (${e.employeeCode})` : e.name}
        description={
          <>
            {e.department ? `${e.department} · ` : ""}
            {e.designation} · <Badge value={e.active ? "Active" : "Inactive"} /> · {names.branch.get(e.branchId)} ({names.dealer.get(e.dealerId)})
          </>
        }
        back={{ href: "/employees", label: "Employees" }}
        actions={
          canAccess(user, "attendance") ? (
            <ButtonLink href={`/attendance/register?view=employee&employee=${e.id}`} icon="calendar">
              Attendance
            </ButtonLink>
          ) : undefined
        }
      />
      {created && (
        <Notice kind="success">
          Employee Manager created. Login ID: <b>{e.employeeCode}</b>. On the website login page choose the dealer or branch ID, select the role <b>Employee Manager</b>, and enter this login ID with the password you set. It must be changed at first login.
        </Notice>
      )}
      <SectionTabs
        tabs={[
          {
            key: "details",
            label: "Employee details",
            content: (
              <Card title="Edit employee">
                <EntityForm
                  sections={sections}
                  defaults={{ ...valuesFrom(sections, e), department: e.department ?? DESIGNATION_DEPARTMENT[e.designation] ?? "", active: e.active ? "Active" : "Inactive", branchId: e.branchId }}
                  action={updateEmployeeAction.bind(null, e.id)}
                  submitLabel="Save employee"
                  cancelHref="/employees"
                />
              </Card>
            ),
          },
          manage && {
            key: "login",
            label: "Employee login",
            content: (
              <Card
                title="Employee login"
                description={`Login ID: ${e.employeeCode}. On the login page the employee chooses Employee, enters this Employee ID and the password, and opens the attendance app (punch in / out, attendance, salary slips).`}
              >
                <div style={{ padding: "0 0 8px" }}>
                  <Details
                    items={[
                      { label: "Employee ID (login)", value: e.employeeCode || "—" },
                      { label: "Login", value: hasPassword ? (login!.mustChangePassword ? "Temporary password (must change)" : "Active") : "No password set", type: "badge" },
                      { label: "Password set", value: login?.passwordSetAt || "", type: "timestamp" },
                      { label: "Set by", value: login?.passwordSetBy || "—" },
                      { label: "Last login", value: login?.lastLoginAt || "", type: "timestamp" },
                      { label: "Status", value: e.active ? "Active (can log in)" : "Inactive (cannot log in or punch)" },
                      { label: "Roles", value: e.managerAccess?.branchIds.length ? `Employee Management + Employee Manager (${managerBranches}${e.managerAccess.payroll ? ", payroll" : ""})` : "Employee Management" },
                    ]}
                  />
                </div>
                {loginLocked ? (
                  <p className="text-mute">Only the dealer Admin or Super Admin can change this login.</p>
                ) : (
                  <>
                <EmployeeLoginForm action={setEmployeePasswordAction.bind(null, e.id)} hasPassword={hasPassword} />
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "8px 0" }}>
                  <ActionButton
                    action={setMobilePasswordAction.bind(null, e.id)}
                    label="Use mobile number as password"
                    icon="phone"
                    confirm={`Set ${e.mobile} as ${e.name}'s temporary password? ${hasPassword ? "The current password stops working and the employee is signed out. " : ""}The employee must change it at first login.`}
                  />
                </div>
                {hasPassword && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "8px 0" }}>
                    <ActionButton action={endEmployeeSessionsAction.bind(null, e.id)} label="Sign out on all devices" icon="logout" />
                    <ActionButton action={removeEmployeePasswordAction.bind(null, e.id)} label="Remove app login" icon="trash" variant="danger" confirm="Remove this employee's app password? They will not be able to log in until a new one is set." />
                  </div>
                )}
                  </>
                )}
              </Card>
            ),
          },
          grant && !!e.managerAccess && {
            key: "manager",
            label: "Employee Manager",
            content: (
              <Card
                title="Employee Manager role"
                description={`With this role ${e.name} logs in as EMPLOYEE MANAGER (Dealer ID, branch, Employee ID ${e.employeeCode || "—"} and their own password) and sees only the branches ticked here. Payroll is given separately.`}
              >
                {!hasPassword && <p className="text-mute">Set a login password first (Employee login tab): the manager uses the same password.</p>}
                <ManagerAccessForm
                  action={saveManagerAccessAction.bind(null, e.id)}
                  branches={dealerBranches.map((b) => ({ id: b.id, label: `${b.name} (${b.code})` }))}
                  current={e.managerAccess?.branchIds.length ? { branchIds: e.managerAccess.branchIds, payroll: e.managerAccess.payroll } : null}
                />
                {e.managerAccess?.grantedBy && (
                  <p className="text-mute" style={{ marginTop: 8 }}>
                    Last changed by {e.managerAccess.grantedBy}.
                  </p>
                )}
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
