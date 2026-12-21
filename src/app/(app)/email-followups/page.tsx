import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EmailWorkspace } from "@/components/email/EmailWorkspace";
import { DataTable } from "@/components/DataTable";
import { FilterBar } from "@/components/FilterBar";
import { Card, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { docketReminders, reminderColumns } from "@/server/modules/courierDockets";
import { moduleRecipients, usableSender } from "@/server/modules/emailCompose";
import { emailModulesFor, loadEmailRecords, type EmailModuleKey } from "@/server/modules/emailModules";
import { prepareEmailsAction, sendEmailsAction } from "@/server/modules/email.actions";
import { getStore } from "@/server/store";
import { EmailTabs } from "./tabs";

export const metadata: Metadata = { title: "Email Follow-up" };

export default async function EmailFollowupsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  const sp = await readSP(searchParams);
  const scope = await formScope(user);
  const dealerId = user.role === "SUPER_ADMIN" ? sp.dealer ?? "" : user.dealerId ?? "";
  const store = getStore();
  const dealer = dealerId ? await store.get("dealers", dealerId) : null;
  const available = emailModulesFor(user);
  const chosen = (sp.modules ?? "").split(",").filter((k): k is EmailModuleKey => available.some((m) => m.key === k));
  const [settings, sender, records] = dealer
    ? await Promise.all([
        store.list("emailSettings", { dealerId: dealer.id }).then((l) => l[0]),
        store.list("mailSenders", { dealerId: dealer.id }).then((l) => l[0] ?? null),
        chosen.length ? loadEmailRecords(user, sp, chosen) : Promise.resolve([]),
      ])
    : [undefined, null, []];
  const usable = usableSender(sender);
  const reminders = dealer ? await docketReminders(user, dealer.id, sp.branch) : [];
  const picked = records.find((r) => r.key === `courier:${sp.pick}`)?.key;
  const query = user.role === "SUPER_ADMIN" && dealer ? `?dealer=${dealer.id}` : "";

  return (
    <>
      <PageHeader
        title="Email Follow-up"
        description="One place to follow up records of several modules by email. Select modules and records, check the emails (split by recipient), then send them from the dealer's own email account. Every email is kept in Sending history."
      />
      <EmailTabs active="compose" query={query} sender={user.role === "SUPER_ADMIN"} />
      <Card flush>
        <FilterBar
          action="/email-followups"
          sp={sp}
          scopeMode={scope.mode}
          scope={scope.options}
          search="Reference or details"
          date="Record date"
          hidden={sp.modules ? { modules: sp.modules } : {}}
        />
      </Card>
      {!dealer ? (
        <Notice kind="info">Select the dealer whose records you want to follow up, then Apply.</Notice>
      ) : (
        <>
          {!usable.ok && (
            <Notice kind="warn">
              {usable.error}
              {user.role === "SUPER_ADMIN" && (
                <>
                  {" "}
                  <Link href={`/email-followups/sender${query}`}>Open sender account</Link>
                </>
              )}
            </Notice>
          )}
          {usable.ok && (
            <Notice kind="info">
              Emails are sent from <b>{usable.sender.senderName}</b> &lt;{usable.sender.senderEmail}&gt;, the sender account of {dealer.name}.
            </Notice>
          )}
          {sp.pick && !picked && <Notice kind="warn">This docket is already delivered, or is not available to you.</Notice>}
          {reminders.length > 0 && !picked && (
            <div style={{ marginBottom: 16 }}>
              <Card title={`Courier docket reminders (${reminders.length})`} description="Dockets that need a follow-up now. Open one to prepare its email; nothing is sent until you send it." flush>
                <DataTable columns={reminderColumns} rows={reminders} initialPageSize={10} />
              </Card>
            </div>
          )}
          <EmailWorkspace
            key={`${dealer.id}|${sp.branch ?? ""}|${sp.modules ?? ""}|${sp.q ?? ""}|${sp.from ?? ""}|${sp.to ?? ""}|${picked ?? ""}`}
            dealerId={dealer.id}
            branch={sp.branch ?? ""}
            modules={available.map((m) => ({ key: m.key, label: m.label, rule: m.rule, to: moduleRecipients(settings, m.key).to }))}
            selectedModules={chosen}
            records={records.map((r) => ({ key: r.key, module: r.module, reference: r.reference, date: r.date, branch: r.branch, status: r.status, summary: r.summary }))}
            picked={picked}
            sender={usable.ok ? { usable: true, message: "" } : { usable: false, message: usable.error }}
            prepare={prepareEmailsAction}
            send={sendEmailsAction}
          />
        </>
      )}
    </>
  );
}
