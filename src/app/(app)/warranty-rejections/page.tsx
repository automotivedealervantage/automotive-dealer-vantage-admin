import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { REJECTION_BATCH, REJECTION_GROUPS } from "@/lib/warrantyRejection";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listOverdue, overdueColumns } from "@/server/modules/warrantyRejections";
import { reviewSelectedAction } from "@/server/modules/warrantyRejections.actions";

export const metadata: Metadata = { title: "Warranty Rejection" };

export default async function WarrantyRejectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyRejections");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listOverdue(user, sp), formScope(user)]);
  return (
    <ListLayout
      title={REJECTION_GROUPS.find((g) => g.key === sp.group)?.label ?? "Vehicle Warranty Rejection"}
      description="Vehicles with two or more overdue scheduled services, worked out from Service Tracker. Open a vehicle for its service history and follow-ups, or select vehicles to generate their notices."
      path="/warranty-rejections"
      sp={sp}
      stats={stats}
      extraActions={
        <>
          <ButtonLink href="/warranty-rejections/letters" icon="history">
            Letter history
          </ButtonLink>
          <ButtonLink href="/warranty-rejections/settings" icon="gear">
            Settings
          </ButtonLink>
        </>
      }
      scopeMode={scope.mode}
      scope={scope.options}
      search="Customer, mobile, registration, frame, model"
      selects={[
        { name: "group", label: "Services due", options: REJECTION_GROUPS.map((g) => ({ value: g.key, label: g.label })) },
        { name: "notice", label: "Notice", options: ["Issued", "Not issued"] },
      ]}
      columns={overdueColumns}
      rows={rows}
      bulkActions={[{ label: "Generate letters", icon: "file", variant: "success", action: reviewSelectedAction }]}
      emptyText={`No vehicle has two or more overdue services here. Up to ${REJECTION_BATCH} vehicles can be selected at a time.`}
    />
  );
}
