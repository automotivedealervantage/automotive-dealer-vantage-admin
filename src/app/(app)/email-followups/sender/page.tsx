import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionButton } from "@/components/ActionButton";
import { EntityForm } from "@/components/EntityForm";
import { FilterBar } from "@/components/FilterBar";
import { Badge, Card, Details, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { senderSections } from "@/server/modules/emailModules";
import { saveSenderAction, setSenderEnabledAction, testSenderAction } from "@/server/modules/email.actions";
import { getStore } from "@/server/store";
import { EmailTabs } from "../tabs";

export const metadata: Metadata = { title: "Dealer email configuration" };

/** Super Admin only: each dealer's own sending mailbox (SMTP). */
export default async function SenderAccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  if (user.role !== "SUPER_ADMIN") redirect("/forbidden");
  const sp = await readSP(searchParams);
  const scope = await formScope(user);
  const store = getStore();
  const dealer = sp.dealer ? await store.get("dealers", sp.dealer) : null;
  const sender = dealer ? (await store.list("mailSenders", { dealerId: dealer.id }))[0] ?? null : null;
  const query = dealer ? `?dealer=${dealer.id}` : "";
  const keyMissing = (process.env.EMAIL_SECRET_KEY ?? "").length < 32;
  return (
    <>
      <PageHeader
        title="Dealer email configuration"
        description="Each dealer sends follow-up emails from its own email account. All branches of the dealer use it. Only Super Admin can see or change these settings; the password is stored encrypted and never shown again."
      />
      <EmailTabs active="sender" query={query} sender />
      <Card flush>
        <FilterBar action="/email-followups/sender" sp={{ dealer: sp.dealer }} scopeMode="super" scope={scope.options} dealerOnly />
      </Card>
      {keyMissing && <Notice kind="error">Email sending is not set up on this server: the EMAIL_SECRET_KEY environment setting is missing. Passwords cannot be saved until it is added.</Notice>}
      {!dealer ? (
        <Notice kind="info">Select a dealer to set up its sender email account.</Notice>
      ) : (
        <>
          {sender && (
            <Card
              title={`Sender account of ${dealer.name}`}
              actions={
                sender.enabled ? (
                  <ActionButton action={setSenderEnabledAction.bind(null, dealer.id, false)} label="Turn off" icon="close" confirm="Turn off this dealer's sender account? No follow-up emails can be sent for this dealer until it is turned on." />
                ) : (
                  <ActionButton action={setSenderEnabledAction.bind(null, dealer.id, true)} label="Turn on" icon="check" variant="primary" />
                )
              }
            >
              <Details
                items={[
                  { label: "Status", value: <Badge value={sender.status} /> },
                  { label: "Sender", value: `${sender.senderName} <${sender.senderEmail}>` },
                  { label: "SMTP server", value: `${sender.host}:${sender.port} (${sender.encryption})` },
                  { label: "Password", value: sender.passwordEnc ? "Saved (encrypted)" : "Not saved" },
                  { label: "Last tested", value: sender.testedAt, type: "timestamp" },
                  { label: "Last test result", value: sender.testResult },
                  { label: "Last changed by", value: sender.updatedBy },
                ]}
              />
            </Card>
          )}
          <Card title={sender ? "Change settings" : `Set up the sender account of ${dealer.name}`} description="Use the details given by the dealer's email provider (many providers need an app password and SMTP access turned on).">
            <EntityForm
              sections={senderSections(!!sender?.passwordEnc)}
              defaults={{
                senderName: sender?.senderName ?? dealer.name,
                senderEmail: sender?.senderEmail ?? "",
                host: sender?.host ?? "",
                port: String(sender?.port ?? 587),
                encryption: sender?.encryption ?? "STARTTLS",
                username: sender?.username ?? "",
                password: "",
                defaultCc: sender?.defaultCc ?? "",
                defaultBcc: sender?.defaultBcc ?? "",
              }}
              action={saveSenderAction.bind(null, dealer.id)}
              submitLabel="Save sender account"
              clearOnSuccess={["password"]}
            />
          </Card>
          {sender && (
            <Card title="Send a test email" description="Sends a short test message from this account. A successful test makes the account Active.">
              <EntityForm sections={[{ fields: [{ name: "testTo", label: "Send the test to", type: "email", required: true, maxLength: 254 }] }]} defaults={{ testTo: "" }} action={testSenderAction.bind(null, dealer.id)} submitLabel="Send test email" />
            </Card>
          )}
        </>
      )}
    </>
  );
}
