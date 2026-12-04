import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { FilterBar } from "@/components/FilterBar";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { canEditEmailSettings, emailSettingsSections } from "@/server/modules/email";
import { saveEmailSettingsAction } from "@/server/modules/email.actions";
import { getStore } from "@/server/store";
import { EmailTabs } from "../tabs";

export const metadata: Metadata = { title: "Email settings" };

export default async function EmailSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  const sp = await readSP(searchParams);
  const scope = await formScope(user);
  const dealerId = user.role === "SUPER_ADMIN" ? sp.dealer ?? "" : user.dealerId ?? "";
  const store = getStore();
  const dealer = dealerId ? await store.get("dealers", dealerId) : null;
  const settings = dealer ? (await store.list("emailSettings", { dealerId: dealer.id }))[0] : undefined;
  const editable = canEditEmailSettings(user);
  const query = user.role === "SUPER_ADMIN" && dealer ? `?dealer=${dealer.id}` : "";
  return (
    <>
      <PageHeader title="Claim Email Follow-up" description="Recipients of claim follow-up emails, set once per dealer." />
      <EmailTabs active="settings" query={query} />
      {user.role === "SUPER_ADMIN" && (
        <Card flush>
          <FilterBar action="/email-followups/settings" sp={{ dealer: sp.dealer }} scopeMode="super" scope={scope.options} dealerOnly />
        </Card>
      )}
      <div style={{ marginTop: 16 }}>
        {!dealer ? (
          <Notice kind="info">Select a dealer to see or change its email recipients.</Notice>
        ) : editable ? (
          <Card title={`Recipients for ${dealer.name}`}>
            <EntityForm sections={emailSettingsSections} defaults={{ toEmails: settings?.toEmails ?? "", ccEmails: settings?.ccEmails ?? "" }} action={saveEmailSettingsAction.bind(null, dealer.id)} submitLabel="Save recipients" />
          </Card>
        ) : (
          <Card title={`Recipients for ${dealer.name}`} description="Only Super Admin or the dealer's Admin login can change these.">
            <Details
              items={[
                { label: "To", value: settings?.toEmails },
                { label: "CC", value: settings?.ccEmails },
              ]}
            />
          </Card>
        )}
      </div>
    </>
  );
}
