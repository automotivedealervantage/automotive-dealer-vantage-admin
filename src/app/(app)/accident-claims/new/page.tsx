import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, formScope } from "@/server/common";
import { ACCIDENT_AUTOFILL, accidentSections } from "@/server/modules/accident";
import { createAccidentAction } from "@/server/modules/accident.actions";

export const metadata: Metadata = { title: "New accident claim" };

export default async function NewAccidentPage() {
  const user = await requireModule("accident");
  const [scope, customerTypes] = await Promise.all([formScope(user), customerTypeOptions(user)]);
  return (
    <>
      <PageHeader title="New accident claim" back={{ href: "/accident-claims", label: "Accident Claim" }} description="The ACC number is generated for the branch when you save." />
      <Card>
        <EntityForm
          sections={accidentSections("create")}
          scope={scope}
          calc="accident"
          autofill={ACCIDENT_AUTOFILL}
          dynamicOptions={{ customerType: customerTypes }}
          defaults={{ vehicleInDate: todayIST(), status: "Claim Intimated" }}
          action={createAccidentAction}
          submitLabel="Create accident claim"
          cancelHref="/accident-claims"
        />
      </Card>
    </>
  );
}
