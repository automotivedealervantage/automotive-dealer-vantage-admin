import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EmailComposer } from "@/components/EmailComposer";
import { FilterBar } from "@/components/FilterBar";
import { Card, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { defaultSubject, pendingClaims } from "@/server/modules/email";
import { queueEmailAction } from "@/server/modules/email.actions";
import { getStore } from "@/server/store";
import { EmailTabs } from "./tabs";

export const metadata: Metadata = { title: "Claim Email Follow-up" };

export default async function EmailFollowupsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  const sp = await readSP(searchParams);
  const scope = await formScope(user);
  const dealerId = user.role === "SUPER_ADMIN" ? sp.dealer ?? "" : user.dealerId ?? "";
  const store = getStore();
  const dealer = dealerId ? await store.get("dealers", dealerId) : null;
  const settings = dealer ? (await store.list("emailSettings", { dealerId: dealer.id }))[0] : undefined;
  const claims = dealer ? await pendingClaims(user, sp) : [];
  const query = user.role === "SUPER_ADMIN" && dealer ? `?dealer=${dealer.id}` : "";

  return (
    <>
      <PageHeader title="Claim Email Follow-up" description="Select pending Warranty, FSC and Other claims and prepare one follow-up email with full claim details, module-wise. Claims still on the way are requested for pre-settlement. Every email is kept in History." />
      <EmailTabs active="compose" query={query} />
      <Notice kind="warn">Email delivery is not connected yet. Prepared emails are saved as Queued and will be sent once the mail server (SMTP) is configured.</Notice>
      <Card flush>
        <FilterBar
          action="/email-followups"
          sp={sp}
          scopeMode={scope.mode}
          scope={scope.options}
          search="Claim no. or details"
          date="Claim date"
          selects={[{ name: "module", label: "Module", options: ["Warranty", "FSC", "Other"] }]}
        />
        {!dealer ? (
          <div className="empty">
            <strong>Select a dealer</strong>Choose the dealer whose pending claims you want to follow up, then Apply.
          </div>
        ) : (
          <>
            {!settings?.toEmails && (
              <div style={{ padding: "14px 16px 0" }}>
                <Notice kind="error">
                  No recipients are set for {dealer.name}. <Link href={`/email-followups/settings${query}`}>Set email recipients</Link> first.
                </Notice>
              </div>
            )}
            <EmailComposer
              claims={claims.map((c) => ({
                key: `${c.module}:${c.id}`,
                module: c.module,
                number: c.number,
                date: c.date,
                branch: c.branch,
                detail: c.detail,
                claimValue: c.claimValue,
                creditValue: c.creditValue,
                pendingValue: c.pendingValue,
                deliveryStatus: c.deliveryStatus ?? "",
                remark: c.remark ?? "",
                preSettlement: !!c.preSettlement,
              }))}
              dealerId={dealer.id}
              defaultSubject={defaultSubject(dealer.name)}
              recipients={settings ? { to: settings.toEmails, cc: settings.ccEmails } : null}
              action={queueEmailAction}
            />
          </>
        )}
      </Card>
    </>
  );
}
