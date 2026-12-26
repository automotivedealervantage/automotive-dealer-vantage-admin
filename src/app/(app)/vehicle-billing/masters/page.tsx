import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { ButtonLink, Card, Notice, PageHeader, SavedNotice } from "@/components/ui";
import type { Column } from "@/lib/table";
import { missingProfile } from "@/lib/vehicleBilling";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { billingDealerId, billingMasters, billingProfile, canEditMasters, form21Models, profileSections } from "@/server/modules/vehicleBilling";
import { saveBillingProfileAction } from "@/server/modules/vehicleBilling.actions";
import { getStore } from "@/server/store";
import { DealerPicker } from "./DealerPicker";

export const metadata: Metadata = { title: "Billing Masters" };

const modelColumns: Column[] = [
  { key: "name", label: "Model", link: true },
  { key: "price", label: "Price incl. GST", type: "money" },
  { key: "gst", label: "GST" },
  { key: "hsn", label: "HSN" },
  { key: "bodyType", label: "Body Type" },
  { key: "form21", label: "Form 21 details" },
  { key: "status", label: "Status", type: "badge" },
];
const form21Columns: Column[] = [
  { key: "name", label: "Model", link: true },
  { key: "power", label: "Power" },
  { key: "fuel", label: "Fuel" },
  { key: "unladenWeight", label: "Unladen Weight" },
  { key: "form21", label: "Form 21 details" },
];
const nameColumns: Column[] = [
  { key: "name", label: "Name", link: true },
  { key: "status", label: "Status", type: "badge" },
];

/** Dealer-level masters of Vehicle Billing: seller details, model & price, financiers, insurance companies. */
export default async function BillingMastersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleBilling");
  const sp = await readSP(searchParams);
  const dealerId = billingDealerId(user, sp.dealer);
  const editable = canEditMasters(user);
  const dealers = user.role === "SUPER_ADMIN" ? (await getStore().list("dealers")).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const header = (
    <PageHeader
      title="Billing Masters"
      description="Seller details, model-wise price (incl. GST) with HSN and Form 21 details, financiers and insurance companies. Price changes apply to new bills only."
      back={{ href: "/vehicle-billing", label: "Vehicle Billing" }}
    />
  );
  if (!dealerId)
    return (
      <>
        {header}
        <DealerPicker dealers={dealers} value="" path="/vehicle-billing/masters" />
        {user.role === "SUPER_ADMIN" && (
          <>
            <SavedNotice sp={sp} />
            <Card
              title="Form 21 details (all dealers)"
              description="Filled automatically when a dealer adds the model. Price, GST, HSN and body type are set by each dealer."
              actions={
                <ButtonLink href="/vehicle-billing/masters/edit?kind=Form21" icon="plus" variant="primary">
                  Add model
                </ButtonLink>
              }
              flush
            >
              <DataTable
                columns={form21Columns}
                rows={(await form21Models()).map(({ name, specs }) => ({
                  id: name,
                  href: `/vehicle-billing/masters/edit?kind=Form21&model=${encodeURIComponent(name)}`,
                  name,
                  power: specs.power ?? "",
                  fuel: specs.fuel ?? "",
                  unladenWeight: specs.unladenWeight ?? "",
                  form21: specs.vehicleClass && specs.makerName && specs.grossWeight ? "Filled" : "Incomplete",
                }))}
              />
            </Card>
          </>
        )}
      </>
    );
  const [profile, masters] = await Promise.all([billingProfile(dealerId), billingMasters(dealerId)]);
  const q = user.role === "SUPER_ADMIN" ? `dealer=${dealerId}&` : "";
  const editHref = (kind: string, id = "") => `/vehicle-billing/masters/edit?${q}kind=${kind}${id ? `&id=${id}` : ""}`;
  const rows = (kind: string) => masters.filter((m) => m.kind === kind);
  const addButton = (kind: string, label: string) =>
    editable && (
      <ButtonLink href={editHref(kind)} icon="plus" variant="primary">
        {label}
      </ButtonLink>
    );
  const missing = missingProfile(profile);
  return (
    <>
      {header}
      {user.role === "SUPER_ADMIN" && <DealerPicker dealers={dealers} value={dealerId} path="/vehicle-billing/masters" />}
      <SavedNotice sp={sp} />
      {!editable && <Notice kind="info">Only the dealer login can change these masters.</Notice>}
      <SectionTabs
        initial={sp.tab ?? (missing.length ? "profile" : "Model")}
        tabs={[
          {
            key: "profile",
            label: "Seller details",
            content: (
              <Card title="Seller details on the invoice" description="Printed at the top of every invoice. The GSTIN state decides CGST + SGST or IGST.">
                {missing.length > 0 && <Notice kind="warn">Fill these before billing: {missing.join(", ")}.</Notice>}
                {editable ? (
                  <EntityForm sections={profileSections} defaults={{ ...profile }} action={saveBillingProfileAction.bind(null, dealerId)} submitLabel="Save seller details" />
                ) : (
                  <p>{profile.legalName || "Not filled yet."}</p>
                )}
              </Card>
            ),
          },
          {
            key: "Model",
            label: "Model & price",
            count: rows("Model").length,
            content: (
              <Card title="Model & price" actions={addButton("Model", "Add model")} flush>
                <DataTable
                  columns={modelColumns}
                  rows={rows("Model").map((m) => ({
                    id: m.id,
                    href: editable ? editHref("Model", m.id) : undefined,
                    name: m.name,
                    price: m.price ?? 0,
                    gst: `${m.gstRate ?? 0}%`,
                    hsn: m.hsn ?? "",
                    bodyType: m.bodyType ?? "",
                    form21: m.vehicleClass && m.makerName && m.grossWeight ? "Filled" : "Incomplete",
                    status: m.active ? "Active" : "Inactive",
                  }))}
                  emptyTitle="No models yet"
                  emptyText="Add each model sold, with its price including GST, GST rate and HSN."
                />
              </Card>
            ),
          },
          {
            key: "Financier",
            label: "Financiers",
            count: rows("Financier").length,
            content: (
              <Card title="Financiers (hypothecation)" description="Add CASH as well if cash sales are billed." actions={addButton("Financier", "Add financier")} flush>
                <DataTable columns={nameColumns} rows={rows("Financier").map((m) => ({ id: m.id, href: editable ? editHref("Financier", m.id) : undefined, name: m.name, status: m.active ? "Active" : "Inactive" }))} emptyTitle="No financiers yet" emptyText="Add the financiers used as hypothecation." />
              </Card>
            ),
          },
          {
            key: "Insurance",
            label: "Insurance companies",
            count: rows("Insurance").length,
            content: (
              <Card title="Insurance companies" description="Chosen at step 3 (Tax Invoice)." actions={addButton("Insurance", "Add insurance company")} flush>
                <DataTable columns={nameColumns} rows={rows("Insurance").map((m) => ({ id: m.id, href: editable ? editHref("Insurance", m.id) : undefined, name: m.name, status: m.active ? "Active" : "Inactive" }))} emptyTitle="No insurance companies yet" emptyText="Add the insurance companies used." />
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
