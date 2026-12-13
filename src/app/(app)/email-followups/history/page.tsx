import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { EMAIL_MODULE_LABELS, emailLogColumns, listEmailLogs } from "@/server/modules/email";
import { EmailTabs } from "../tabs";

export const metadata: Metadata = { title: "Email sending history" };

export default async function EmailHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  const sp = await readSP(searchParams);
  const [rows, all, scope] = await Promise.all([listEmailLogs(user, sp), listEmailLogs(user, { dealer: sp.dealer, branch: sp.branch }), formScope(user)]);
  const senders = [...new Set(all.map((r) => String(r.sentByUser ?? "")).filter(Boolean))].sort();
  return (
    <>
      <PageHeader
        title="Email Follow-up"
        description="Every follow-up email with its modules, records, recipients and result. Open an email to see it as it was sent, or to send a failed one again."
        actions={
          <ButtonLink href={`/api/export/email-logs${queryString(sp)}`} icon="download">
            Export Excel
          </ButtonLink>
        }
      />
      <EmailTabs active="history" query={user.role === "SUPER_ADMIN" && sp.dealer ? `?dealer=${sp.dealer}` : ""} sender={user.role === "SUPER_ADMIN"} />
      <Card flush>
        <FilterBar
          action="/email-followups/history"
          sp={sp}
          scopeMode={scope.mode}
          scope={scope.options}
          search="Subject, recipient or record no."
          date="Created"
          selects={[
            { name: "module", label: "Module", options: Object.entries(EMAIL_MODULE_LABELS).map(([value, label]) => ({ value, label })) },
            { name: "status", label: "Status", options: ["Sent", "Failed", "Pending", "Queued"] },
            { name: "sender", label: "Sent by", options: senders },
          ]}
        />
        <DataTable columns={emailLogColumns} rows={rows} emptyText="No follow-up emails yet." />
      </Card>
    </>
  );
}
