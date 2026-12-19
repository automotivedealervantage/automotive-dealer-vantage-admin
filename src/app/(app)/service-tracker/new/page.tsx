import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, formScope } from "@/server/common";
import { employeeOptions } from "@/server/modules/employees";
import { serviceVehicleSections } from "@/server/modules/service";
import { createServiceVehicleAction } from "@/server/modules/service.actions";

export const metadata: Metadata = { title: "Add service vehicle" };

export default async function NewServiceVehiclePage() {
  const user = await requireModule("serviceTracker");
  const [scope, customerTypes, cres] = await Promise.all([formScope(user), customerTypeOptions(user), employeeOptions(user, "CRE")]);
  return (
    <>
      <PageHeader title="Add vehicle to Service Tracker" back={{ href: "/service-tracker?view=vehicles", label: "Service Tracker" }} />
      <Card>
        <Notice kind="info">Use this for vehicles sold before the DMS. New retail sales are added automatically by the RTO update in Vehicle Master.</Notice>
        <EntityForm
          sections={serviceVehicleSections}
          scope={scope}
          dynamicOptions={{ customerType: customerTypes, assignedCreId: cres }}
          defaults={{ purchaseType: "TVSM" }}
          action={createServiceVehicleAction}
          submitLabel="Add with services 1-6"
          cancelHref="/service-tracker?view=vehicles"
        />
      </Card>
    </>
  );
}
