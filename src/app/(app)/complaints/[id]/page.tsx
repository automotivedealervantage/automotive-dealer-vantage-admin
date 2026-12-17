import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/ActionButton";
import Link from "@/components/AppLink";
import { Attachments } from "@/components/Attachments";
import { AssignComplaintForm, ResolveComplaintForm } from "@/components/ComplaintForms";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { canSeeComplaint, MAX_MESSAGE, stars, workedLabel } from "@/lib/complaints";
import { formatTimestamp } from "@/lib/dates";
import { canAccess } from "@/lib/permissions";
import type { ComplaintEvent } from "@/lib/types";
import { requireModule } from "@/server/auth/dal";
import { cloudinaryReady } from "@/server/cloudinary";
import { complaintEmployees, complaintEvents, previousComplaints, workClock } from "@/server/modules/complaints";
import { internalRemarkAction, publicReplyAction, startComplaintAction } from "@/server/modules/complaints.actions";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Customer complaint" };

function EventLine({ e }: { e: ComplaintEvent }) {
  switch (e.type) {
    case "Assigned":
    case "Reassigned":
      return (
        <div>
          {e.before ? `${e.before} → ` : ""}
          {e.after} ({e.text})
        </div>
      );
    case "Resolved":
      return <div>{`Resolved by ${e.after}\n${e.text}`}</div>;
    case "Closed":
      return <div>{`${stars(e.rating ?? 0)} ${e.rating}/5${e.text ? `\n${e.text}` : ""}`}</div>;
    default:
      return e.text ? <div>{e.text}</div> : null;
  }
}

const messageField = (label: string, hint: string) => [{ fields: [{ name: "message", label, type: "textarea" as const, required: true, maxLength: MAX_MESSAGE, hint }] }];

