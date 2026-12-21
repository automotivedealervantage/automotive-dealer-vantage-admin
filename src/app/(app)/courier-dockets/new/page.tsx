import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { Card, Notice, PageHeader } from "@/components/ui";
import { DELIVERY_CONFIRM } from "@/lib/courier";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { claimHrefOf, claimNoOf, courierOptions, docketClaim, docketSections, DOCKET_SOURCES } from "@/server/modules/courierDockets";
import { addDocketAction } from "@/server/modules/courierDockets.actions";

export const metadata: Metadata = { title: "Add dispatch" };

/** A further separate dispatch of a claim (opened from the claim). */
export default async function NewDocketPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("courierDockets");
  const sp = await readSP(searchParams);
  const found = await docketClaim(user, sp.claim ?? "");
  if (!found) notFound();
  const { claim, source } = found;
  const back = claimHrefOf(claim);
  const label = `${DOCKET_SOURCES[source].label} ${claimNoOf(claim)}`;
  return (
    <>
      <PageHeader title="Add dispatch" description={label} back={{ href: back, label }} />
      <Card>
        <Notice kind="info">Use this for a separate courier dispatch of this claim. To correct a docket already entered, open that docket instead.</Notice>
        <EntityForm sections={docketSections(false)} dynamicOptions={{ courierName: await courierOptions(user, claim.dealerId) }} action={addDocketAction.bind(null, sp.claim ?? "")} confirm={DELIVERY_CONFIRM} submitLabel="Add dispatch" cancelHref={back} />
      </Card>
    </>
  );
}
