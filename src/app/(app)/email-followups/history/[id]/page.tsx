import type { Metadata } from "next";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, Details, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { notFound } from "next/navigation";
import { money } from "@/lib/format";
import type { EmailLogClaim } from "@/lib/types";
import { canSeeEmailLog, emailClosing, emailColumns, emailGroups, emailIntro, emailTotals, withClaimDetails } from "@/server/modules/email";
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
  const [dealer, claims] = await Promise.all([store.get("dealers", log.dealerId), withClaimDetails(log.claims)]);
  const totals = emailTotals(claims);
  return (
    <>
      <PageHeader title={log.subject} description={<Badge value={log.status} />} back={{ href: "/email-followups/history", label: "Email history" }} />
      {sp.saved && <Notice kind="success">Follow-up email prepared and saved as Queued. It will be delivered once email sending is connected.</Notice>}
      <SectionTabs
        tabs={[
          {
            key: "email",
            label: "Email",
            content: (
              <>
                <Card title="Email">
                  <Details
                    items={[
                      { label: "To", value: log.toEmails },
                      { label: "CC", value: log.ccEmails },
                      { label: "Prepared by", value: `${log.sentBy} (${log.sentByRole})` },
                      { label: "Prepared on", value: log.createdAt, type: "timestamp" },
                      { label: "Claims", value: String(log.claims.length) },
                      { label: "Total value", value: totals.totalValue, type: "money" },
                      { label: "Pending value", value: totals.pendingValue, type: "money" },
                      { label: "Pre-settlement value", value: totals.preSettlementValue, type: "money" },
                      { label: "Status", value: log.status, type: "badge" },
                      { label: "Delivery note", value: log.error },
                    ]}
                  />
                </Card>
              </>
            ),
          },
          {
            key: "preview",
            label: "Message preview",
            content: (
              <>
                <Card title="Message preview" description="As the company claim team will receive it.">
                  <EmailPreview dealerName={dealer?.name ?? ""} claims={claims} note={log.note} sender={log.sentBy} />
                </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}

function EmailPreview({ dealerName, claims, note, sender }: { dealerName: string; claims: EmailLogClaim[]; note: string; sender: string }) {
  const totals = emailTotals(claims);
  return (
    <div className="email-preview">
      {emailIntro(dealerName, totals).map((t, i) => (
        <p key={i}>{t}</p>
      ))}
      <table className="email-table">
        <thead>
          <tr>
            <th>Total value</th>
            <th>Pending value</th>
            <th>Pre-settlement value</th>
            <th>Claims</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="num">{money(totals.totalValue)}</td>
            <td className="num fw-bold">{money(totals.pendingValue)}</td>
            <td className="num">{money(totals.preSettlementValue)}</td>
            <td className="num">{totals.count}</td>
          </tr>
        </tbody>
      </table>
      {emailGroups(claims).map((g) => {
        const cols = emailColumns(g.module);
        const lead = cols.findIndex((c) => c.label === "Claim value");
        return (
          <section key={g.module}>
            <h3>{g.title}</h3>
            <div className="table-wrap">
              <table className="email-table">
                <thead>
                  <tr>
                    {cols.map((c) => (
                      <th key={c.label} className={c.num ? "num" : undefined}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {g.claims.map((c, i) => (
                    <tr key={c.id} className={c.preSettlement ? "is-presettle" : undefined}>
                      {cols.map((col) => (
                        <td key={col.label} className={col.num ? "num" : undefined}>
                          {col.value(c, i)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="email-total">
                    <td colSpan={lead}>Total ({g.totals.count})</td>
                    <td className="num">{money(g.totals.totalValue)}</td>
                    <td />
                    <td />
                    <td className="num">{money(g.totals.pendingValue)}</td>
                    <td>{g.totals.preSettlementValue ? `Pre-settlement ${money(g.totals.preSettlementValue)}` : ""}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      {note && <p>{note}</p>}
      {emailClosing(dealerName, sender).map((t, i) => (
        <p key={i} className={i > 0 ? "email-sign" : undefined}>
          {t}
        </p>
      ))}
    </div>
  );
}
