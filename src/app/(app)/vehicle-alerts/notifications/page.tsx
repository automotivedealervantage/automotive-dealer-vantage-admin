import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { listNotifications, notificationColumns } from "@/server/modules/vehicleAlerts";
import { AlertTabs } from "../tabs";

export const metadata: Metadata = { title: "Alert notifications" };

export default async function AlertNotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleAlerts");
  const rows = await listNotifications(user, await readSP(searchParams));
  return (
    <>
      <PageHeader title="Alert notifications" description="Reminders and escalations of alerts that have a target date." back={{ href: "/vehicle-alerts", label: "Customer Vehicle Alerts" }} />
      <AlertTabs user={user} active="notifications" />
      <Card flush title="Notification log" description="Each reminder is saved once for every recipient. Assigned employees also see theirs in the employee app.">
        <DataTable columns={notificationColumns} rows={rows} emptyTitle="No notifications yet" emptyText="Reminders start before the target date, as set in Reminder settings." />
      </Card>
    </>
  );
}
