import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { Tabs } from "@/components/ui";
import { canDelete } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { dueColumns, listDue, listServiceVehicles, SERVICE_STATUSES, vehicleListColumns } from "@/server/modules/service";
import { deleteServiceVehiclesAction } from "@/server/modules/service.actions";

export const metadata: Metadata = { title: "Service Tracker" };

export default async function ServiceTrackerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("serviceTracker");
  const sp = await readSP(searchParams);
  const vehiclesView = sp.view === "vehicles";
  const [{ rows: dueRows, stats }, scope] = await Promise.all([listDue(user, vehiclesView ? { dealer: sp.dealer, branch: sp.branch } : sp), formScope(user)]);
  const rows = vehiclesView ? await listServiceVehicles(user, sp) : dueRows;
  const tabs = (
    <Tabs
      active={vehiclesView ? "vehicles" : "due"}
      items={[
        { key: "due", href: "/service-tracker", label: "Service due list" },
        { key: "vehicles", href: "/service-tracker?view=vehicles", label: "All vehicles" },
      ]}
    />
  );
  return (
    <ListLayout
      extraActions={
        <ButtonLink href="/uploads/service" icon="upload">
          Import Excel
        </ButtonLink>
      }
      title="Service Tracker"
      description="Free services 1-3 and paid services 4+ for every sold vehicle. Windows: 35-40 days after sale, then every 65 days. Due list shows services that need action unless you pick a status."
      path="/service-tracker"
      sp={sp}
      exportKey={vehiclesView ? "service-vehicles" : "service-due"}
      newHref="/service-tracker/new"
      newLabel="Add vehicle"
      stats={stats}
      before={tabs}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Frame, engine, customer, mobile, model, CRE"
      date={vehiclesView ? "Sale date" : "Due date"}
      hiddenFilters={vehiclesView ? { view: "vehicles" } : undefined}
      selects={
        vehiclesView
          ? []
          : [
              { name: "status", label: "Status", options: SERVICE_STATUSES, allLabel: "Needs action" },
              { name: "service", label: "Service", options: ["1", "2", "3", "4", "5", "6"].map((n) => ({ value: n, label: `Service ${n}` })) },
            ]
      }
      columns={vehiclesView ? vehicleListColumns : dueColumns}
      rows={rows}
      deleteAction={vehiclesView && canDelete(user) ? deleteServiceVehiclesAction : undefined}
      deleteLabel="vehicles from Service Tracker (with their services and calls)"
      emptyText={vehiclesView ? "Vehicles appear here after an RTO update, or add one manually." : "No services need action for these filters."}
    />
  );
}
