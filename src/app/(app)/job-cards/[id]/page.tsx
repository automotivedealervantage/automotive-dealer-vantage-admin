import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, ButtonLink, Card, Details, Notice, PageHeader, SavedNotice } from "@/components/ui";
import { detailGroups } from "@/lib/details";
import { canAccess } from "@/lib/permissions";
import { inflowCategory, monthLabel } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { jobCardEditable, jobCardSections } from "@/server/modules/jobCards";
import { reopenJobCardAction } from "@/server/modules/jobCards.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";
import { wprSettings } from "@/server/wpr/settings";

export const metadata: Metadata = { title: "Job card" };

export default async function JobCardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("jobCards");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const j = ensureVisible(user, await store.get("jobCards", id));
  const showClaim = !!j.accidentClaimId && canAccess(user, "accident");
  const showTat = canAccess(user, "tat");
  const [names, settings, claim, tat] = await Promise.all([
    nameMaps(),
    wprSettings(),
    showClaim ? store.get("accidentClaims", j.accidentClaimId!) : Promise.resolve(null),
    showTat ? store.list("tat", { dealerId: j.dealerId, branchId: j.branchId, jobCardId: j.id }) : Promise.resolve([]),
  ]);
  const counted = settings.countedStatuses.includes(j.status);
  const editable = jobCardEditable(user, j);
  const groups = detailGroups(jobCardSections("edit"), j, { shown: { serviceAdvisorId: j.serviceAdvisor, technicianId: j.technician ?? "", workStatus: j.status } });
  // Hidden (client, 23 Dec 2026): only the status is shown.
  // groups[groups.length - 1].items.push({ label: "Job complete on", value: j.jobCompletedDate ?? "", type: "date" }, { label: "Closed / delivered on", value: j.closedDate ?? "", type: "date" });
  const notes = j.workNotes ?? [];
  const tatEntry = tat[0];
  const reopened = j.reopenHistory ?? [];
  const canReopen = j.status === "Closed" && user.role === "SUPER_ADMIN";
  return (
    <>
      <PageHeader
        title={`Job card ${j.jobCardNo}`}
        description={
          <>
            <Badge value={j.status} /> {j.jobType} · {j.customerName || "—"} · {j.registrationNo || j.frameNo || "—"} · {names.branch.get(j.branchId)} ({names.dealer.get(j.dealerId)})
          </>
        }
        back={{ href: "/job-cards", label: "Job Cards" }}
        actions={
          <>
            {showTat &&
              (tatEntry ? (
                <ButtonLink href={`/tat/${tatEntry.id}`} icon="clock">
                  Open TAT
                </ButtonLink>
              ) : (
                j.status !== "Cancelled" && (
                  <ButtonLink href={`/tat/new?jobCard=${j.id}`} icon="clock">
                    Send to TAT
                  </ButtonLink>
                )
              ))}
            {j.frameNo && canAccess(user, "serviceHistory") && (
              <ButtonLink href={`/service-history?frame=${encodeURIComponent(j.frameNo)}`} icon="history">
                Service history
              </ButtonLink>
            )}
            {editable && (
              <ButtonLink href={`/job-cards/${j.id}/edit`} icon="edit" variant="primary">
                Modify
              </ButtonLink>
            )}
          </>
        }
      />
      {sp.saved === "acc" ? (
        <Notice kind="success">
          Job card saved. Accident claim {claim ? <Link href={`/accident-claims/${claim.id}`}>{claim.claimNo}</Link> : ""} was created in Accident Claim with the vehicle, customer and policy details.
        </Notice>
      ) : (
        <SavedNotice sp={sp} text={`Job card saved. Status: ${j.status}.`} />
      )}
      {!editable && <Notice kind="info">This job card is Closed: it can be viewed but no longer changed. Only Super Admin can reopen it.</Notice>}
      {reopened.length > 0 && j.status !== "Closed" && (
        <Notice kind="warn">
          Reopened by Super Admin ({reopened[reopened.length - 1].by}): {reopened[reopened.length - 1].reason}. Set the status to Closed again when the vehicle is delivered.
        </Notice>
      )}
      <SectionTabs
        tabs={[
          ...groups.map((g) => ({
            key: g.key,
            label: g.title.replace(/ \(status updates automatically\)$/, ""),
            content: (
              <Card title={g.title}>
                <Details items={g.items} />
              </Card>
            ),
          })),
          {
            key: "inflow",
            label: "Inflow & links",
            content: (
              <Card title="Vehicle inflow & linked records">
                <Details
                  items={[
                    { label: "Status", value: j.status, type: "badge" },
                    { label: "Report month", value: monthLabel(j.month, true) },
                    { label: "Inflow category", value: inflowCategory(j.jobType) ?? "Not mapped" },
                    { label: "Counted in inflow", value: counted ? "Yes" : `No (status ${j.status})` },
                    { label: "Accident claim", value: claim ? <Link href={`/accident-claims/${claim.id}`}>{`${claim.claimNo} · ${claim.status}`}</Link> : "" },
                    { label: "TAT", value: tatEntry ? <Link href={`/tat/${tatEntry.id}`}>{tatEntry.status}</Link> : "" },
                    { label: "Source", value: j.source === "Upload" ? "File import" : "Entered manually" },
                    { label: "Last updated", value: j.updatedAt, type: "timestamp" },
                  ]}
                />
              </Card>
            ),
          },
          ...(notes.length
            ? [
                {
                  key: "notes",
                  label: `Work notes (${notes.length})`,
                  content: (
                    <Card flush title="Work notes" description="Written by the technician or service advisor in the employee app.">
                      <DataTable
                        columns={[
                          { key: "at", label: "When", type: "timestamp" },
                          { key: "by", label: "By" },
                          { key: "text", label: "Note", wrap: true },
                        ]}
                        rows={notes.map((n, i) => ({ id: String(i), ...n })).reverse()}
                      />
                    </Card>
                  ),
                },
              ]
            : []),
          ...(reopened.length
            ? [
                {
                  key: "reopen",
                  label: `Reopen history (${reopened.length})`,
                  content: (
                    <Card flush title="Reopen history" description="Each time Super Admin reopened this Closed job card, with the closed date it had then.">
                      <DataTable
                        columns={[
                          { key: "at", label: "Reopened", type: "timestamp" },
                          { key: "by", label: "By" },
                          { key: "reason", label: "Reason", wrap: true },
                          { key: "closedDate", label: "Was closed on", type: "date" },
                          // { key: "invoiceNo", label: "Invoice no." },
                          // { key: "invoiceDate", label: "Invoice date", type: "date" },
                          // { key: "invoiceValue", label: "Invoice value", type: "money" },
                        ]}
                        rows={reopened.map((r, i) => ({ id: String(i), ...r })).reverse()}
                      />
                    </Card>
                  ),
                },
              ]
            : []),
        ]}
      />
      {canReopen && (
        <div style={{ marginTop: 16 }}>
          <Card title="Reopen job card (Super Admin)" description="The job card goes back to Job Complete. Its closed date is cleared and kept in the reopen history; the change is recorded in the audit log.">
            <EntityForm sections={[{ fields: [{ name: "reason", label: "Reason for reopening", type: "textarea", required: true, maxLength: 500 }] }]} action={reopenJobCardAction.bind(null, j.id)} submitLabel="Reopen job card" danger />
          </Card>
        </div>
      )}
    </>
  );
}
