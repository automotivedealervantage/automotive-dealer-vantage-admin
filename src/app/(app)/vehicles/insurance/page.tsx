import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { INSURANCE_STATUSES, listVehicles, insuranceColumns } from "@/server/modules/vehicles";


export const metadata: Metadata = { title: "Vehicle Insurance" };

export default async function VehicleInsurancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleInsurance");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listVehicles(user, sp, "insurance", todayIST()), formScope(user)]);
  return (
    <ListLayout
      title="Vehicle Insurance"
      description="Insurance status of retail sold vehicles: valid, expiring within 30 days, expired, or details pending."
      path="/vehicles/insurance"
      sp={sp}
      exportKey="vehicles-insurance"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Chassis, engine, model, customer, mobile"
      date="Expiry date"
      selects={[{ name: "insurance", label: "Insurance status", options: INSURANCE_STATUSES }]}
      columns={insuranceColumns}
      rows={rows}

    />
  );
}
