import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { ActionButton } from "@/components/ActionButton";
import { Attachments } from "@/components/Attachments";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { EditAlertForm } from "@/components/VehicleAlertForms";
import { VehicleAlertTimeline } from "@/components/VehicleAlertTimeline";
import { formatDate } from "@/lib/dates";
import { canCloseAlert, dueState } from "@/lib/vehicleAlerts";
import { requireModule } from "@/server/auth/dal";
import { cloudinaryReady } from "@/server/cloudinary";
import { readSP } from "@/server/common";
import { alertEmployees, alertEvents, currentRegNos } from "@/server/modules/vehicleAlerts";
import { addAlertNoteAction, closeVehicleAlertAction, resolveVehicleAlertAction } from "@/server/modules/vehicleAlerts.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Customer vehicle alert" };

export default async function VehicleAlertPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleAlerts");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const a = ensureVisible(user, await getStore().get("vehicleAlerts", id));
  const active = a.status === "Active";
  const [events, reg, names, employees] = await Promise.all([alertEvents(a), currentRegNos([a]), nameMaps(), active ? alertEmployees(user, a.dealerId) : []]);
  const due = dueState(a);
  const files = a.attachments ?? [];
  const registrationNo = reg.get(a.id) ?? "";
  // the assigned employee stays selectable when inactive, or in another branch than the login
  const choices = active && !employees.some((e) => e.id === a.employeeId) ? [{ id: a.employeeId, name: a.employeeName, department: a.department }, ...employees] : employees;
  return (
    <>
      <PageHeader
        title={a.alertNo}
        description={
          <>
            <Badge value={a.status} tone={active ? "orange" : a.status === "Resolved" ? "green" : "gray"} /> {due && due !== "No target date" && <Badge value={due} />} {a.issue}
          </>
        }
        back={{ href: active ? "/vehicle-alerts" : `/vehicle-alerts?view=${a.status.toLowerCase()}`, label: "Customer Vehicle Alerts" }}
        actions={
          <>
            <ButtonLink href={`/vehicle-alerts/history?frame=${encodeURIComponent(a.frameNo)}`} icon="history">
              Vehicle history
            </ButtonLink>
            <ButtonLink href={`/vehicle-alerts/history?customer=${a.customerId}`} icon="user">
              Customer history
            </ButtonLink>
            {a.status === "Resolved" && canCloseAlert(user) && (
              <ActionButton action={closeVehicleAlertAction.bind(null, a.id)} label="Close alert" icon="check" variant="success" size="lg" confirm="Close this alert? A closed alert can no longer be changed." />
            )}
          </>
        }
      />
      {sp.saved === "1" && <Notice kind="success">Alert created. Every new entry or edit for this vehicle now asks for a reason until the alert is resolved.</Notice>}
      {sp.saved === "resolved" && <Notice kind="success">Alert resolved. The pop-up has stopped for this alert. The Admin login can now close it.</Notice>}
      {a.status === "Closed" && <Notice kind="info">This alert is closed. It is kept as history and cannot be changed.</Notice>}
      <SectionTabs
        tabs={[
          {
            key: "alert",
            label: "Alert",
            content: (
              <>
                <Card title="Pending issue">
                  <Details
                    items={[
                      { label: "Issue", value: a.issue },
                      { label: "Assigned department", value: a.department },
                      { label: "Assigned employee", value: a.employeeName },
                      { label: "Target date", value: a.targetDate ? formatDate(a.targetDate) : "Not set" },
                      { label: "Created by", value: `${a.createdBy} (${a.createdByRole})` },
                      { label: "Created on", value: a.createdAt, type: "timestamp" },
                      { label: "Dealer (login)", value: a.loginDealerName },
                      { label: "Branch (login)", value: a.loginBranchName || "All branches" },
                    ]}
                  />
                </Card>
                <Card title="Customer & vehicle">
                  <Details
                    items={[
                      { label: "Customer", value: a.customerName },
                      { label: "Customer ID", value: <Link href={`/vehicle-alerts/history?customer=${a.customerId}`}>{a.customerId}</Link> },
                      { label: "Mobile", value: a.customerMobile },
                      { label: "Frame no.", value: a.frameNo },
                      { label: "Registration no.", value: registrationNo && a.registrationNo && registrationNo !== a.registrationNo ? `${registrationNo} (was ${a.registrationNo})` : registrationNo },
                      { label: "Model", value: a.model },
                      { label: "Engine no.", value: a.engineNo },
                      { label: "Vehicle's branch", value: `${names.branch.get(a.branchId) ?? "—"} (${names.dealer.get(a.dealerId) ?? "—"})` },
                    ]}
                  />
                </Card>
                {!active && (
                  <Card title="Resolution">
                    <Details
                      items={[
                        { label: "Resolved by", value: a.resolvedBy },
                        { label: "Resolved on", value: a.resolvedAt, type: "timestamp" },
                        { label: "Closed by", value: a.closedBy },
                        { label: "Closed on", value: a.closedAt, type: "timestamp" },
                      ]}
                    />
                    <p style={{ whiteSpace: "pre-wrap", margin: "14px 0" }}>{a.resolutionRemarks}</p>
                    <Attachments entity="vehicleAlerts" recordId={a.id} files={files} enabled={cloudinaryReady()} canUpload={false} currentUser={user.username} isSuper={false} />
                  </Card>
                )}
              </>
            ),
          },
          active && {
            key: "resolve",
            label: "Resolve",
            content: (
              <>
                <Card title="1. Proof (required)" description="Attach at least one photo, receipt or PDF that shows the issue is solved.">
                  <Attachments entity="vehicleAlerts" recordId={a.id} files={files} enabled={cloudinaryReady()} currentUser={user.username} isSuper={user.role === "SUPER_ADMIN"} />
                </Card>
                <Card title="2. Resolution remarks">
                  {files.length ? (
                    <EntityForm sections={[{ fields: [{ name: "remarks", label: "Resolution remarks", type: "textarea", required: true }] }]} action={resolveVehicleAlertAction.bind(null, a.id)} submitLabel="Mark as Resolved" />
                  ) : (
                    <Notice kind="info">Attach the proof first. The remarks can be entered after that.</Notice>
                  )}
                </Card>
              </>
            ),
          },
          active && {
            key: "edit",
            label: "Assignment & note",
            content: (
              <>
                <Card title="Assignment and target date" description="The earlier values stay in the history.">
                  <EditAlertForm key={`${a.employeeId}${a.department}${a.targetDate}`} id={a.id} employees={choices} department={a.department} employeeId={a.employeeId} targetDate={a.targetDate} />
                </Card>
                <Card title="Add a follow-up note" description="The alert stays Active.">
                  <EntityForm sections={[{ fields: [{ name: "note", label: "Follow-up note", type: "textarea", required: true, maxLength: 1000 }] }]} action={addAlertNoteAction.bind(null, a.id)} submitLabel="Add note" clearOnSuccess={["note"]} />
                </Card>
              </>
            ),
          },
          {
            key: "history",
            label: "Follow-up history",
            count: events.length,
            content: (
              <Card title="Follow-up history" description="Every event of this alert, oldest first. Entries cannot be edited or deleted.">
                <VehicleAlertTimeline events={events} />
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
