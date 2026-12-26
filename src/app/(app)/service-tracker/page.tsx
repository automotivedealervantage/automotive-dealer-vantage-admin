import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ServiceOverviewPanel } from "@/components/ServiceOverviewPanel";
import { ButtonLink } from "@/components/ui";
import { Tabs } from "@/components/ui";
import { canAccess, canDelete } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { CALL_STATUSES, callListColumns, dueColumns, listCalls, listDue, listServiceVehicles, SERVICE_BUCKETS, SERVICE_STATUSES, serviceOverview, vehicleListColumns } from "@/server/modules/service";
import { deleteServiceVehiclesAction } from "@/server/modules/service.actions";

export const metadata: Metadata = { title: "Service Tracker" };

export default async function ServiceTrackerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("serviceTracker");
  const sp = await readSP(searchParams);
  const view = sp.view === "vehicles" || sp.view === "calls" ? sp.view : "due";
  const vehiclesView = view === "vehicles";
  const callsView = view === "calls";
  const [{ rows: dueRows }, scope, overview] = await Promise.all([
    listDue(user, view !== "due" ? { dealer: sp.dealer, branch: sp.branch } : sp),
    formScope(user),
    serviceOverview(user, sp, sp.svcMonth),
  ]);
  const rows = vehiclesView ? await listServiceVehicles(user, sp) : callsView ? await listCalls(user, sp) : dueRows;
  const tabs = (
    <>
      <ServiceOverviewPanel data={overview} monthParam="svcMonth" alerts={canAccess(user, "alerts")} scope={{ dealer: sp.dealer, branch: sp.branch }} />
      <Tabs
      active={view}
      items={[
        { key: "due", href: "/service-tracker", label: "Service due list" },
        { key: "vehicles", href: "/service-tracker?view=vehicles", label: "All vehicles" },
        { key: "calls", href: "/service-tracker?view=calls", label: "Calls" },
      ]}
      />
    </>
  );
  const keep: Record<string, string> = { ...(view !== "due" ? { view } : {}), ...(sp.svcMonth ? { svcMonth: sp.svcMonth } : {}) };
  return (
    <ListLayout
      extraActions={
        <>
          <ButtonLink href="/service-tracker/bulk-update" icon="upload">
            Bulk Due Service Update
          </ButtonLink>
          <ButtonLink href="/uploads/service" icon="upload">
            Import Excel
          </ButtonLink>
        </>
      }
      title="Service Tracker"
      description="Free services 1-3 and paid services 4+ for every sold vehicle. Windows: 35-40 days after sale, then every 65 days. Due list shows services that need action unless you pick a status."
      path="/service-tracker"
      sp={sp}
      exportKey={vehiclesView ? "service-vehicles" : callsView ? "service-calls" : "service-due"}
      newHref="/service-tracker/new"
      newLabel="Add vehicle"
      stats={[]}
      before={tabs}
      scopeMode={scope.mode}
      scope={scope.options}
      search={callsView ? "Frame, customer, mobile, CRE, called by, remarks" : "Frame, engine, customer, mobile, model, CRE"}
      date={vehiclesView ? "Sale date" : callsView ? "Call date (empty = today)" : "Due date"}
      hiddenFilters={Object.keys(keep).length ? keep : undefined}
      selects={
        vehiclesView
          ? []
          : callsView
            ? [{ name: "callStatus", label: "Call status", options: CALL_STATUSES }]
            : [
              { name: "status", label: "Status", options: SERVICE_STATUSES, allLabel: "Needs action" },
              { name: "service", label: "Service", options: SERVICE_BUCKETS.map((b) => ({ value: b.key, label: b.label })) },
            ]
      }
      columns={vehiclesView ? vehicleListColumns : callsView ? callListColumns : dueColumns}
      rows={rows}
      deleteAction={vehiclesView && canDelete(user) ? deleteServiceVehiclesAction : undefined}
      deleteLabel="vehicles from Service Tracker (with their services and calls)"
      emptyText={vehiclesView ? "Vehicles appear here after an RTO update, or add one manually." : callsView ? "No calls logged for these dates." : "No services need action for these filters."}
    />
  );
}
