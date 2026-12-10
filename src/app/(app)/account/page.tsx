import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import type { FormSection } from "@/lib/forms";
import { navFor, roleLabel } from "@/lib/permissions";
import { requireUser } from "@/server/auth/dal";
import { changePasswordAction } from "@/server/auth/account.actions";

export const metadata: Metadata = { title: "My account" };

const sections: FormSection[] = [
  {
    title: "Change password",
    fields: [
      { name: "currentPassword", label: "Current password", type: "password", required: true, maxLength: 128 },
      { name: "newPassword", label: "New password", type: "password", required: true, maxLength: 128, hint: "At least 8 characters with letters and numbers." },
      { name: "confirmPassword", label: "Confirm new password", type: "password", required: true, maxLength: 128 },
    ],
  },
];

export default async function AccountPage() {
  const user = await requireUser();
  const modules = navFor(user).flatMap((g) => g.items.map((i) => i.label));
  return (
    <>
      <PageHeader title="My account" description="Your login, what you can access, and your password." />
      {user.mustChange && <Notice kind="info">You are using a temporary password. Open Change password and set your own to continue.</Notice>}
      <SectionTabs
        tabs={[
          {
            key: "login",
            label: "Login & access",
            content: (
              <>
            <Card title="Login">
              <Details
                items={[
                  { label: "Login ID", value: user.username },
                  { label: "Role", value: roleLabel(user) },
                  { label: "Dealer", value: user.dealerName ?? (user.role === "SUPER_ADMIN" ? "All dealers" : "") },
                  { label: "Branch", value: user.branchName ?? (user.role === "BRANCH" ? "" : "All branches") },
                ]}
              />
              <p className="text-mute" style={{ marginTop: 14 }}>
                <b>Access:</b> {modules.join(", ")}
              </p>
            </Card>
              </>
            ),
          },
          {
            key: "password",
            label: "Change password",
            content: (
              <>
            <Card
              title={user.department === "EMPLOYEE_MANAGER" ? "Change your password" : user.department ? `Change ${user.department.toLowerCase()} password` : "Change password"}
              description={
                user.department === "EMPLOYEE_MANAGER"
                  ? `Your own password (Employee ID ${user.username}). It is also your employee app password.`
                  : user.department
                    ? `This changes only the ${user.department} department password of ${user.username}.`
                    : undefined
              }
            >
              <EntityForm sections={sections} action={changePasswordAction} submitLabel="Change password" />
            </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
