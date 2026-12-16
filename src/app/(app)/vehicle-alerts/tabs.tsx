import { Tabs } from "@/components/ui";
import type { SessionUser } from "@/lib/permissions";
import { canSetAlertReminders } from "@/lib/vehicleAlerts";

/** Views of the Customer Vehicle Alerts module. */
export function AlertTabs({ user, active }: { user: SessionUser; active: "active" | "resolved" | "closed" | "history" | "notifications" | "settings" }) {
  return (
    <Tabs
      active={active}
      items={[
        { key: "active", label: "Active Alerts", href: "/vehicle-alerts" },
        { key: "resolved", label: "Resolved Alerts", href: "/vehicle-alerts?view=resolved" },
        { key: "closed", label: "Closed Alert History", href: "/vehicle-alerts?view=closed" },
        { key: "history", label: "Customer / Vehicle History", href: "/vehicle-alerts/history" },
        { key: "notifications", label: "Notifications", href: "/vehicle-alerts/notifications" },
        ...(canSetAlertReminders(user) ? [{ key: "settings", label: "Reminder settings", href: "/vehicle-alerts/settings" }] : []),
      ]}
    />
  );
}
