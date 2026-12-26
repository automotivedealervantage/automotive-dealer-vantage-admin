import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { formatDate, formatTimestamp, todayIST } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { insuranceStatus } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { pdiSections, PURCHASE_DEALER_AUTOFILL } from "@/server/modules/vehicles";
import { pdiCheckAction } from "@/server/modules/vehicleChecks.actions";
import { updateVehicleAction } from "@/server/modules/vehicles.actions";
import { canAccess } from "@/lib/permissions";
import { activeSaleOf } from "@/server/modules/vehicleBilling";
import { ensureVisible, nameMaps, userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Vehicle" };

const SAVED: Record<string, string> = {
  "1": "Vehicle saved to stock.",
  rto: "RTO details saved. The vehicle is SOLD and its services are in Service Tracker.",
  transfer: "Other dealer sale saved.",
  insurance: "Insurance renewed. The previous policy is kept in the history below.",
};

export default async function VehiclePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicles");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const v = ensureVisible(user, await store.get("vehicles", id));
  const [names, serviceVehicle, sale] = await Promise.all([nameMaps(), store.list("serviceVehicles", { sourceVehicleId: v.id }).then((l) => l[0]), activeSaleOf(v.id)]);
  const today = todayIST();
  const canEdit = v.status === "STOCK" || user.role === "SUPER_ADMIN";

  return (
    <>
      <PageHeader
        title={v.chassisNo}
        description={
          <>
            {v.modelDescription} · <Badge value={v.status} /> · {names.branch.get(v.branchId)} ({names.dealer.get(v.dealerId)})
          </>
        }
        back={{ href: v.status === "SOLD" && canAccess(user, "soldVehicles") ? "/vehicles/sold" : v.status === "OTHER DEALER SOLD" && canAccess(user, "otherDealerSale") ? "/vehicles/other-dealer-sales" : v.status === "STOCK" && canAccess(user, "vehicleStock") ? "/vehicles/stock" : "/vehicles", label: "Vehicles" }}
        actions={
          <>
            {canAccess(user, "vehicleAlerts") && (
              <ButtonLink href={`/vehicle-alerts/history?frame=${encodeURIComponent(v.chassisNo)}`} icon="alert">
                Alerts
              </ButtonLink>
            )}
            <ButtonLink href={`/print/vehicle/${v.id}`} icon="download">
              Download PDF
            </ButtonLink>
            {!canAccess(user, "vehicleBilling") ? null : sale ? (
              <ButtonLink href={`/vehicle-billing/${sale.id}`} icon="rupee" variant={sale.status === "In Progress" ? "primary" : "secondary"}>
                Billing {sale.invoiceNo}
              </ButtonLink>
            ) : (
              v.status === "STOCK" && (
                <ButtonLink href={`/vehicle-billing/new?vehicle=${v.id}`} icon="rupee" variant="primary">
                  Vehicle billing
                </ButtonLink>
              )
            )}
            {v.status !== "OTHER DEALER SOLD" && (
              <ButtonLink href={`/vehicles/${v.id}/rto`} icon="file">
                {v.status === "STOCK" ? "RTO update (retail sale)" : "Edit RTO details"}
              </ButtonLink>
            )}
            {v.status === "STOCK" && canAccess(user, "otherDealerSale") && (
              <ButtonLink href={`/vehicles/${v.id}/transfer`} icon="swap">
                Other dealer sale
              </ButtonLink>
            )}
            {v.status === "SOLD" && canAccess(user, "vehicleInsurance") && (
              <ButtonLink href={`/vehicles/${v.id}/insurance`} icon="shield">
                Renew insurance
              </ButtonLink>
            )}
          </>
        }
      />
      {sp.saved && SAVED[sp.saved] && <Notice kind="success">{SAVED[sp.saved]}</Notice>}

      <SectionTabs
        initial={sp.saved === "insurance" ? "insurance" : sp.saved === "rto" ? "sale" : undefined}
        tabs={[
          {
            key: "stock",
            label: "Vehicle & purchase",
            content: (
              <Card title="Stock (PDI) details">
                <Details
                  items={[
                    { label: "Chassis no.", value: v.chassisNo },
                    { label: "Engine no.", value: v.engineNo },
                    { label: "Battery serial no.", value: v.batterySlNo },
                    { label: "Model", value: v.modelDescription },
                    { label: "TVSM invoice no.", value: v.tvsmInvoiceNo },
                    { label: "Billing date", value: v.billingDate, type: "date" },
                    { label: "Stock location", value: v.stockLocation },
                    { label: "Purchase type", value: v.purchaseType },
                    ...(v.purchaseType === "DEALER"
                      ? [
                          { label: "Purchase dealer code", value: v.purchaseDealerCode ?? "" },
                          { label: "Purchase dealer", value: v.purchaseDealerName },
                          { label: "Purchase dealer city", value: v.purchaseDealerCity ?? "" },
                        ]
                      : []),
                    { label: "Remark", value: v.remark },
                  ]}
                />
              </Card>
            ),
          },
          v.status === "SOLD" && {
            key: "sale",
            label: "Customer & sale",
            content: (
              <Card
                title="Retail sale & insurance"
                actions={
                  serviceVehicle && userCanSee(user, serviceVehicle) && canAccess(user, "serviceTracker") ? (
                    <Link className="btn btn-secondary btn-sm" href={`/service-tracker/${serviceVehicle.id}`}>
                      Open in Service Tracker
                    </Link>
                  ) : null
                }
              >
                <Details
                  items={[
                    { label: "Customer", value: v.customerName },
                    { label: "Mobile", value: v.mobileNo },
                    { label: "Customer type", value: v.customerType },
                    { label: "Registration no.", value: v.registrationNo ?? "" },
                    { label: "Registration date", value: v.registrationDate, type: "date" },
                    { label: "Sales branch", value: v.salesBranchName },
                    { label: "Insurance company", value: v.insuranceCompany },
                    { label: "Policy no.", value: v.insurancePolicyNo ?? "" },
                    { label: "Insurance expiry", value: v.insuranceExpiryDate, type: "date" },
                    { label: "Insurance status", value: insuranceStatus(v, today), type: "badge" },
                    { label: "Service branch", value: serviceVehicle ? names.branch.get(serviceVehicle.branchId) : "" },
                    { label: "Service Tracker", value: serviceVehicle ? "Linked (services 1-6 scheduled)" : "Not linked" },
                  ]}
                />
              </Card>
            ),
          },
          v.status === "OTHER DEALER SOLD" && {
            key: "transfer",
            label: "Other dealer sale",
            content: (
              <Card title="Other dealer sale">
                <Details
                  items={[
                    { label: "Dealer code", value: v.receivingDealerCode ?? "" },
                    { label: "Receiving dealer", value: v.receivingDealerName },
                    { label: "Location", value: v.receivingDealerLocation },
                    { label: "Dealer sale date", value: v.dealerSaleDate, type: "date" },
                  ]}
                />
                {user.role === "SUPER_ADMIN" && (
                  <p className="text-mute" style={{ marginTop: 12 }}>
                    To undo this sale, delete it from <Link href="/vehicles/other-dealer-sales">Other Dealer Sale</Link>. The vehicle then returns to STOCK.
                  </p>
                )}
              </Card>
            ),
          },
          v.insuranceHistory.length > 0 && {
            key: "insurance",
            label: "Insurance history",
            count: v.insuranceHistory.length,
            content: (
              <Card title="Insurance history" flush>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Company</th>
                        <th>Policy no.</th>
                        <th>Expiry date</th>
                        <th>Replaced on</th>
                        <th>By</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...v.insuranceHistory].reverse().map((h, i) => (
                        <tr key={i}>
                          <td>{h.company || "—"}</td>
                          <td>{h.policyNo || "—"}</td>
                          <td>{formatDate(h.expiryDate)}</td>
                          <td>{formatTimestamp(h.savedAt)}</td>
                          <td>{h.savedBy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ),
          },
          {
            key: "edit",
            label: canEdit ? "Modify" : "Modify (locked)",
            content: (
              <>
                {canEdit ? (
                  <Card title="Edit stock details" description={v.status !== "STOCK" ? "Super Admin correction of a sold vehicle. Service Tracker is updated too." : undefined}>
                    <EntityForm
                      sections={pdiSections}
                      defaults={{ ...valuesFrom(pdiSections, v), branchId: v.branchId }}
                      autofill={PURCHASE_DEALER_AUTOFILL}
                      action={updateVehicleAction.bind(null, v.id)}
                      check={{ fields: ["chassisNo", "engineNo"], action: pdiCheckAction.bind(null, v.id) }}
                      submitLabel="Save changes"
                    />
                  </Card>
                ) : (
                  <Notice kind="info">Stock details of a sold vehicle are locked. Ask Super Admin if a correction is needed.</Notice>
                )}
              </>
            ),
          },
        ]}
      />
    </>
  );
}
