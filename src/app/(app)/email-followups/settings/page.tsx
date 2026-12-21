import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { FilterBar } from "@/components/FilterBar";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { canEditEmailSettings } from "@/server/modules/email";
import { recipientSections, RECIPIENT_MODULES } from "@/server/modules/emailModules";
import { saveEmailSettingsAction } from "@/server/modules/email.actions";
import { getStore } from "@/server/store";
import { EmailTabs } from "../tabs";

export const metadata: Metadata = { title: "Email recipients" };

export default async function EmailSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  const sp = await readSP(searchParams);
  const scope = await formScope(user);
  const dealerId = user.role === "SUPER_ADMIN" ? sp.dealer ?? "" : user.dealerId ?? "";
  const store = getStore();
  const dealer = dealerId ? await store.get("dealers", dealerId) : null;
  const [settings, sender] = dealer ? await Promise.all([store.list("emailSettings", { dealerId: dealer.id }).then((l) => l[0]), store.list("mailSenders", { dealerId: dealer.id }).then((l) => l[0])]) : [undefined, undefined];
  const editable = canEditEmailSettings(user);
  const query = user.role === "SUPER_ADMIN" && dealer ? `?dealer=${dealer.id}` : "";
  const defaults: Record<string, string> = { toEmails: settings?.toEmails ?? "", ccEmails: settings?.ccEmails ?? "", courierReminderDays: settings?.courierReminderDays ? String(settings.courierReminderDays) : "" };
  for (const m of RECIPIENT_MODULES) {
    defaults[`to_${m.key}`] = settings?.modules?.[m.key]?.to ?? "";
    defaults[`cc_${m.key}`] = settings?.modules?.[m.key]?.cc ?? "";
  }
  return (
    <>
      <PageHeader title="Email Follow-up" description="Who receives each module's follow-up emails, set once per dealer. Modules with the same To are sent together in one email; different recipients get separate emails." />
      <EmailTabs active="settings" query={query} sender={user.role === "SUPER_ADMIN"} />
      {user.role === "SUPER_ADMIN" && (
        <Card flush>
          <FilterBar action="/email-followups/settings" sp={{ dealer: sp.dealer }} scopeMode="super" scope={scope.options} dealerOnly />
        </Card>
      )}
      <div className="stack" style={{ marginTop: 16 }}>
        {!dealer ? (
          <Notice kind="info">Select a dealer to see or change its email recipients.</Notice>
        ) : (
          <>
            <Card title="Sender account" description="Set by Super Admin. Emails of all branches are sent from this account.">
              <Details
                items={[
                  { label: "Sender", value: sender ? `${sender.senderName} <${sender.senderEmail}>` : "Not set up yet" },
                  { label: "Status", value: sender ? sender.status : "", type: "badge" },
                ]}
              />
            </Card>
            {editable ? (
              <Card title={`Recipients for ${dealer.name}`}>
                <EntityForm sections={recipientSections} defaults={defaults} action={saveEmailSettingsAction.bind(null, dealer.id)} submitLabel="Save recipients" />
              </Card>
            ) : (
              <Card title={`Recipients for ${dealer.name}`} description="Only Super Admin or the dealer's Admin login can change these.">
                <Details
                  items={[
                    { label: "Courier docket reminder", value: settings?.courierReminderDays ? `${settings.courierReminderDays} days after dispatch` : "Off" },
                    { label: "Claims: To", value: settings?.toEmails },
                    { label: "Claims: CC", value: settings?.ccEmails },
                    ...RECIPIENT_MODULES.map((m) => ({ label: `${m.label}: To`, value: settings?.modules?.[m.key]?.to })),
                  ]}
                />
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}
