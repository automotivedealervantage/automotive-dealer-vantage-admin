import type { Metadata } from "next";
import { ActionButton } from "@/components/ActionButton";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { formatTimestamp } from "@/lib/dates";
import { money } from "@/lib/format";
import type { InvoiceAmounts, VehicleSale } from "@/lib/types";
import { BILLING_STEPS, isCng, maskAadhaar } from "@/lib/vehicleBilling";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, readSP } from "@/server/common";
import { serviceBranchChoice } from "@/server/modules/vehicles";
import { billingMasters, nameOptions, stageOf, step1Sections, step2Sections, step3Sections } from "@/server/modules/vehicleBilling";
import { cancelSaleAction, saveStep1Action, saveStep2Action, saveStep3Action } from "@/server/modules/vehicleBilling.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Vehicle billing" };

const SAVED: Record<string, string> = {
  "1": "Step 1 (RTO) saved. Make Form 21 from here, then go to step 2.",
  "2": "Step 2 (Finance & Insurance) saved. Go to step 3.",
  "3": "Tax invoice saved. The vehicle is SOLD in the Vehicle Master with its RTO and insurance details, and is in Service Tracker.",
  form21: "Form 21 saved.",
  modified: "Bill modified. Print it again; the old values are in History.",
};

function Amounts({ a }: { a: InvoiceAmounts }) {
  return (
    <Details
      items={[
        { label: "Price incl. GST", value: a.price, type: "money" },
        { label: "Taxable value", value: a.taxable, type: "money" },
        { label: `GST ${a.gstRate}%`, value: a.igst ? `IGST ${money(a.igst)}` : `CGST ${money(a.cgst)} + SGST ${money(a.sgst)}` },
        ...(a.received ? [{ label: "Received", value: a.received, type: "money" as const }] : []),
      ]}
    />
  );
}

function CustomerDetails({ s }: { s: VehicleSale }) {
  return (
    <Details
      items={[
        { label: "Invoice no.", value: s.invoiceNo },
        { label: "Invoice date", value: s.invoiceDate, type: "date" },
        { label: "Customer", value: s.customerName },
        { label: "Son / wife / daughter of", value: s.relationName },
        { label: "Address", value: [s.address, s.pinCode].filter(Boolean).join(" - ") },
        { label: "State", value: s.state },
        { label: "Mobile", value: s.mobile },
        { label: "Date of birth", value: s.dob, type: "date" },
        { label: "Aadhaar", value: maskAadhaar(s.aadhaar) },
        { label: "PAN", value: s.pan },
        { label: "Customer type", value: s.customerType },
        { label: "Colour", value: s.colour },
        { label: "Financier (hypothecation)", value: s.financierName },
      ]}
    />
  );
}

const printLink = (s: VehicleSale, step: number) => (
  <ButtonLink href={`/print/vehicle-invoice/${s.id}?step=${step}`} icon="printer">
    Print {BILLING_STEPS[step - 1].doc}
  </ButtonLink>
);

