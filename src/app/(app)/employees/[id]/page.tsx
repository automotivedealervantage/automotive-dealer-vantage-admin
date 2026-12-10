import type { Metadata } from "next";
import { ActionButton } from "@/components/ActionButton";
import { EmployeeLoginForm } from "@/components/attendance/EmployeeLoginForm";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, ButtonLink, Card, Details, PageHeader } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { DESIGNATION_DEPARTMENT } from "@/lib/types";
import { canSeeSalary, employeeSections } from "@/server/modules/employees";
import { updateEmployeeAction } from "@/server/modules/employees.actions";
import { endEmployeeSessionsAction, removeEmployeePasswordAction, setEmployeePasswordAction } from "@/server/modules/employeeLogin.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Employee" };

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("employees");
  const { id } = await params;
  const e = ensureVisible(user, await getStore().get("employees", id));
  const names = await nameMaps();
  const sections = employeeSections("edit", { salary: canSeeSalary(user) });
  const manage = canAccess(user, "attendanceManage");
  const loginDoc = manage && e.employeeCode ? await getStore().get("employeeLogins", e.employeeCode) : null;
  const login = loginDoc && loginDoc.employeeId === e.id ? loginDoc : null;
  const hasPassword = !!login?.passwordHash;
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
            label: "Attendance app login",
            content: (
              <Card
                title="Attendance app login"
                description={`Login ID: ${e.employeeCode}. The employee opens the attendance app at /staff on this website, logs in with the Employee ID and this password, and punches in / out.`}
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
                    ]}
                  />
                </div>
                <EmployeeLoginForm action={setEmployeePasswordAction.bind(null, e.id)} hasPassword={hasPassword} />
                {hasPassword && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "8px 0" }}>
                    <ActionButton action={endEmployeeSessionsAction.bind(null, e.id)} label="Sign out on all devices" icon="logout" />
                    <ActionButton action={removeEmployeePasswordAction.bind(null, e.id)} label="Remove app login" icon="trash" variant="danger" confirm="Remove this employee's app password? They will not be able to log in until a new one is set." />
                  </div>
                )}
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
