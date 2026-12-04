import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { Badge, Card, PageHeader, SavedNotice } from "@/components/ui";
import { formatDate, todayIST } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { otherClaimDepartmentFilter } from "@/lib/permissions";
import { otherClaimView } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { otherClaimSections } from "@/server/modules/otherClaims";
import { updateOtherClaimAction } from "@/server/modules/otherClaims.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Other claim" };

export default async function OtherClaimPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("otherClaims");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const claim = ensureVisible(user, await getStore().get("otherClaims", id));
  const dept = otherClaimDepartmentFilter(user);
  if (dept && claim.claimDepartment !== dept) notFound();
  const names = await nameMaps();
  const view = otherClaimView(claim, todayIST());
  const sections = otherClaimSections(user);
  return (
    <>
      <PageHeader
        title={`${claim.claimType}${claim.documentsNo ? ` · ${claim.documentsNo}` : ""}`}
        description={
          <>
            <Badge value={view.claimStatus} /> · {claim.claimDepartment} · {formatDate(claim.claimDate)} · {names.branch.get(claim.branchId)} ({names.dealer.get(claim.dealerId)})
          </>
        }
        back={{ href: "/other-claims", label: "Other Claim" }}
      />
      <SavedNotice sp={sp} text="Other claim created." />
      <Card title="Update other claim">
        <EntityForm sections={sections} calc="otherClaim" defaults={{ ...valuesFrom(sections, claim), branchId: claim.branchId }} action={updateOtherClaimAction.bind(null, claim.id)} submitLabel="Save claim" />
      </Card>
    </>
  );
}
