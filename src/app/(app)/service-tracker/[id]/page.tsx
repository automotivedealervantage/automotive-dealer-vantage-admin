import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { ActionButton } from "@/components/ActionButton";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { formatDate, formatTimestamp, todayIST, yearsAndDays } from "@/lib/dates";
import { money } from "@/lib/format";
import { valuesFrom, type FormSection } from "@/lib/forms";
import { canAccess } from "@/lib/permissions";
import { serviceLabel, serviceStatus } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, readSP } from "@/server/common";
import { employeeOptions } from "@/server/modules/employees";
import { callSections, serviceVehicleSections } from "@/server/modules/service";
import { addCallAction, addNextServiceAction, updateServiceVehicleAction } from "@/server/modules/service.actions";
import { catchUpSchedules } from "@/server/modules/serviceSync";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Service history" };

const LINKED_LOCKED = new Set(["frameNo", "engNo", "partDesc", "tvsmInvoiceNo", "tvsmBillingDate", "purchaseType", "purchaseDealerName", "saleDate"]);

export default async function ServiceVehiclePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("serviceTracker");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const sv = ensureVisible(user, await store.get("serviceVehicles", id));
  const [entries, calls, names, customerTypes, updates, cres] = await Promise.all([
    store.list("serviceEntries", { vehicleId: sv.id }),
    store.list("serviceCalls", { vehicleId: sv.id }),
    nameMaps(),
    customerTypeOptions(user),
    store.list("serviceUpdates", { vehicleId: sv.id }),
    employeeOptions(user, "CRE"),
  ]);
  // the saved CRE stays listed even if made inactive since
  if (sv.assignedCreId && !cres.some((o) => o.value === sv.assignedCreId)) cres.unshift({ value: sv.assignedCreId, label: `${sv.assignedCre} (inactive)`, group: sv.branchId });
  entries.push(...(await catchUpSchedules(user, [sv], () => entries)));
  const history = updates.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const today = todayIST();
  const services = entries.sort((a, b) => a.serviceNo - b.serviceNo);
  const labelOf = new Map(services.map((s) => [s.id, serviceLabel(s.serviceNo)]));
  const sortedCalls = calls.sort((a, b) => b.callDate.localeCompare(a.callDate) || b.createdAt.localeCompare(a.createdAt));
  const vehicleSections: FormSection[] = sv.sourceVehicleId
    ? serviceVehicleSections.map((s) => ({ ...s, fields: s.fields.map((f) => (LINKED_LOCKED.has(f.name) ? { ...f, readOnly: true, required: false } : f)) }))
    : serviceVehicleSections;

  return (
    <>
      <PageHeader
        title={sv.frameNo}
        description={`${sv.partDesc} · ${sv.customerName} · ${names.branch.get(sv.branchId)} (${names.dealer.get(sv.dealerId)})`}
        back={{ href: "/service-tracker", label: "Service Tracker" }}
        actions={
          <>
            {canAccess(user, "vehicleAlerts") && (
              <ButtonLink href={`/vehicle-alerts/history?frame=${encodeURIComponent(sv.frameNo)}`} icon="alert">
                Alerts
              </ButtonLink>
            )}
            {/* sold by another branch: a branch login cannot open that branch's Vehicle Master */}
            {sv.sourceVehicleId && canAccess(user, "vehicles") && (user.role !== "BRANCH" || sv.sourceVehicleId.startsWith(`${sv.branchId}_`)) && (
              <ButtonLink href={`/vehicles/${sv.sourceVehicleId}`}>Open in Vehicle Master</ButtonLink>
            )}
          </>
        }
      />
      {sp.saved === "1" && <Notice kind="success">Vehicle added with services 1-6.</Notice>}
      {sp.saved === "service" && <Notice kind="success">Service updated.</Notice>}

      <SectionTabs
        tabs={[
          {
            key: "vehicle",
            label: "Vehicle & customer",
            content: (
              <>
                <Card title="Vehicle & customer">
                  <Details
                    items={[
                      { label: "Customer", value: sv.customerName },
                      { label: "Mobile", value: sv.mobileNumber },
                      { label: "Customer type", value: sv.customerType },
                      { label: "Sale date", value: sv.saleDate, type: "date" },
                      { label: "Last service date", value: services.reduce((d, s) => (s.completedDate > d ? s.completedDate : d), ""), type: "date" },
                      { label: "Vehicle age", value: yearsAndDays(sv.saleDate, today) },
                      { label: "Engine no.", value: sv.engNo },
                      { label: "Assigned CRE", value: sv.assignedCre },
                      { label: "Source", value: sv.sourceVehicleId ? "RTO update (Vehicle Master)" : "Added manually" },
                    ]}
                  />
                </Card>
              </>
            ),
          },
          {
            key: "services",
            label: "Services",
            content: (
              <>
                <Card title="Services" flush actions={<ActionButton action={addNextServiceAction.bind(null, sv.id)} label="Add next service" icon="plus" confirm="Add the next paid service to this vehicle?" />}>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Service</th>
                          <th>Due window</th>
                          <th>Status</th>
                          <th>Appointment</th>
                          <th>Completed</th>
                          <th>Invoice</th>
                          <th className="num">Bill</th>
                          <th>Payment</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {services.map((s) => (
                          <tr key={s.id}>
                            <td className="fw-bold">{serviceLabel(s.serviceNo)}</td>
                            <td>
                              {formatDate(s.dueStartDate)} – {formatDate(s.dueEndDate)}
                            </td>
                            <td>
                              <Badge value={serviceStatus(s, today)} />
                            </td>
                            <td>{formatDate(s.appointmentDate)}</td>
                            <td>{formatDate(s.completedDate)}</td>
                            <td>{s.serviceInvoiceNo || "—"}</td>
                            <td className="num">{s.billAmount ? money(s.billAmount) : "—"}</td>
                            <td>{s.paymentStatus}</td>
                            <td>
                              <Link className="btn btn-secondary btn-sm" href={`/service-tracker/${sv.id}/services/${s.id}`}>
                                Update
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
                <Card
                  title={`Service Update History (${history.length})`}
                  description="How each service was completed. A service done at another dealer's workshop shows that dealer and branch here, on that service only. Earlier entries are never removed."
                  flush
                >
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Service</th>
                          <th>Status</th>
                          <th>Service date</th>
                          <th>Job card / invoice</th>
                          <th>Update source</th>
                          <th>Servicing dealer</th>
                          <th>Servicing branch</th>
                          <th>Updated</th>
                          <th>By</th>
                          <th>Next due</th>
                          <th>Remarks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.length === 0 && (
                          <tr>
                            <td colSpan={11} className="text-mute">
                              No updates yet. A service is added here when a matching Free / Paid Service job card is Closed (at any dealer) or a service is updated by hand.
                            </td>
                          </tr>
                        )}
                        {history.map((h) => (
                          <tr key={h.id}>
                            <td className="fw-bold">{h.serviceName}</td>
                            <td>
                              <Badge value={h.status} />
                            </td>
                            <td>{formatDate(h.serviceDate)}</td>
                            <td className="mono">{h.sourceJobCardNo || "—"}</td>
                            <td>{h.updateSource}</td>
                            <td>{h.servicingDealerCode ? `${h.servicingDealerName} (${h.servicingDealerCode})` : "—"}</td>
                            <td>{h.servicingBranchName || "—"}</td>
                            <td>{formatTimestamp(h.createdAt)}</td>
                            <td>{h.updatedBy}</td>
                            <td>{h.nextDueService}</td>
                            <td>{h.remarks || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </>
            ),
          },
          {
            key: "calls",
            label: "Follow-up calls",
            count: sortedCalls.length,
            content: (
              <>
                <div className="grid-2">
                  <Card title="Log a follow-up call">
                    <EntityForm
                      key={sv.updatedAt} // after a CRE change the next call starts with the new CRE
                      sections={callSections(services)}
                      dynamicOptions={{ creId: cres.filter((o) => o.group === sv.branchId) }}
                      defaults={{ callDate: today, mode: "Call", contactPerson: sv.customerName, contactMobile: sv.mobileNumber, serviceId: services.find((s) => !s.completedDate)?.id ?? "", creId: sv.assignedCreId ?? "" }}
                      action={addCallAction.bind(null, sv.id)}
                      submitLabel="Save call"
                    />
                  </Card>
                  <Card title={`Call history (${sortedCalls.length})`}>
                    {sortedCalls.length === 0 ? (
                      <p className="text-mute">No calls logged yet.</p>
                    ) : (
                      <ul className="timeline">
                        {sortedCalls.map((c) => (
                          <li key={c.id}>
                            <b>{labelOf.get(c.serviceId) ?? "Service"}</b> · <Badge value={c.callStatus} />
                            {c.customerResponse && <> · {c.customerResponse}</>}
                            <div>{c.callRemarks}</div>
                            <small>
                              {c.mode && `${c.mode} · `}
                              {formatDate(c.callDate)}
                              {c.callTime && `, ${c.callTime}`} by {c.calledBy}
                              {c.assignedCre && <> · CRE {c.assignedCre}</>}
                              {c.appointmentDate && <> · appointment {formatDate(c.appointmentDate)}</>}
                              {c.nextFollowUpDate && <> · next follow-up {formatDate(c.nextFollowUpDate)}</>}
                            </small>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                </div>
              </>
            ),
          },
          {
            key: "edit",
            label: "Edit vehicle & customer",
            content: (
              <>
                <Card title="Edit vehicle & customer" description={sv.sourceVehicleId ? "Vehicle and sale date come from the RTO update; change them in Vehicle Master." : undefined}>
                  <EntityForm
                    sections={vehicleSections}
                    dynamicOptions={{ customerType: customerTypes }}
                    defaults={{ ...valuesFrom(vehicleSections, sv), branchId: sv.branchId }}
                    action={updateServiceVehicleAction.bind(null, sv.id)}
                    submitLabel="Save vehicle"
                  />
                </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
