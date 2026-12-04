import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { nowISTLocal } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, formScope } from "@/server/common";
import { DEFAULT_TAT_LIMIT_HOURS, tatSections } from "@/server/modules/tat";
import { createTatAction } from "@/server/modules/tat.actions";

export const metadata: Metadata = { title: "New TAT entry" };

export default async function NewTatPage() {
  const user = await requireModule("tat");
  const [scope, customerTypes] = await Promise.all([formScope(user), customerTypeOptions(user)]);
  const now = nowISTLocal();
  return (
    <>
      <PageHeader title="New TAT entry" back={{ href: "/tat", label: "TAT Management" }} description="All times are India Standard Time." />
      <Card>
        <EntityForm
          sections={tatSections}
          scope={scope}
          dynamicOptions={{ customerType: customerTypes }}
          defaults={{ vehicleInDatetime: now, startDatetime: now, tatLimitHours: String(DEFAULT_TAT_LIMIT_HOURS), status: "Pending" }}
          action={createTatAction}
          submitLabel="Start TAT"
          cancelHref="/tat"
        />
      </Card>
    </>
  );
}
