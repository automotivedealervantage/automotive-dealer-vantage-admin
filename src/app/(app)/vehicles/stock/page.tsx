import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listVehicles, STOCK_AGE_BANDS, STOCK_LOCATIONS, stockColumns } from "@/server/modules/vehicles";

export const metadata: Metadata = { title: "Stock Vehicles" };

export default async function StockVehiclesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleStock");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listVehicles(user, sp, "stock", todayIST()), formScope(user)]);
  return (
    <ListLayout
      title="Stock Vehicles"
      description="Vehicles in stock (not yet sold), oldest billing date first. Open a vehicle to enter its RTO or other dealer sale."
      path="/vehicles/stock"
      sp={sp}
      exportKey="vehicles-stock"
      newHref="/vehicles/new"
      newLabel="New PDI entry"
      extraActions={
        <ButtonLink href="/uploads/pdi" icon="upload">
          Bulk PDI upload
        </ButtonLink>
      }
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Chassis, engine, model, invoice, purchase dealer"
      date="Billing date"
      selects={[
        { name: "age", label: "Stock age", options: [...STOCK_AGE_BANDS] },
        { name: "location", label: "Location", options: [...STOCK_LOCATIONS] },
        { name: "purchase", label: "Purchase type", options: ["TVSM", "DEALER"] },
      ]}
      columns={stockColumns}
      rows={rows}
      emptyText="No vehicles in stock for these filters."
    />
  );
}
