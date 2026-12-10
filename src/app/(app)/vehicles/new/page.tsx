import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope } from "@/server/common";
import { pdiSections, PURCHASE_DEALER_AUTOFILL } from "@/server/modules/vehicles";
import { pdiCheckAction } from "@/server/modules/vehicleChecks.actions";
import { createVehicleAction } from "@/server/modules/vehicles.actions";

export const metadata: Metadata = { title: "PDI entry" };

export default async function NewVehiclePage() {
  const user = await requireModule("vehicles");
  const scope = await formScope(user);
  return (
    <>
      <PageHeader title="PDI entry" back={{ href: "/vehicles", label: "Vehicle Master" }} description="Add a vehicle to stock. Chassis and engine numbers must be unique for the dealer." />
      <Card>
        <EntityForm
          sections={pdiSections}
          scope={scope}
          defaults={{ purchaseType: "TVSM", stockLocation: "Showroom" }}
          autofill={PURCHASE_DEALER_AUTOFILL}
          action={createVehicleAction}
          check={{ fields: ["chassisNo", "engineNo"], action: pdiCheckAction.bind(null, "") }}
          submitLabel="Save to stock"
          cancelHref="/vehicles"
        />
      </Card>
    </>
  );
}
