import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { canDelete } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { allowedDepartments, listOtherClaims, OTHER_CLAIM_STATUSES, OTHER_CLAIM_TYPES, otherClaimColumns } from "@/server/modules/otherClaims";
import { deleteOtherClaimsAction } from "@/server/modules/otherClaims.actions";

export const metadata: Metadata = { title: "Other Claim" };

export default async function OtherClaimsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("otherClaims");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listOtherClaims(user, sp), formScope(user)]);
  const depts = allowedDepartments(user);
  return (
    <ListLayout
      title="Other Claim"
      description={
        depts.length === 1
          ? `Promotion, activity and other company claims of the ${depts[0]} department. Status: Pending (not sent), Processing (sent), Credited (nothing pending).`
          : "Promotion, activity and other company claims for Sales and Service. Status: Pending (not sent), Processing (sent), Credited (nothing pending)."
      }
      path="/other-claims"
      sp={sp}
      exportKey="other-claims"
      newHref="/other-claims/new"
      newLabel="New other claim"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Document no., type, description"
      date="Claim date"
      selects={[
        { name: "status", label: "Status", options: OTHER_CLAIM_STATUSES },
        { name: "type", label: "Claim type", options: OTHER_CLAIM_TYPES },
        ...(depts.length > 1 ? [{ name: "department", label: "Department", options: depts }] : []),
      ]}
      columns={otherClaimColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteOtherClaimsAction : undefined}
      deleteLabel="other claims"
    />
  );
}
