import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { EmailHtml } from "@/components/email/EmailHtml";
import { ResendEmail } from "@/components/email/ResendEmail";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, Details, Notice, PageHeader } from "@/components/ui";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { canSeeEmailLog, EMAIL_MODULE_LABELS, emailClosing, emailIntro, emailTotals, logModules, withClaimDetails } from "@/server/modules/email";
import { renderEmailHtml, type EmailContent } from "@/server/modules/emailCompose";
import { findDocket } from "@/server/modules/courierDockets";
import { claimSection, followUpSections } from "@/server/modules/emailModules";
import { valuesFrom } from "@/lib/forms";
import { resendEmailAction, saveFollowUpAction } from "@/server/modules/email.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Follow-up email" };

export default async function EmailLogPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("emailFollowups");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const log = ensureVisible(user, await store.get("emailLogs", id));
  if (!canSeeEmailLog(user, log)) notFound();
  const [dealer, names, resends] = await Promise.all([store.get("dealers", log.dealerId), nameMaps(), store.list("emailLogs", { dealerId: log.dealerId, resentFrom: log.id })]);
  const dealerName = dealer?.name ?? "";

  // the email as it was sent (older claim emails: rebuilt from the claims kept with them)
  let content: EmailContent;
  if (log.sections) content = { intro: log.intro ?? "", sections: log.sections, closing: log.closing ?? "" };
  else {
    const claims = await withClaimDetails(log.claims);
    const [first, ...rest] = emailClosing(dealerName, log.sentBy);
    content = {
      intro: [...emailIntro(dealerName, emailTotals(claims)), ...(log.note ? [log.note] : [])].join("\n\n"),
      sections: (["Warranty", "FSC", "Other"] as const).map((m) => claims.filter((c) => c.module === m)).filter((l) => l.length).map((l) => claimSection(l)),
      closing: `${first}\n\n${rest.join("\n")}`,
    };
  }
  const html = renderEmailHtml(content);
  const records = log.records ?? log.claims.map((c) => ({ module: c.module, id: c.id, reference: c.number, branchId: log.branchId }));
  // linked dockets as they are now (null = removed with its claim)
  const dockets = new Map(await Promise.all(records.filter((r) => r.module === "courier").map(async (r) => [r.id, (await findDocket(user, r.id))?.docket ?? null] as const)));
  const canResend = log.status === "Failed" || log.status === "Queued" || log.status === "Sent";

  return (
    <>
      <PageHeader title={log.subject} description={<Badge value={log.status} />} back={{ href: "/email-followups/history", label: "Sending history" }} />
      {sp.saved && <Notice kind="success">Follow-up email saved.</Notice>}
      {log.status === "Queued" && <Notice kind="warn">This email was prepared before email sending was connected, so it was never sent. Use Send now to send it from the dealer&apos;s sender account.</Notice>}
      {log.resentFrom && (
        <Notice kind="info">
          This is a re-send of <Link href={`/email-followups/history/${log.resentFrom}`}>an earlier email</Link>.
        </Notice>
      )}
      {resends.length > 0 && (
        <Notice kind="info">
          Sent again: {resends.map((r, i) => (
            <span key={r.id}>
              {i > 0 && ", "}
              <Link href={`/email-followups/history/${r.id}`}>{`${new Date(r.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} (${r.status})`}</Link>
            </span>
          ))}
        </Notice>
      )}
      <SectionTabs
        tabs={[
          {
            key: "email",
            label: "Email",
            content: (
              <>
                <Card title="Email" actions={canResend ? <ResendEmail action={resendEmailAction.bind(null, log.id)} status={log.status} /> : undefined}>
                  <Details
                    items={[
                      { label: "Status", value: log.status, type: "badge" },
                      { label: "From", value: log.senderEmail ? `${log.senderName ?? ""} <${log.senderEmail}>` : "" },
                      { label: "To", value: log.toEmails },
                      { label: "CC", value: log.ccEmails },
                      { label: "BCC", value: log.bccEmails },
                      { label: "Modules", value: logModules(log).map((m) => EMAIL_MODULE_LABELS[m] ?? m).join(", ") },
                      { label: "Records", value: String(records.length) },
                      { label: "Dealer", value: dealerName },
                      { label: "Branch", value: log.branchId ? names.branch.get(log.branchId) : "All selected branches" },
                      { label: "By", value: `${log.sentBy} (${log.sentByRole})` },
                      { label: "Created", value: log.createdAt, type: "timestamp" },
                      { label: "Sent at", value: log.sentAt, type: "timestamp" },
                      { label: "Mail server reference", value: log.messageId },
                      { label: "Delivery note", value: log.error },
                    ]}
                  />
                </Card>
              </>
            ),
          },
          {
            key: "preview",
            label: "Message",
            content: (
              <Card title="Message" description="As the recipients receive it.">
                <EmailHtml html={html} tall />
              </Card>
            ),
          },
          log.hasDockets && {
            key: "followup",
            label: "Follow-up",
            content: (
              <Card title="Follow-up" description="Kept with this email; the email itself is not changed.">
                <EntityForm sections={followUpSections} defaults={valuesFrom(followUpSections, log)} action={saveFollowUpAction.bind(null, log.id)} submitLabel="Save follow-up" />
              </Card>
            ),
          },
          {
            key: "records",
            label: "Records",
            count: records.length,
            content: (
              <Card flush>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Module</th>
                        <th>Reference</th>
                        <th>Branch</th>
                        {dockets.size > 0 && <th>Docket now</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {records.map((r) => (
                        <tr key={`${r.module}:${r.id}`}>
                          <td>{EMAIL_MODULE_LABELS[r.module] ?? r.module}</td>
                          <td>{dockets.get(r.id) && canAccess(user, "courierDockets") ? <Link href={`/courier-dockets/${r.id}`}>{r.reference}</Link> : r.reference}</td>
                          <td>{names.branch.get(r.branchId) ?? ""}</td>
                          {dockets.size > 0 && <td>{dockets.get(r.id) ? `${dockets.get(r.id)!.status}, ${dockets.get(r.id)!.days ?? "—"} days` : r.module === "courier" ? "Removed" : ""}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
