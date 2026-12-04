import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { canDelete } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { ALL_REPLACEMENT_STATUSES, listMotorChassis, motorChassisColumns } from "@/server/modules/finance";
import { deleteMotorChassisAction } from "@/server/modules/finance.actions";

export const metadata: Metadata = { title: "Motor & Chassis" };

export default async function MotorChassisPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("motorChassis");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listMotorChassis(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Motor & Chassis Replacement"
      description="Motor and chassis replacement cases from complaint to company approval, float motor, replacement and delivery. Days run until the replacement is done."
      path="/motor-chassis"
      sp={sp}
      exportKey="motor-chassis"
      newHref="/motor-chassis/new"
      newLabel="New case"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Frame, reg., motor, chassis, customer"
      date="Complaint date"
      selects={[
        { name: "type", label: "Type", options: ["Motor", "Chassis"] },
        { name: "status", label: "Status", options: ALL_REPLACEMENT_STATUSES },
      ]}
      columns={motorChassisColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteMotorChassisAction : undefined}
      deleteLabel="cases"
    />
  );
}
