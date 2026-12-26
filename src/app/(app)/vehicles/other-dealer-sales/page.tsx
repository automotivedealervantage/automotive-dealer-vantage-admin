import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listVehicles, transferColumns } from "@/server/modules/vehicles";
import { resetTransfersAction } from "@/server/modules/vehicles.actions";
import { canDelete } from "@/lib/permissions";

export const metadata: Metadata = { title: "Other Dealer Sale" };

export default async function OtherDealerSalePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("otherDealerSale");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listVehicles(user, sp, "transfer", todayIST()), formScope(user)]);
  return (
    <ListLayout
      title="Other Dealer Sale"
      description="Stock vehicles sold to other (sub) dealers. Super Admin can delete a sale to return the vehicle to STOCK."
      path="/vehicles/other-dealer-sales"
      sp={sp}
      exportKey="vehicles-transfer"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Chassis, engine, model, customer, mobile"
      date="Dealer sale date"
      selects={[{ name: "purchase", label: "Purchase type", options: ["TVSM", "DEALER"] }]}
      columns={transferColumns}
      rows={rows}
      deleteAction={canDelete(user) ? resetTransfersAction : undefined}
      deleteLabel="other dealer sales (vehicles go back to STOCK)"
    />
  );
}
