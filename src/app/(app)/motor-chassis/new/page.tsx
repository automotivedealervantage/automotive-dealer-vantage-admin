import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, formScope } from "@/server/common";
import { motorChassisSections } from "@/server/modules/finance";
import { createMotorChassisAction } from "@/server/modules/finance.actions";

export const metadata: Metadata = { title: "New motor/chassis case" };

export default async function NewMotorChassisPage() {
  const user = await requireModule("motorChassis");
  const [scope, customerTypes] = await Promise.all([formScope(user), customerTypeOptions(user)]);
  return (
    <>
      <PageHeader title="New replacement case" back={{ href: "/motor-chassis", label: "Motor & Chassis" }} />
      <Card>
        <EntityForm
          sections={motorChassisSections("")}
          scope={scope}
          dynamicOptions={{ customerType: customerTypes }}
          defaults={{ replacementType: "Motor", status: "Complaint Reported", complaintDate: todayIST(), temporaryMotor: "No" }}
          action={createMotorChassisAction}
          submitLabel="Create case"
          cancelHref="/motor-chassis"
        />
      </Card>
    </>
  );
}
