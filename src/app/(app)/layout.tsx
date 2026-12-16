import { after } from "next/server";
import { AppShell } from "@/components/AppShell";
import { navFor, roleLabel } from "@/lib/permissions";
import { logoutAction } from "@/server/auth/actions";
import { requireUser } from "@/server/auth/dal";
import { runAlertRemindersQuietly } from "@/server/modules/vehicleAlerts";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // customer vehicle alerts: the day's reminders, after the page is sent (does nothing once done for the day)
  after(() => runAlertRemindersQuietly(user.dealerId));
  const scopeLabel =
    user.role === "SUPER_ADMIN"
      ? "All dealers & branches"
      : user.role === "DEALER"
        ? `${user.dealerName ?? ""} · all branches`
        : `${user.branchName ?? ""} · ${user.dealerName ?? ""}`;
  return (
    <AppShell
      nav={navFor(user)}
      user={{ displayName: user.displayName, roleLabel: roleLabel(user), isSuper: user.role === "SUPER_ADMIN", scopeLabel }}
      logout={logoutAction}
    >
      {children}
    </AppShell>
  );
}
