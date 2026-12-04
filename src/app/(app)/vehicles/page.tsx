import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { canDelete } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listVehicles, VEHICLE_STATUSES, vehicleColumns } from "@/server/modules/vehicles";
import { deleteVehiclesAction } from "@/server/modules/vehicles.actions";

export const metadata: Metadata = { title: "Vehicle Master" };

export default async function VehiclesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicles");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listVehicles(user, sp, "all", todayIST()), formScope(user)]);
  return (
    <ListLayout
      title="Vehicle Master (PDI)"
      description="Every vehicle received from TVSM or another dealer. New vehicles enter as STOCK; an RTO update makes them SOLD and adds them to Service Tracker."
      path="/vehicles"
      sp={sp}
      exportKey="vehicles"
      newHref="/vehicles/new"
      newLabel="PDI entry"
      extraActions={
        <>
          <ButtonLink href="/uploads/pdi" icon="upload">
            Bulk PDI upload
          </ButtonLink>
          <ButtonLink href="/uploads/rto" icon="upload">
            Bulk RTO update
          </ButtonLink>
        </>
      }
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Chassis, engine, battery, model, invoice, customer"
      date="Billing date"
      selects={[
        { name: "status", label: "Status", options: VEHICLE_STATUSES },
        { name: "purchase", label: "Purchase type", options: ["TVSM", "DEALER"] },
      ]}
      columns={vehicleColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteVehiclesAction : undefined}
      deleteLabel="vehicles (and their Service Tracker records)"
    />
  );
}
