import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { canDelete, isSuperAdmin } from "@/lib/permissions";
import { CLAIM_STATUSES, DELIVERY_STATUSES } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { claimColumns, claimKind, listClaims } from "@/server/modules/claims";
import { deleteClaimsAction } from "@/server/modules/claims.actions";

export async function generateMetadata({ params }: { params: Promise<{ type: string }> }): Promise<Metadata> {
  const { type } = await params;
  return { title: type === "fsc" ? "FSC Claim" : "Warranty Claim" };
}

export default async function ClaimsPage({ params, searchParams }: { params: Promise<{ type: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const kind = claimKind((await params).type);
  const user = await requireModule(kind.module);
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listClaims(user, kind.type, kind.slug, sp), formScope(user)]);
  return (
    <ListLayout
      extraActions={
        isSuperAdmin(user) ? (
          <ButtonLink href={`/uploads/${kind.slug}`} icon="upload">
            Bulk upload
          </ButtonLink>
        ) : undefined
      }
      title={kind.title}
      description={`${kind.type} claims with automatic numbers (${kind.prefix}-01, ${kind.prefix}-02 …) per branch. Pending = claim − credit − rejection.`}
      path={`/claims/${kind.slug}`}
      sp={sp}
      exportKey={`claims-${kind.slug}`}
      newHref={`/claims/${kind.slug}/new`}
      newLabel={`New ${kind.type} claim`}
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Claim no., SAP RSO, LR no., courier"
      date="Invoice date"
      selects={[
        { name: "status", label: "Status", options: CLAIM_STATUSES },
        { name: "delivery", label: "Delivery", options: DELIVERY_STATUSES },
      ]}
      columns={claimColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteClaimsAction : undefined}
      deleteLabel="claims"
    />
  );
}
