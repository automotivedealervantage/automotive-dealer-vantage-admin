import type { Metadata } from "next";
import { Notice, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { scopeOptions } from "@/server/scope";
import { billingDealerId } from "@/server/modules/vehicleBilling";
import { letterSender, warrantyRecipients } from "@/server/modules/warrantyLetters";
import { getStore } from "@/server/store";
import { DealerPicker } from "../../vehicle-billing/masters/DealerPicker";
import { LetterForm } from "./LetterForm";

export const metadata: Metadata = { title: "New warranty letter" };

/** Type → recipient → frame number → check details → preview → generate. */
export default async function NewWarrantyLetterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyLetters");
  const sp = await readSP(searchParams);
  const dealerId = billingDealerId(user, sp.dealer);
  const header = <PageHeader title="New warranty letter" description="Tyre or Aux Battery warranty request to a vendor. Only the subject differs." back={{ href: "/warranty-letters", label: "Warranty Letters" }} />;
  if (!dealerId) {
    const dealers = (await getStore().list("dealers")).sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        {header}
        <DealerPicker dealers={dealers} value="" path="/warranty-letters/new" />
      </>
    );
  }
  const [recipients, sender, scope] = await Promise.all([warrantyRecipients(dealerId), letterSender(dealerId), scopeOptions(user)]);
  const branches = user.role === "BRANCH" ? [] : scope.branches.filter((b) => b.dealerId === dealerId).map((b) => ({ value: b.id, label: b.name }));
  const active = recipients.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name, address: r.address }));
  return (
    <>
      {header}
      {(!sender.name || !sender.address) && <Notice kind="warn">Dealer address is missing, so a letter cannot be made yet. The dealer login fills it in Vehicle Billing → Billing Masters → Seller details.</Notice>}
      <LetterForm
        dealerId={dealerId}
        recipients={active}
        recipientsHref={`/warranty-letters/recipients?dealer=${dealerId}`}
        branches={branches}
        fixedBranch={user.role === "BRANCH" ? user.branchId ?? "" : ""}
        sender={sender}
        today={todayIST()}
      />
    </>
  );
}