/** One vehicle sale: step 1 RTO, step 2 Finance & Insurance, step 3 Tax Invoice, with Form 21 from step 1. */
export default async function VehicleSalePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleBilling");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const s = ensureVisible(user, await store.get("vehicleSales", id));
  const [masters, customerTypes, names] = await Promise.all([billingMasters(s.dealerId), customerTypeOptions(user), nameMaps()]);
  const open = s.status === "In Progress";
  const vehicle = open ? await store.get("vehicles", s.vehicleId) : null;
  const serviceBranch = vehicle && (await serviceBranchChoice(vehicle));
  const next = open ? Math.min(s.step + 1, 3) : 3;
  const stepState = (no: number) => (s.status === "Cancelled" ? "Cancelled" : s.step >= no ? "Done" : no === next ? "Next" : "Pending");

  const step1 = (
    <div className="stack">
      {open ? (
        <Card title="Step 1 · RTO · Customer details" description={s.step >= 2 ? "Changing step 1 needs step 2 to be confirmed again." : undefined} actions={printLink(s, 1)}>
          <EntityForm
            sections={step1Sections}
            defaults={{
              invoiceNo: s.invoiceNo,
              invoiceDate: s.invoiceDate,
              price: String(s.rto.price),
              customerName: s.customerName,
              relationName: s.relationName,
              address: s.address,
              pinCode: s.pinCode,
              state: s.state,
              mobile: s.mobile,
              dob: s.dob,
              aadhaar: s.aadhaar,
              pan: s.pan,
              customerType: s.customerType,
              colour: s.colour,
              financierName: s.financierName,
              branchId: s.branchId,
            }}
            dynamicOptions={{ customerType: customerTypes, financierName: nameOptions(masters.filter((m) => m.kind === "Financier"), s.financierName) }}
            action={saveStep1Action.bind(null, s.vehicleId, s.id)}
            submitLabel="Save step 1 (RTO)"
          />
        </Card>
      ) : (
        <Card title="Step 1 · RTO · Customer details" actions={printLink(s, 1)}>
          <CustomerDetails s={s} />
        </Card>
      )}
      <Card title="RTO amount">
        <Amounts a={s.rto} />
      </Card>
      <Card
        title="Form 21 (Sale Certificate)"
        description="Made from this RTO step: buyer, financier and vehicle details fill in from the billing, Vehicle Master and model master."
        actions={
          s.status !== "Cancelled" && (
            <>
              {s.form21 && (
                <ButtonLink href={`/print/form21/${s.id}`} icon="printer">
                  Print Form 21
                </ButtonLink>
              )}
              <ButtonLink href={`/vehicle-billing/${s.id}/form21`} icon={s.form21 ? "edit" : "plus"} variant={s.form21 ? "secondary" : "primary"}>
                {s.form21 ? "Correct Form 21" : "Create Form 21"}
              </ButtonLink>
            </>
          )
        }
      >
        {s.form21 ? (
          <Details
            items={[
              { label: "Delivery date", value: s.form21.deliveryDate, type: "date" },
              { label: "Manufactured", value: s.form21.mfgMonthYear },
              { label: "Temporary address", value: s.form21.tempSame === "Yes" ? "SAME AS ABOVE" : s.form21.tempAddress },
              ...(isCng(`${s.form21.specs.fuel} ${s.modelDescription}`)
                ? [
                    { label: "CNG Kit No.", value: s.form21.cngKitNo },
                    { label: "CNG CYL No.", value: s.form21.cngCylinderNo },
                  ]
                : []),
              { label: "Saved", value: `${formatTimestamp(s.form21.savedAt)} by ${s.form21.savedBy}` },
            ]}
          />
        ) : (
          <p className="text-mute">Not made yet.</p>
        )}
      </Card>
    </div>
  );

  const step2 =
    s.step < 1 ? null : open ? (
      <Card title="Step 2 · Finance & Insurance · Finance and insurance details" actions={s.finance && s.step >= 2 && printLink(s, 2)}>
        <Notice kind="info">Check the step 1 details below and tick the confirmation. Only the price can change here.</Notice>
        <CustomerDetails s={s} />
        <EntityForm sections={step2Sections} defaults={{ price: String((s.finance ?? s.rto).price), confirm: "" }} action={saveStep2Action.bind(null, s.id)} submitLabel="Save step 2 (Finance & Insurance)" />
      </Card>
    ) : s.finance ? (
      <Card title="Step 2 · Finance & Insurance · Finance and insurance details" actions={printLink(s, 2)}>
        <Amounts a={s.finance} />
        <p className="text-mute">
          Details confirmed by {s.finance.confirmedBy} on {formatTimestamp(s.finance.confirmedAt)}.
        </p>
      </Card>
    ) : null;

  const step3 = !open ? (
    s.invoice ? (
      <Card title="Step 3 · Tax Invoice · RTO and insurance details" actions={printLink(s, 3)}>
        <Amounts a={s.invoice} />
        <Details
          items={[
            { label: "Registration no.", value: s.registrationNo },
            { label: "Registration date", value: s.registrationDate, type: "date" },
            { label: "Insurance company", value: s.insuranceCompany },
            { label: "Policy no.", value: s.insurancePolicyNo },
            { label: "Insurance date", value: s.insuranceDate, type: "date" },
            { label: "Insurance expiry", value: s.insuranceExpiryDate, type: "date" },
          ]}
        />
        <p>
          <Link href={`/vehicles/${s.vehicleId}`}>Open the vehicle in Vehicle Master</Link> (SOLD, with these RTO and insurance details).
        </p>
      </Card>
    ) : null
  ) : s.step < 2 ? (
    <Notice kind="info">Save step 2 (Finance & Insurance) first.</Notice>
  ) : (
    <Card title="Step 3 · Tax Invoice · RTO and insurance details">
      <Notice kind="info">
        Saving the tax invoice marks the vehicle <b>SOLD</b> in the Vehicle Master with the customer, registration and insurance details, and adds it to the <b>Service Tracker</b> of the selected service branch (sale date = registration date), as the RTO update does.
      </Notice>
      <EntityForm
        sections={step3Sections}
        defaults={{ price: String((s.finance ?? s.rto).price), received: "0", serviceBranchId: serviceBranch?.value ?? "" }}
        dynamicOptions={{ insuranceCompany: nameOptions(masters.filter((m) => m.kind === "Insurance")), serviceBranchId: serviceBranch?.options ?? [] }}
        action={saveStep3Action.bind(null, s.id)}
        submitLabel="Save tax invoice & mark SOLD"
      />
    </Card>
  );

  return (
    <>
      <PageHeader
        title={`${s.invoiceNo} · ${s.chassisNo}`}
        description={
          <>
            <Badge value={stageOf(s)} /> {s.modelDescription} · {s.customerName} · {names.branch.get(s.branchId)}
          </>
        }
        back={{ href: "/vehicle-billing", label: "Vehicle Billing" }}
        actions={
          open ? (
            <ActionButton action={cancelSaleAction.bind(null, s.id)} label="Cancel billing" icon="x" variant="danger" confirm={`Cancel billing ${s.invoiceNo}? The vehicle stays in STOCK and this invoice number is not used again.`} />
          ) : (
            s.status === "Invoiced" && (
              <ButtonLink href={`/vehicle-billing/${s.id}/edit`} icon="edit" variant="primary">
                Modify bill
              </ButtonLink>
            )
          )
        }
      />
      {sp.saved && SAVED[sp.saved] && <Notice kind="success">{SAVED[sp.saved]}</Notice>}
      {s.status === "Cancelled" && <Notice kind="warn">{s.cancelReason || "This billing is cancelled."} The vehicle stays in STOCK.</Notice>}
      <ol className="billing-steps" aria-label="Billing steps">
        {BILLING_STEPS.map((b) => (
          <li key={b.no} data-state={stepState(b.no)}>
            <b>Step {b.no}</b> {b.title}
            <small>{b.side}</small>
            <Badge value={stepState(b.no)} tone={stepState(b.no) === "Done" ? "green" : stepState(b.no) === "Next" ? "blue" : "gray"} />
          </li>
        ))}
      </ol>
      <SectionTabs
        initial={sp.saved === "form21" ? "step1" : `step${next}`}
        tabs={[
          { key: "step1", label: "Step 1 · RTO · Customer details", content: step1 },
          step2 && { key: "step2", label: "Step 2 · Finance and insurance details", content: step2 },
          step3 && { key: "step3", label: "Step 3 · Tax Invoice · RTO and insurance details", content: step3 },
          {
            key: "history",
            label: "History",
            count: s.history.length,
            content: (
              <Card flush>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>By</th>
                        <th>What</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...s.history].reverse().map((h, i) => (
                        <tr key={i}>
                          <td>{formatTimestamp(h.at)}</td>
                          <td>{h.by}</td>
                          <td>{h.changes.join("; ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
