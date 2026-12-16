import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { EMPLOYEE_DEPARTMENTS } from "@/lib/types";
import { canBulkCloseAlerts } from "@/lib/vehicleAlerts";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { alertColumns, alertView, listVehicleAlerts } from "@/server/modules/vehicleAlerts";
import { bulkCloseVehicleAlertsAction } from "@/server/modules/vehicleAlerts.actions";
import { AlertTabs } from "./tabs";

export const metadata: Metadata = { title: "Customer Vehicle Alerts" };

const VIEW = {
  active: { date: "Created", empty: "No active alerts.", text: "Pending issues of customers and their vehicles. While an alert is Active, every new entry or edit for that vehicle asks for a reason." },
  resolved: { date: "Resolved", empty: "No resolved alerts are waiting to be closed.", text: "Solved issues waiting for the Admin login to close them." },
  closed: { date: "Closed", empty: "No closed alerts yet.", text: "Closed alerts are kept for ever and cannot be changed." },
} as const;

export default async function VehicleAlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleAlerts");
  const sp = await readSP(searchParams);
  const view = alertView(sp);
  const [{ rows, stats }, scope] = await Promise.all([listVehicleAlerts(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Customer Vehicle Alerts"
      description={VIEW[view].text}
      path="/vehicle-alerts"
      sp={sp}
      exportKey={`vehicle-alerts-${view}`}
      newHref="/vehicle-alerts/new"
      newLabel="Create alert"
      stats={stats}
      before={<AlertTabs user={user} active={view} />}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Alert no., customer, Customer ID, frame, reg. no. or issue"
      date={VIEW[view].date}
      selects={[
        { name: "department", label: "Department", options: EMPLOYEE_DEPARTMENTS },
        ...(view === "active" ? [{ name: "due", label: "Due", options: ["Overdue", "Due today", "Upcoming", "No target date"] }] : []),
      ]}
      hiddenFilters={view === "active" ? undefined : { view }}
      columns={alertColumns[view]}
      rows={rows}
      bulkActions={
        view === "resolved" && canBulkCloseAlerts(user)
          ? [{ label: "Bulk close", icon: "check", variant: "success", action: bulkCloseVehicleAlertsAction, confirm: "Close {n} resolved alert(s)? Closed alerts can no longer be changed." }]
          : undefined
      }
      emptyText={VIEW[view].empty}
    />
  );
}
