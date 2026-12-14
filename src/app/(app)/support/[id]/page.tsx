import type { Metadata } from "next";
import { ActionButton } from "@/components/ActionButton";
import { Attachments } from "@/components/Attachments";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, Details, Notice, PageHeader, SavedNotice } from "@/components/ui";
import { formatTimestamp } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { canRaiseTicket, canRespondTicket } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { commentSections, responseSections, ticketHours } from "@/server/modules/support";
import { closeTicketAction, commentTicketAction, reopenTicketAction, respondTicketAction } from "@/server/modules/support.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { cloudinaryReady } from "@/server/cloudinary";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Ticket" };

export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("support");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const t = ensureVisible(user, await store.get("supportTickets", id));
  const [activity, names] = await Promise.all([store.list("ticketActivity", { ticketId: t.id }), nameMaps()]);
  const timeline = activity.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const respond = canRespondTicket(user);
  // closing is for the dealer / branch side only; anyone who sees the ticket can reopen a closed one
  const closed = t.status === "Closed";
  const time = ticketHours(t);
  const statusAction = closed ? (
    <ActionButton action={reopenTicketAction.bind(null, t.id)} label="Reopen ticket" icon="refresh" variant="primary" confirm="Reopen this ticket? It goes back to Open." />
  ) : canRaiseTicket(user) ? (
    <ActionButton action={closeTicketAction.bind(null, t.id)} label="Close ticket" icon="check" variant="success" confirm="Close this ticket? Do this when the issue is fixed. You can reopen it later." />
  ) : null;
  return (
    <>
      <PageHeader
        title={`${t.ticketNo} · ${t.subject}`}
        description={
          <>
            <Badge value={t.status} /> <Badge value={t.priority} /> · {t.issueCategory} · {names.branch.get(t.branchId)} ({names.dealer.get(t.dealerId)})
          </>
        }
        back={{ href: "/support", label: "Support" }}
        actions={statusAction}
      />
      {closed && <Notice kind="info">This ticket is closed. Reopen it to respond or add a message.</Notice>}
      <SavedNotice sp={sp} text="Ticket raised. Super Admin will respond here." />
      <SectionTabs
        tabs={[
          {
            key: "ticket",
            label: "Ticket",
            content: (
              <>
                <Card title="Ticket">
                  <Details
                    items={[
                      { label: "Raised by", value: `${t.raisedBy} (${t.raisedByRole})` },
                      { label: "Raised on", value: t.createdAt, type: "timestamp" },
                      { label: "Contact", value: `${t.contactPersonName} · ${t.contactMobile}` },
                      { label: "CC", value: t.ccEmails },
                      { label: "Resolved on", value: t.resolvedAt, type: "timestamp" },
                      { label: "Closed on", value: t.closedAt, type: "timestamp" },
                      { label: time.closed ? "Time taken (created to closed)" : "Open for", value: `${time.hours} hours` },
                      { label: "Email", value: t.emailStatus },
                    ]}
                  />
                  <p style={{ whiteSpace: "pre-wrap", marginTop: 14 }}>{t.description}</p>
                </Card>
              </>
            ),
          },
          {
            key: "files",
            label: "Attachments",
            content: (
              <>
                <Card title="Attachments" description="Screenshots and documents. Stored privately; links open only for users who can see this ticket.">
                  <Attachments entity="supportTickets" recordId={t.id} files={t.attachments ?? []} enabled={cloudinaryReady()} currentUser={user.username} isSuper={user.role === "SUPER_ADMIN"} />
                </Card>
              </>
            ),
          },
          {
            key: "activity",
            label: "Activity & reply",
            content: (
              <>
                <div className="grid-2">
                  <Card title="Activity">
                    <ul className="timeline">
                      {timeline.map((a) => (
                        <li key={a.id}>
                          <b>{a.actionType === "status" ? `${a.oldValue || "—"} → ${a.newValue}` : a.actionType.charAt(0).toUpperCase() + a.actionType.slice(1)}</b>
                          {a.actionType !== "status" && <div style={{ whiteSpace: "pre-wrap" }}>{a.message}</div>}
                          <small>
                            {a.actorUsername} ({a.actorRole}) · {formatTimestamp(a.createdAt)}
                          </small>
                        </li>
                      ))}
                    </ul>
                  </Card>
                  <div className="stack">
                    {respond && !closed && (
                      <Card title="Respond">
                        <EntityForm sections={responseSections} defaults={valuesFrom(responseSections, t)} action={respondTicketAction.bind(null, t.id)} submitLabel="Save response" />
                      </Card>
                    )}
                    {t.status !== "Closed" && (
                      <Card title={respond ? "Add a note" : "Follow up"} description={!respond && t.status === "Resolved" ? "Sending a message reopens this ticket." : undefined}>
                        <EntityForm sections={commentSections} action={commentTicketAction.bind(null, t.id)} submitLabel="Send message" />
                      </Card>
                    )}
                  </div>
                </div>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
