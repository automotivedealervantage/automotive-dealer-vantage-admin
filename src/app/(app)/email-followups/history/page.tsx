import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { emailLogColumns, listEmailLogs } from "@/server/modules/email";
import { EmailTabs } from "../tabs";

export const metadata: Metadata = { title: "Email history" };

export default async function EmailHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  const sp = await readSP(searchParams);
  const [rows, scope] = await Promise.all([listEmailLogs(user, sp), formScope(user)]);
  return (
    <>
      <PageHeader
        title="Claim Email Follow-up"
        description="Every prepared follow-up email with its claims and status."
        actions={
          <ButtonLink href={`/api/export/email-logs${queryString(sp)}`} icon="download">
            Export Excel
          </ButtonLink>
        }
      />
      <EmailTabs active="history" query={user.role === "SUPER_ADMIN" && sp.dealer ? `?dealer=${sp.dealer}` : ""} />
      <Card flush>
        <FilterBar action="/email-followups/history" sp={sp} scopeMode={scope.mode} scope={scope.options} search="Subject, user or claim no." date="Created" selects={[{ name: "status", label: "Status", options: ["Queued", "Sent", "Failed"] }]} />
        <DataTable columns={emailLogColumns} rows={rows} emptyText="No follow-up emails prepared yet." />
      </Card>
    </>
  );
}
