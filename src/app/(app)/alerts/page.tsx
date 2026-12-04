import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { TICKET_PRIORITIES } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { ALERT_MODULES, alertColumns, listAlerts, OVERDUE_DAYS } from "@/server/modules/alerts";

export const metadata: Metadata = { title: "Follow-up & Alerts" };

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("alerts");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listAlerts(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Follow-up & Alerts"
      description={`Everything that needs follow-up in the modules you can access. Items older than ${OVERDUE_DAYS} days or past their due date are Overdue and raised to High priority.`}
      path="/alerts"
      sp={sp}
      exportKey="alerts"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Reference or follow-up text"
      selects={[
        { name: "module", label: "Module", options: ALERT_MODULES },
        { name: "priority", label: "Priority", options: TICKET_PRIORITIES },
        { name: "state", label: "State", options: ["Overdue", "Due today", "Open"] },
      ]}
      columns={alertColumns}
      rows={rows}
      emptyText="Nothing needs follow-up right now."
    />
  );
}
