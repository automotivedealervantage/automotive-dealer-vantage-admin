import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { formatTimestamp } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { billingDealerId, canEditMasters } from "@/server/modules/vehicleBilling";
import { configSections, rejectionConfig } from "@/server/modules/warrantyRejections";
import { saveRejectionConfigAction } from "@/server/modules/warrantyRejections.actions";
import { getStore } from "@/server/store";
import { DealerPicker } from "../../vehicle-billing/masters/DealerPicker";

export const metadata: Metadata = { title: "Warranty rejection settings" };

export default async function RejectionSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyRejections");
  const sp = await readSP(searchParams);
  const dealerId = billingDealerId(user, sp.dealer);
  const header = <PageHeader title="Warranty rejection settings" description="Contact and policy of the dealer. Changes apply to new letters only; issued letters keep the values they were made with." back={{ href: "/warranty-rejections", label: "Warranty Rejection" }} />;
  if (!dealerId) {
    const dealers = (await getStore().list("dealers")).sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        {header}
        <DealerPicker dealers={dealers} value="" path="/warranty-rejections/settings" />
      </>
    );
  }
  const cfg = await rejectionConfig(dealerId);
  return (
    <>
      {header}
      {cfg.approvedBy ? (
        <Notice>
          Last approved by {cfg.approvedBy} on {formatTimestamp(cfg.approvedAt)}.
        </Notice>
      ) : (
        <Notice kind="warn">Not approved yet: letters can be previewed but not issued until the dealer login saves this page.</Notice>
      )}
      <Card title="Settings">
        {canEditMasters(user) ? (
          <EntityForm sections={configSections} defaults={{ ...valuesFrom(configSections, cfg), approved: "" }} action={saveRejectionConfigAction.bind(null, dealerId)} submitLabel="Save and approve" clearOnSuccess={["approved"]} />
        ) : (
          <Details
            items={[
              { label: "Contact person", value: cfg.contactName },
              { label: "Contact mobile", value: cfg.contactMobile },
              { label: "Grace days", value: String(cfg.graceDays) },
              { label: "Due KM", value: cfg.dueKm },
              { label: "Decision text", value: cfg.decisionText },
            ]}
          />
        )}
      </Card>
    </>
  );
}
