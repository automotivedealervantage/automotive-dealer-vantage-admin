import type { Metadata } from "next";
import { Badge, Card, Details, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { notFound } from "next/navigation";
import { canSeeEmailLog, emailBody } from "@/server/modules/email";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Follow-up email" };

export default async function EmailLogPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const log = ensureVisible(user, await store.get("emailLogs", id));
  if (!canSeeEmailLog(user, log)) notFound();
  const dealer = await store.get("dealers", log.dealerId);
  return (
    <>
      <PageHeader title={log.subject} description={<Badge value={log.status} />} back={{ href: "/email-followups/history", label: "Email history" }} />
      {sp.saved && <Notice kind="success">Follow-up email prepared and saved as Queued. It will be delivered once email sending is connected.</Notice>}
      <div className="stack">
        <Card title="Email">
          <Details
            items={[
              { label: "To", value: log.toEmails },
              { label: "CC", value: log.ccEmails },
              { label: "Prepared by", value: `${log.sentBy} (${log.sentByRole})` },
              { label: "Prepared on", value: log.createdAt, type: "timestamp" },
              { label: "Claims", value: String(log.claims.length) },
              { label: "Total pending", value: log.totalPending, type: "money" },
              { label: "Status", value: log.status, type: "badge" },
              { label: "Delivery note", value: log.error },
            ]}
          />
        </Card>
        <Card title="Message preview">
          <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0, lineHeight: 1.6 }}>{emailBody(dealer?.name ?? "", log.claims, log.note, log.sentBy)}</pre>
        </Card>
      </div>
    </>
  );
}
