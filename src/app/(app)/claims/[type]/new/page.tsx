import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope } from "@/server/common";
import { DELIVERY_CONFIRM } from "@/lib/courier";
import { courierOptions } from "@/server/modules/courierDockets";
import { claimKind, claimSections } from "@/server/modules/claims";
import { createClaimAction } from "@/server/modules/claims.actions";

export const metadata: Metadata = { title: "New claim" };

export default async function NewClaimPage({ params }: { params: Promise<{ type: string }> }) {
  const kind = claimKind((await params).type);
  const user = await requireModule(kind.module);
  const [scope, courierNames] = await Promise.all([formScope(user), courierOptions(user)]);
  return (
    <>
      <PageHeader title={`New ${kind.type} claim`} back={{ href: `/claims/${kind.slug}`, label: kind.title }} />
      <Card>
        <Notice kind="info">
          The claim number ({kind.prefix}-NN) is generated automatically for the selected branch when you save. Credit details are entered later from the claim page.
        </Notice>
        <EntityForm sections={claimSections("create", true, kind.slug)} scope={scope} defaults={{ deliveryStatus: "On The Way" }} action={createClaimAction.bind(null, kind.slug)} dynamicOptions={{ courierName: courierNames }} confirm={DELIVERY_CONFIRM} claimScan submitLabel="Create claim" cancelHref={`/claims/${kind.slug}`} />
      </Card>
    </>
  );
}
