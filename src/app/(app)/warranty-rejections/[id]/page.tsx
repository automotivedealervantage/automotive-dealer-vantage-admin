import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { RejectionServices } from "@/components/RejectionServices";
import { SectionTabs } from "@/components/SectionTabs";
import { DataTable } from "@/components/DataTable";
import { ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { formatDate, todayIST } from "@/lib/dates";
import { serviceLabel } from "@/lib/rules";
import type { Column } from "@/lib/table";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { employeeOptions } from "@/server/modules/employees";
import { callSections } from "@/server/modules/service";
import { addCallAction } from "@/server/modules/service.actions";
import { noticeColumns, noticeDraft } from "@/server/modules/warrantyRejections";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Overdue services" };

const followUpColumns: Column[] = [
  { key: "service", label: "Service" },
  { key: "when", label: "Date & time" },
  { key: "mode", label: "Mode" },
  { key: "contact", label: "Contact person" },
  { key: "mobile", label: "Contacted mobile" },
  { key: "outcome", label: "Outcome" },
  { key: "remarks", label: "Remarks", wrap: true },
  { key: "by", label: "Followed up by" },
  { key: "createdAt", label: "Saved", type: "timestamp" },
];

export default async function OverdueVehiclePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyRejections");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const sv = ensureVisible(user, await store.get("serviceVehicles", id));
  const d = await noticeDraft(user, sv.id);
  const [entries, calls, letters, cres] = await Promise.all([
    store.list("serviceEntries", { vehicleId: sv.id }),
    store.list("serviceCalls", { vehicleId: sv.id }),
    store.list("rejectionLetters", { vehicleId: sv.id }),
    employeeOptions(user, "CRE"),
  ]);
  entries.sort((a, b) => a.serviceNo - b.serviceNo);
  if (sv.assignedCreId && !cres.some((o) => o.value === sv.assignedCreId)) cres.unshift({ value: sv.assignedCreId, label: `${sv.assignedCre} (inactive)`, group: sv.branchId });
  const label = new Map(entries.map((e) => [e.id, serviceLabel(e.serviceNo)]));
  const v = d.view;
  const firstOverdue = v.services.find((s) => s.status === "Overdue")?.serviceId ?? "";
  return (
    <>
      <PageHeader
        title={v.customerName || v.frameNo}
        description={`${v.model} · ${v.registrationNo || v.frameNo} · ${v.overdueCount} overdue service${v.overdueCount === 1 ? "" : "s"}`}
        back={{ href: "/warranty-rejections", label: "Warranty Rejection" }}
        actions={
          <>
            {canAccess(user, "serviceTracker") && (
              <ButtonLink href={`/service-tracker/${sv.id}`}>Open in Service Tracker</ButtonLink>
            )}
            <ButtonLink href={`/warranty-rejections/issue?ids=${sv.id}`} icon="file" variant="primary">
              Generate letter
            </ButtonLink>
          </>
        }
      />
      {d.existing && <Notice>Notice {d.existing.letterNo} is already issued for this vehicle.</Notice>}
      <SectionTabs
        initial={sp.tab}
        tabs={[
          {
            key: "history",
            label: "Service history",
            content: (
              <>
                <Card title="Customer & vehicle">
                  <Details
                    items={[
                      { label: "Customer", value: v.customerName },
                      { label: "Mobile", value: v.mobile },
                      { label: "Address", value: v.address },
                      { label: "Registration No.", value: v.registrationNo },
                      { label: "Frame / Chassis No.", value: v.frameNo },
                      { label: "Engine / Motor No.", value: v.engineNo },
                      { label: "Model", value: v.model },
                      { label: "Sale date", value: v.saleDate, type: "date" },
                    ]}
                  />
                </Card>
                <Card title="Scheduled services" description="To correct a service, open the vehicle in Service Tracker. The count changes by itself." flush>
                  <RejectionServices services={v.services} />
                </Card>
              </>
            ),
          },
          {
            key: "followups",
            label: "Follow-ups",
            count: calls.length,
            content: (
              <>
                <Card title="Add follow-up" description="Saved in the same register as the Service Tracker calls. Only the chosen service's count goes up.">
                  <EntityForm
                    key={sv.updatedAt}
                    sections={callSections(entries)}
                    dynamicOptions={{ creId: cres.filter((o) => o.group === sv.branchId) }}
                    defaults={{ callDate: todayIST(), mode: "Call", contactPerson: sv.customerName, contactMobile: sv.mobileNumber, serviceId: firstOverdue, creId: sv.assignedCreId ?? "" }}
                    action={addCallAction.bind(null, sv.id)}
                    submitLabel="Save follow-up"
                    clearOnSuccess={["callStatus", "customerResponse", "callRemarks", "callTime"]}
                  />
                </Card>
                <Card title="Follow-up register" flush>
                  <DataTable
                    columns={followUpColumns}
                    rows={calls
                      .sort((a, b) => b.callDate.localeCompare(a.callDate) || b.createdAt.localeCompare(a.createdAt))
                      .map((c) => ({
                        id: c.id,
                        service: label.get(c.serviceId) ?? "",
                        when: `${formatDate(c.callDate)}${c.callTime ? `, ${c.callTime}` : ""}`,
                        mode: c.mode || "Call",
                        contact: c.contactPerson ?? "",
                        mobile: c.contactMobile ?? "",
                        outcome: [c.callStatus, c.customerResponse].filter(Boolean).join(" · "),
                        remarks: c.callRemarks,
                        by: c.calledBy,
                        createdAt: c.createdAt,
                      }))}
                    emptyTitle="No follow-ups yet"
                    emptyText="Save one above."
                  />
                </Card>
              </>
            ),
          },
          {
            key: "letters",
            label: "Letters",
            count: letters.length,
            content: (
              <Card title="Notices of this vehicle" flush>
                <DataTable
                  columns={noticeColumns.filter((c) => ["letterNo", "letterDate", "status", "overdue", "createdAt", "createdBy"].includes(c.key))}
                  rows={letters.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((l) => ({ id: l.id, href: `/warranty-rejections/letters/${l.id}`, letterNo: l.letterNo, letterDate: l.letterDate, status: l.status, overdue: l.overdueCount, createdAt: l.createdAt, createdBy: l.createdBy }))}
                  emptyTitle="No notice yet"
                  emptyText="Generate one with Generate letter."
                />
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
