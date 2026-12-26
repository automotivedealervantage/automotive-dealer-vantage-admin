import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClaimDockets } from "@/components/ClaimDockets";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { DELIVERY_CONFIRM } from "@/lib/courier";
import { valuesFrom } from "@/lib/forms";
import { canAccess, canEditClaimCore } from "@/lib/permissions";
import { claimExtraCredit, claimPending, stageDays } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { courierOptions } from "@/server/modules/courierDockets";
import { claimKind, claimSections } from "@/server/modules/claims";
import { updateClaimAction } from "@/server/modules/claims.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Claim" };

export default async function ClaimPage({ params, searchParams }: { params: Promise<{ type: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const p = await params;
  const kind = claimKind(p.type);
  const user = await requireModule(kind.module);
  const sp = await readSP(searchParams);
  const claim = ensureVisible(user, await getStore().get("claims", p.id));
  if (claim.claimType !== kind.type) notFound();
  const [names, courierNames] = await Promise.all([nameMaps(), courierOptions(user, claim.dealerId)]);
  const canCore = canEditClaimCore(user);
  const sections = claimSections("edit", canCore, kind.slug, !!claim.deliveryDate);
  const pending = claimPending(claim.claimValue, claim.creditValue, claim.rejectionValue);
  return (
    <>
      <PageHeader
        title={`${kind.type} claim ${claim.invoiceNo}`}
        description={
          <>
            <Badge value={claim.status} /> · {names.branch.get(claim.branchId)} ({names.dealer.get(claim.dealerId)})
          </>
        }
        back={{ href: `/claims/${kind.slug}`, label: kind.title }}
      />
      <SavedNotice sp={sp} text="Claim created. Add credit details below when the credit is received." />
      <SectionTabs
        tabs={[
          {
            key: "summary",
            label: "Summary",
            content: (
              <>
                <Card title="Summary">
                  <Details
                    items={[
                      { label: "Claim value", value: claim.claimValue, type: "money" },
                      { label: "Credit value", value: claim.creditValue, type: "money" },
                      { label: "Rejection value", value: claim.rejectionValue, type: "money" },
                      { label: "Pending value", value: pending, type: "money" },
                      { label: "Extra credit", value: claimExtraCredit(claim.claimValue, claim.creditValue, claim.rejectionValue), type: "money" },
                      { label: "Delivery", value: claim.deliveryStatus, type: "badge" },
                      { label: "Age LR → delivery (days)", value: String(stageDays(claim.lrDate, claim.deliveryDate) ?? "") },
                      { label: "Age invoice → credit (days)", value: String(stageDays(claim.invoiceDate, claim.creditDate) ?? "") },
                      { label: "Credit date", value: claim.creditDate, type: "date" },
                      { label: "Last updated", value: claim.updatedAt, type: "timestamp" },
                    ]}
                  />
                </Card>
                {canAccess(user, "courierDockets") && <ClaimDockets claim={claim} />}
              </>
            ),
          },
          {
            key: "update",
            label: "Update claim",
            content: (
              <>
                <Card title="Update claim" description={canCore ? undefined : "Invoice date, SAP RSO no. and claim value can only be corrected by Super Admin."}>
                  <EntityForm
                    sections={sections}
                    calc="claim"
                    defaults={{ ...valuesFrom(sections, claim), branchId: claim.branchId }}
                    action={updateClaimAction.bind(null, kind.slug, claim.id)}
                    dynamicOptions={{ courierName: courierNames }}
                    confirm={DELIVERY_CONFIRM}
                    submitLabel="Save claim"
                  />
                </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
