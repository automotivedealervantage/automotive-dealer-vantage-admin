import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { formatDate, todayIST } from "@/lib/dates";
import { normalizeFrame } from "@/lib/format";
import { missingProfile, nextInvoiceNo } from "@/lib/vehicleBilling";
import { fyOf } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, loadScoped, readSP } from "@/server/common";
import { billingMasters, billingProfile, modelFor, nameOptions, step1Sections } from "@/server/modules/vehicleBilling";
import { saveStep1Action } from "@/server/modules/vehicleBilling.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "New vehicle billing" };

/** Choose a STOCK vehicle, then fill step 1 (RTO: customer details and financier). */
export default async function NewBillingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleBilling");
  const sp = await readSP(searchParams);
  const store = getStore();
  const back = { href: "/vehicle-billing", label: "Vehicle Billing" };

  if (!sp.vehicle) {
    const q = normalizeFrame(sp.q ?? "");
    const [{ rows: vehicles }, { rows: sales }, names] = await Promise.all([loadScoped(user, "vehicles"), loadScoped(user, "vehicleSales"), nameMaps()]);
    const busy = new Set(sales.filter((s) => s.status !== "Cancelled").map((s) => s.vehicleId));
    const stock = vehicles
      .filter((v) => v.status === "STOCK" && !busy.has(v.id))
      .filter((v) => !q || normalizeFrame(v.chassisNo).includes(q) || normalizeFrame(v.engineNo).includes(q))
      .sort((a, b) => a.billingDate.localeCompare(b.billingDate))
      .slice(0, 100);
    return (
      <>
        <PageHeader title="New vehicle billing" description="Choose a PDI / stock vehicle by chassis number. Vehicles already in billing are not listed." back={back} />
        <Card>
          <form method="get" action="/vehicle-billing/new" className="filters" role="search" style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div className="field" style={{ flex: "1 1 280px" }}>
              <label htmlFor="q">Chassis / engine no.</label>
              <input id="q" name="q" className="input" defaultValue={sp.q ?? ""} maxLength={30} style={{ textTransform: "uppercase" }} placeholder="Type part of the chassis number" />
            </div>
            <button type="submit" className="btn btn-primary">
              Search stock
            </button>
          </form>
        </Card>
        <Card title={`Stock vehicles (${stock.length}${stock.length === 100 ? "+" : ""})`} description="Oldest stock first." flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Chassis No.</th>
                  <th>Engine No.</th>
                  <th>Model</th>
                  <th>TVSM Billing Date</th>
                  <th>Branch</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {stock.length === 0 && (
                  <tr>
                    <td colSpan={6}>
                      <div className="empty">
                        <strong>No stock vehicle found</strong>Add the vehicle in Vehicle Master (PDI) first, or change the search.
                      </div>
                    </td>
                  </tr>
                )}
                {stock.map((v) => (
                  <tr key={v.id}>
                    <td className="mono">{v.chassisNo}</td>
                    <td className="mono">{v.engineNo}</td>
                    <td>{v.modelDescription}</td>
                    <td>{formatDate(v.billingDate)}</td>
                    <td>{names.branch.get(v.branchId)}</td>
                    <td>
                      <Link className="btn btn-primary btn-sm" href={`/vehicle-billing/new?vehicle=${v.id}`}>
                        Start billing
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </>
    );
  }

  const v = ensureVisible(user, await store.get("vehicles", sp.vehicle));
  const [profile, masters, customerTypes, sales] = await Promise.all([billingProfile(v.dealerId), billingMasters(v.dealerId), customerTypeOptions(user), store.list("vehicleSales", { dealerId: v.dealerId })]);
  const model = modelFor(masters, v.modelDescription);
  const missing = missingProfile(profile);
  const existing = sales.find((s) => s.vehicleId === v.id && s.status !== "Cancelled");
  const today = todayIST();
  const problem = existing ? (
    <>
      This vehicle already has billing <Link href={`/vehicle-billing/${existing.id}`}>{existing.invoiceNo}</Link>.
    </>
  ) : v.status !== "STOCK" ? (
    `This vehicle is ${v.status}; only a STOCK vehicle can be billed.`
  ) : missing.length ? (
    <>
      Fill the seller details first in <Link href="/vehicle-billing/masters">Billing Masters</Link> ({missing.join(", ")}).
    </>
  ) : !model ? (
    <>
      Model <b>{v.modelDescription}</b> is not in <Link href="/vehicle-billing/masters?tab=Model">Billing Masters → Model & price</Link>. Add it with its price, GST and HSN.
    </>
  ) : null;
  return (
    <>
      <PageHeader title="Step 1 of 3 · RTO" description="Customer details, vehicle and financier. Entered once and used in all three steps and Form 21." back={{ href: "/vehicle-billing/new", label: "Choose another vehicle" }} />
      <div className="stack">
        <Card title="Vehicle (from Vehicle Master)">
          <Details
            items={[
              { label: "Chassis no.", value: v.chassisNo },
              { label: "Engine / motor no.", value: v.engineNo },
              { label: "Battery no.", value: v.batterySlNo },
              { label: "Model", value: v.modelDescription },
              { label: "Body type", value: model?.bodyType },
              { label: "HSN / GST", value: model ? `${model.hsn} · ${model.gstRate}%` : "" },
              { label: "Status", value: v.status, type: "badge" },
            ]}
          />
        </Card>
        {problem ? (
          <Notice kind="warn">{problem}</Notice>
        ) : (
          <Card title="Step 1 · Customer details">
            <EntityForm
              sections={step1Sections}
              defaults={{
                invoiceNo: nextInvoiceNo(sales.map((s) => s.invoiceNo), fyOf(today)),
                invoiceDate: today,
                price: String(model?.price ?? ""),
                state: profile.state,
                branchId: v.branchId,
              }}
              dynamicOptions={{ customerType: customerTypes, financierName: nameOptions(masters.filter((m) => m.kind === "Financier")) }}
              action={saveStep1Action.bind(null, v.id, "")}
              submitLabel="Save step 1 (RTO)"
              cancelHref="/vehicle-billing/new"
            />
          </Card>
        )}
      </div>
    </>
  );
}
