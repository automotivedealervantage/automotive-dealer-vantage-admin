import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listVehicles, soldColumns } from "@/server/modules/vehicles";

export const metadata: Metadata = { title: "Sold Vehicles" };

export default async function SoldVehiclesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("soldVehicles");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listVehicles(user, sp, "sold", todayIST()), formScope(user)]);
  return (
    <ListLayout
      title="Sold Vehicles"
      description="Retail sold vehicles after RTO update, with customer and insurance details."
      path="/vehicles/sold"
      sp={sp}
      exportKey="vehicles-sold"
      extraActions={
        <ButtonLink href="/uploads/rto" icon="upload">
          Bulk RTO update
        </ButtonLink>
      }
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Chassis, engine, model, customer, mobile"
      date="Registration date"
      selects={[{ name: "purchase", label: "Purchase type", options: ["TVSM", "DEALER"] }]}
      columns={soldColumns}
      rows={rows}

    />
  );
}
