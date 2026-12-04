import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { canDelete, isSuperAdmin } from "@/lib/permissions";
import { ACCIDENT_STATUSES } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { accidentColumns, listAccidents } from "@/server/modules/accident";
import { deleteAccidentsAction } from "@/server/modules/accident.actions";

export const metadata: Metadata = { title: "Accident Claim" };

export default async function AccidentClaimsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("accident");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listAccidents(user, sp), formScope(user)]);
  return (
    <ListLayout
      extraActions={
        isSuperAdmin(user) ? (
          <ButtonLink href="/uploads/accident" icon="upload">
            Bulk upload
          </ButtonLink>
        ) : undefined
      }
      title="Accident Claim"
      description="Insurance accident repairs from intimation and survey to final bill, payment and delivery. Claim numbers ACC01, ACC02 … per branch."
      path="/accident-claims"
      sp={sp}
      exportKey="accident-claims"
      newHref="/accident-claims/new"
      newLabel="New accident claim"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Claim no., reg. no., frame, customer, insurer"
      date="Vehicle in date"
      selects={[{ name: "status", label: "Status", options: ACCIDENT_STATUSES }]}
      columns={accidentColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteAccidentsAction : undefined}
      deleteLabel="accident claims"
    />
  );
}
