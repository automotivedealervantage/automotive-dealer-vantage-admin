import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { Badge, ButtonLink, Card, Details, Notice, PageHeader, SavedNotice } from "@/components/ui";
import { DELIVERY_CONFIRM } from "@/lib/courier";
import { valuesFrom } from "@/lib/forms";
import { canAccess } from "@/lib/permissions";
import type { Column } from "@/lib/table";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { composeHref, confirmDeliverySections, courierOptions, docketEmails, docketFollowUp, docketHistory, docketSections, DOCKET_SOURCES, emailsOfDocket, findDocket } from "@/server/modules/courierDockets";
import { saveDocketAction } from "@/server/modules/courierDockets.actions";
import { nameMaps } from "@/server/scope";

export const metadata: Metadata = { title: "Courier docket" };

const emailColumns: Column[] = [
  { key: "sentAt", label: "Date", type: "timestamp", link: true },
  { key: "toEmails", label: "Recipient", wrap: true },
  { key: "subject", label: "Subject", wrap: true },
  { key: "status", label: "Result", type: "badge" },
  { key: "sentBy", label: "By" },
  { key: "nextDate", label: "Next follow-up", type: "date" },
  { key: "note", label: "Remarks", wrap: true },
  { key: "response", label: "Response", wrap: true },
];
const historyColumns: Column[] = [
  { key: "at", label: "Date", type: "timestamp" },
  { key: "by", label: "By" },
  { key: "change", label: "Change", wrap: true },
];

export default async function DocketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("courierDockets");
  const id = decodeURIComponent((await params).id);
  const sp = await readSP(searchParams);
  const found = await findDocket(user, id);
  if (!found) notFound();
  const d = found.docket;
  const [names, logs, history, courierNames] = await Promise.all([nameMaps(), docketEmails(user, d.dealerId), docketHistory(d), courierOptions(user, d.dealerId)]);
  const emails = emailsOfDocket(logs, d.id);
  const follow = docketFollowUp(logs, d.id);
  const delivered = d.status === "Delivered";
  const confirming = !!sp.confirm && !delivered;
  const sections = confirming ? confirmDeliverySections : docketSections(delivered);
  const mayEmail = canAccess(user, "emailFollowups");
  return (
    <>
      <PageHeader
        title={`Docket ${d.lrNo || "(no number)"}`}
        description={
          <>
            <Badge value={d.status} /> · {d.courierName || "No courier"} · {DOCKET_SOURCES[d.source].label} {d.claimNo}
          </>
        }
        back={{ href: delivered ? "/courier-dockets?view=delivered" : "/courier-dockets", label: "Courier Docket Tracking" }}
        actions={
          <>
            <ButtonLink href={d.claimHref} icon="eye">
              View claim
            </ButtonLink>
            {!delivered && mayEmail && (
              <ButtonLink href={composeHref(d, user)} icon="mail">
                Email follow-up
              </ButtonLink>
            )}
            {!delivered && !confirming && (
              <ButtonLink href={`/courier-dockets/${d.id}?confirm=1`} icon="check" variant="primary">
                Confirm delivery
              </ButtonLink>
            )}
          </>
        }
      />
      <SavedNotice sp={sp} text={delivered ? "Saved. The docket is Delivered." : "Docket saved."} />
      <div className="stack">
        <Card title="Docket">
          <Details
            items={[
              { label: "Status", value: d.status, type: "badge" },
              { label: "Dispatch date", value: d.lrDate, type: "date" },
              { label: delivered ? "Delivery days" : "Days count", value: d.days === null ? "Dispatch date missing" : String(d.days) },
              { label: "Delivery date", value: d.deliveryDate, type: "date" },
              { label: "Delivered by", value: d.deliveredBy },
              { label: "Delivered at", value: d.deliveredAt, type: "timestamp" },
              { label: "Destination", value: d.destination },
              { label: "Remarks", value: d.courierRemarks },
              { label: "Last email follow-up", value: follow.lastSentAt, type: "timestamp" },
              { label: "Next follow-up", value: follow.nextDate, type: "date" },
              { label: "Dealer", value: names.dealer.get(d.dealerId) },
              { label: "Branch", value: names.branch.get(d.branchId) },
            ]}
          />
        </Card>
        <Card title={confirming ? "Confirm delivery" : "Edit docket"} actions={confirming && <ButtonLink href={`/courier-dockets/${d.id}`}>Edit docket instead</ButtonLink>}>
          {confirming ? <Notice kind="info">After saving, the docket becomes Delivered and moves to Delivered History. The claim status does not change.</Notice> : null}
          <EntityForm
            key={`${confirming}|${d.status}`}
            sections={sections}
            defaults={{ ...valuesFrom(sections, d), deliveryReason: "" }}
            dynamicOptions={{ courierName: courierNames }}
            action={saveDocketAction.bind(null, d.id, confirming)}
            confirm={DELIVERY_CONFIRM}
            submitLabel={confirming ? "Confirm delivery" : "Save docket"}
          />
        </Card>
        <Card title={`Email follow-ups (${emails.length})`} flush>
          <DataTable
            columns={emailColumns}
            rows={emails.map((l) => ({
              id: l.id,
              href: mayEmail && (user.role !== "BRANCH" || l.branchId === user.branchId) ? `/email-followups/history/${l.id}` : undefined,
              sentAt: l.sentAt || l.createdAt,
              toEmails: l.toEmails,
              subject: l.subject,
              status: l.status,
              sentBy: l.sentBy,
              nextDate: l.nextFollowUpDate ?? "",
              note: l.followUpNote ?? "",
              response: l.followUpResponse ?? "",
            }))}
            emptyTitle="No follow-up email yet"
            emptyText="Open an email to see its message, add the reply, or send a failed one again."
          />
        </Card>
        <Card title={`Change history (${history.length})`} flush>
          <DataTable columns={historyColumns} rows={history.map((h) => ({ id: h.id, at: h.createdAt, by: h.actor, change: h.summary }))} emptyTitle="No changes recorded" emptyText="Changes made from now on are listed here." />
        </Card>
      </div>
    </>
  );
}
