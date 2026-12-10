import type { Metadata } from "next";
import { Attachments } from "@/components/Attachments";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { formatTimestamp } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { canRespondTicket } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { commentSections, responseSections } from "@/server/modules/support";
import { commentTicketAction, respondTicketAction } from "@/server/modules/support.actions";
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
      />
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
                    {respond && (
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