export default async function ComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("complaints");
  const { id } = await params;
  const c = ensureVisible(user, await getStore().get("complaints", id));
  if (!canSeeComplaint(user, c)) notFound();
  const working = c.status === "Open" || c.status === "In Process";
  const [events, previous, employees] = await Promise.all([complaintEvents(c), previousComplaints(user, c), working ? complaintEmployees(user, c) : []]);
  const work = await workClock(c);
  const worked = work && workedLabel(work, new Date().toISOString());
  return (
    <>
      <PageHeader
        title={c.ticketNo}
        description={
          <>
            <Badge value={c.status} /> {worked && <Badge value={`${work.since ? "Running" : "Time taken"}: ${worked}`} tone={work.since ? "orange" : "green"} />} {c.repeatOf.length > 0 && <Badge value="Repeat complaint" tone="purple" />} {c.reopenCount > 0 && <Badge value={`Reopened ${c.reopenCount}×`} tone="red" />} {c.subject}
          </>
        }
        back={{ href: "/complaints", label: "Customer complaints" }}
        actions={
          <>
            <ButtonLink href={`/complaints?q=${encodeURIComponent(c.frameNo)}`} icon="history">
              Vehicle history
            </ButtonLink>
            <ButtonLink href={`/complaints?q=${c.customerId}`} icon="user">
              Customer history
            </ButtonLink>
            <ButtonLink href={`/print/complaint/${c.id}`} icon="download">
              Print / Save PDF
            </ButtonLink>
            {working && !c.central && canAccess(user, "emailFollowups") && (
              <ButtonLink href={`/email-followups?modules=complaints&q=${c.ticketNo}${user.role === "SUPER_ADMIN" ? `&dealer=${c.dealerId}` : ""}`} icon="mail">
                Email follow-up
              </ButtonLink>
            )}
            {c.status === "Open" && <ActionButton action={startComplaintAction.bind(null, c.id)} label="Mark In Process" icon="check" variant="primary" size="lg" />}
          </>
        }
      />
      {c.central && <Notice kind="info">This complaint is handled centrally by Super Admin. Dealer and branch logins do not see it.</Notice>}
      {c.status === "Resolved" && <Notice kind="info">Waiting for the customer to close it with a rating, or to reopen it. Nobody else can close it.</Notice>}
      {c.status === "Closed" && <Notice kind="success">The customer has closed this complaint. It is kept as history and cannot be changed.</Notice>}
      <SectionTabs
        tabs={[
          {
            key: "complaint",
            label: "Complaint",
            content: (
              <>
                <Card title={c.subject}>
                  <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginBottom: 16 }}>{c.description}</p>
                  <Details
                    items={[
                      { label: "Group / type", value: `${c.groupName} / ${c.typeName}` },
                      { label: "Department", value: c.department },
                      { label: "Assigned to", value: c.assignedName || "Not assigned" },
                      { label: "Created on", value: c.createdAt, type: "timestamp" },
                      { label: "Time taken", value: worked ? `${worked} ${work.since ? "(counting since In Process)" : "(stopped at Resolved)"}` : "Starts when marked In Process" },
                      { label: "Dealer", value: c.dealerName },
                      { label: "Branch", value: c.branchName },
                    ]}
                  />
                </Card>
                {c.attachments.length > 0 && (
                  <Card title="Files sent by the customer">
                    <Attachments entity="complaints" recordId={c.id} files={c.attachments} enabled={cloudinaryReady()} canUpload={false} currentUser={user.username} isSuper={false} />
                  </Card>
                )}
                <Card title="Customer & vehicle">
                  <Details
                    items={[
                      { label: "Customer", value: c.customerName },
                      { label: "Mobile", value: c.customerMobile },
                      { label: "Customer ID", value: c.customerId },
                      { label: "Registration no.", value: c.registrationNo },
                      { label: "Frame no.", value: c.frameNo },
                      { label: "Model", value: c.model },
                    ]}
                  />
                </Card>
                {previous.length > 0 && (
                  <Card title="Earlier complaints" description="Same vehicle, same group and same type.">
                    <ul className="plain-list">
                      {previous.map((p) => (
                        <li key={p.ticketNo}>
                          {p.href ? <Link href={p.href}>{p.ticketNo}</Link> : `${p.ticketNo} (at another dealer or branch)`} · {formatTimestamp(p.createdAt)} · <Badge value={p.status} />
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
                {c.resolvedAt && (
                  <Card title="Resolution">
                    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginBottom: 16 }}>{c.resolutionRemarks}</p>
                    <Details
                      items={[
                        { label: "Resolved by", value: c.resolvedByName },
                        { label: "Marked Resolved by login", value: c.resolvedByUser },
                        { label: "Resolved on", value: c.resolvedAt, type: "timestamp" },
                        { label: "Customer rating", value: c.rating ? `${stars(c.rating)} ${c.rating}/5, ${c.satisfaction}` : "Not rated yet" },
                        { label: "Feedback", value: c.feedback },
                        { label: "Closed by customer on", value: c.closedAt, type: "timestamp" },
                      ]}
                    />
                  </Card>
                )}
              </>
            ),
          },
          working && {
            key: "work",
            label: c.central ? "Resolve" : "Assign & resolve",
            content: (
              <>
                {!c.central && (
                  <Card title="Assignment" description={`Active employees for the ${c.department} department.`}>
                    <AssignComplaintForm key={c.assignedId} id={c.id} employees={employees} assignedId={c.assignedId} />
                  </Card>
                )}
                <Card title="Resolve">
                  {c.status === "In Process" ? (
                    <ResolveComplaintForm key={c.assignedId} id={c.id} employees={employees} assignedId={c.assignedId} central={c.central} />
                  ) : (
                    <Notice kind="info">Mark the complaint In Process first (button at the top). It can be resolved after that.</Notice>
                  )}
                </Card>
              </>
            ),
          },
          c.status !== "Closed" && {
            key: "messages",
            label: "Reply & remark",
            content: (
              <>
                <Card title="Public reply" description="The customer sees this in Track Complaint.">
                  <EntityForm sections={messageField("Reply to the customer", "Visible to the customer")} action={publicReplyAction.bind(null, c.id)} submitLabel="Send reply" clearOnSuccess={["message"]} />
                </Card>
                <Card title="Internal remark" description="Only DMS logins see this. It is never shown to the customer.">
                  <EntityForm sections={messageField("Internal remark", "Not visible to the customer")} action={internalRemarkAction.bind(null, c.id)} submitLabel="Save remark" clearOnSuccess={["message"]} />
                </Card>
              </>
            ),
          },
          {
            key: "history",
            label: "History",
            count: events.length,
            content: (
              <Card title="History" description="Oldest first. Entries cannot be edited or deleted.">
                <ul className="timeline alert-timeline">
                  {events.map((e) => (
                    <li key={e.id}>
                      <b>{e.type === "Open" ? "Complaint received" : e.type}</b> <Badge value={e.visibility === "PUBLIC" ? "Customer sees this" : "Internal"} tone={e.visibility === "PUBLIC" ? "green" : "gray"} />
                      <EventLine e={e} />
                      <small>
                        {e.byRole === "Customer" ? `${e.byName} (Customer)` : `${e.by} (${e.byRole})`} · {formatTimestamp(e.createdAt)}
                      </small>
                    </li>
                  ))}
                </ul>
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
