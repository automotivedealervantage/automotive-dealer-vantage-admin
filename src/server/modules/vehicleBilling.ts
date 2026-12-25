import "server-only";
import type { FieldDef, FormSection, Option } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import type { Column, Row } from "@/lib/table";
import { FORM21_SPEC_FIELDS, type BillingMaster, type BillingMasterKind, type Form21Model, type Form21Specs, type VehicleBillingProfile, type VehicleSale } from "@/lib/types";
import { BILLING_STEPS, BODY_TYPES, EMPTY_PROFILE, EXCEL_MODELS, GST_RATES, GST_STATES, isCng, standardForm21 } from "@/lib/vehicleBilling";
import { dateFilter, loadScoped, matches, RuleError, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { serviceBranchField } from "./vehicles";
import { getStore, type DataStore } from "@/server/store";

/*
 * Vehicle Billing: a STOCK vehicle of the Vehicle Master is sold in three steps.
 *   1 RTO                  customer details + financier (hypothecation), RTO price; Form 21 from here
 *   2 Finance & Insurance  same details confirmed, finance price
 *   3 Tax Invoice          registration + insurance; the Vehicle Master becomes SOLD and the
 *                          existing Service Tracker flow runs (as the RTO update does)
 * Prices come from the dealer's model master (price includes GST) and can be changed at every step.
 * Masters are dealer-level records (branchId ""). There is no customer master.
 */

export const profileId = (dealerId: string) => `vehicleBilling_${dealerId}`;

export async function billingProfile(dealerId: string): Promise<VehicleBillingProfile> {
  const s = await getStore().get("settings", profileId(dealerId));
  return { ...EMPTY_PROFILE, ...(s?.billingProfile ?? {}) };
}

export async function billingMasters(dealerId: string, kind?: BillingMasterKind): Promise<BillingMaster[]> {
  if (!dealerId) return [];
  const needModels = !kind || kind === "Model";
  const [list, common] = await Promise.all([getStore().list("billingMasters", { dealerId, branchId: "" }), needModels ? form21Models() : []]);
  return list
    .filter((m) => !kind || m.kind === kind)
    .map((m) => (m.kind === "Model" ? withCommonForm21(m, common) : m))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const FORM21_MODELS_ID = "form21Models";

/** Form 21 details common to all dealers (Super Admin changes them), starting from the Excel models. */
export async function form21Models(store: Pick<DataStore, "get"> = getStore()): Promise<Form21Model[]> {
  const saved = (await store.get("settings", FORM21_MODELS_ID))?.form21Models ?? [];
  const names = new Set(saved.map((m) => m.name));
  const rest = EXCEL_MODELS.filter((n) => !names.has(n)).map((name) => ({ name, specs: standardForm21(name) }));
  return [...saved, ...rest].sort((a, b) => a.name.localeCompare(b.name));
}

/** Common Form 21 details of a model; a new colour of a known Kargo HD model gets the Excel values. */
export const commonForm21 = (common: Form21Model[], name: string): Form21Specs => common.find((m) => m.name === modelKey(name))?.specs ?? standardForm21(name);

/** Form 21 fields the dealer left blank come from the common list; typed values stay. */
function withCommonForm21(m: BillingMaster, common: Form21Model[]): BillingMaster {
  const blank = Object.entries(commonForm21(common, m.name)).filter(([k]) => !m[k as keyof typeof m]);
  return { ...m, ...Object.fromEntries(blank) };
}

export const modelKey = (s: string) => (s ?? "").trim().replace(/\s+/g, " ").toUpperCase();

/** Active model master of a Vehicle Master model, or undefined. */
export function modelFor(models: BillingMaster[], modelDescription: string): BillingMaster | undefined {
  const key = modelKey(modelDescription);
  return models.find((m) => m.kind === "Model" && m.active && modelKey(m.name) === key);
}

/** Dealer whose masters a user works on (Super Admin chooses one). */
export function billingDealerId(user: SessionUser, chosen?: string): string {
  return user.role === "SUPER_ADMIN" ? chosen ?? "" : user.dealerId ?? "";
}

/** Masters and seller details: dealer login and Super Admin change them; a branch login only reads. */
export const canEditMasters = (user: SessionUser) => user.role === "SUPER_ADMIN" || user.role === "DEALER";

export function assertMastersEditable(user: SessionUser, dealerId: string) {
  if (!canEditMasters(user)) throw new RuleError("Only the dealer login can change billing masters.");
  if (!dealerId || (user.role !== "SUPER_ADMIN" && dealerId !== user.dealerId)) throw new RuleError("Choose a dealer.");
}

export const nameOptions = (list: BillingMaster[], current = ""): Option[] => {
  const names = list.filter((m) => m.active).map((m) => m.name);
  if (current && !names.includes(current)) names.push(current);
  return names.map((n) => ({ value: n, label: n }));
};

// ---------- forms ----------

const states = [...GST_STATES];

export const profileSections: FormSection[] = [
  {
    title: "Seller details printed on the invoice",
    fields: [
      { name: "legalName", label: "Legal / trade name", required: true, maxLength: 150, wide: true, placeholder: "e.g. SWARN TVS (Swarn E Connect Pvt Ltd)" },
      { name: "regdAddress", label: "Registered address", type: "textarea", maxLength: 300 },
      { name: "showroomAddress", label: "Showroom address", type: "textarea", required: true, maxLength: 300 },
      { name: "phone", label: "Phone no.", maxLength: 40 },
      { name: "landline", label: "Landline no.", maxLength: 40 },
      { name: "email", label: "Email", type: "email", maxLength: 120 },
      { name: "gstin", label: "GSTIN", required: true, uppercase: true, maxLength: 15, placeholder: "07ABCDE1234F1Z5" },
      { name: "state", label: "State", type: "select", required: true, options: states, hint: "Customers of another state get IGST instead of CGST + SGST." },
      {
        name: "terms",
        label: "Terms and conditions",
        type: "textarea",
        maxLength: 1200,
        hint: "One per line.",
      },
    ],
  },
];

const form21Fields: FieldDef[] = FORM21_SPEC_FIELDS.map(([name, label]) => ({ name, label, uppercase: true, maxLength: 80, suggest: name === "form21Body" }));

/** Super Admin: Form 21 details of one model for all dealers. */
export const form21ModelSections: FormSection[] = [
  { fields: [{ name: "name", label: "Model (as in Vehicle Master)", required: true, maxLength: 120, uppercase: true, wide: true }, ...form21Fields] },
];

export const modelSections: FormSection[] = [
  {
    title: "Model & price",
    fields: [
      { name: "name", label: "Model (as in Vehicle Master)", required: true, maxLength: 120, uppercase: true, wide: true, suggest: true, hint: "Choose from the list and the Form 21 details fill themselves. Must match the model of the stock vehicles exactly." },
      { name: "price", label: "Price incl. GST (₹)", type: "money", required: true, min: 1, hint: "Fills the price at every billing step; it can be changed on the bill." },
      { name: "gstRate", label: "GST rate (%)", type: "select", required: true, options: [...GST_RATES] },
      { name: "hsn", label: "HSN / SAC", required: true, maxLength: 12, placeholder: "87046000" },
      { name: "bodyType", label: "Body type (invoice)", uppercase: true, maxLength: 40, placeholder: "e.g. FSD" },
      { name: "active", label: "Status", type: "select", required: true, options: ["Active", "Inactive"] },
    ],
  },
  {
    title: "Form 21 details (printed as entered)",
    fields: form21Fields.map((f, i) => (i === 0 ? { ...f, hint: "Filled from the common list of all dealers. A value changed here applies to your dealership only." } : f)),
  },
];

export const nameMasterSections = (kind: "Financier" | "Insurance"): FormSection[] => [
  {
    fields: [
      { name: "name", label: kind === "Financier" ? "Financier name (hypothecation)" : "Insurance company name", required: true, uppercase: true, maxLength: 120, wide: true },
      { name: "active", label: "Status", type: "select", required: true, options: ["Active", "Inactive"] },
    ],
  },
];

export const step1Sections: FormSection[] = [
  {
    title: "Invoice",
    fields: [
      { name: "invoiceNo", label: "Invoice no.", required: true, maxLength: 30, uppercase: true, hint: "Same number on all three steps. Next number of this financial year is filled in." },
      { name: "invoiceDate", label: "Invoice date", type: "date", required: true, notFuture: true },
      { name: "price", label: "RTO price incl. GST (₹)", type: "money", required: true, min: 1, hint: "From the model master; can be changed." },
    ],
  },
  {
    title: "Customer details",
    fields: [
      { name: "customerName", label: "Customer name", required: true, uppercase: true, maxLength: 120 },
      { name: "relationName", label: "Son / wife / daughter of", uppercase: true, maxLength: 120, hint: "Printed on the invoice and Form 21." },
      { name: "address", label: "Address", type: "textarea", required: true, maxLength: 400 },
      { name: "pinCode", label: "PIN code", maxLength: 6, placeholder: "110009" },
      { name: "state", label: "State", type: "select", required: true, options: states },
      { name: "mobile", label: "Mobile number", type: "mobile", required: true },
      { name: "dob", label: "Date of birth", type: "date", notFuture: true },
      { name: "aadhaar", label: "Aadhaar no.", maxLength: 14, placeholder: "12 digits" },
      { name: "pan", label: "PAN", uppercase: true, maxLength: 10, placeholder: "ABCDE1234F" },
      { name: "customerType", label: "Customer type", type: "select", dynamic: true, dependsOn: "branchId", required: true },
    ],
  },
  {
    title: "Vehicle & financier",
    fields: [
      { name: "colour", label: "Colour", uppercase: true, maxLength: 40, required: true },
      { name: "financierName", label: "Financier (hypothecation)", type: "select", dynamic: true, required: true, hint: "From the Financier master. Add CASH there for cash sales." },
    ],
  },
];

export const step2Sections: FormSection[] = [
  {
    title: "Finance and insurance details",
    fields: [
      { name: "price", label: "Finance price incl. GST (₹)", type: "money", required: true, min: 1, hint: "Filled from the RTO step; can be changed." },
      { name: "confirm", label: "Confirmation", type: "checkbox", required: true, placeholder: "Customer name, details and financier name of step 1 are correct", wide: true },
    ],
  },
];

export const step3Sections: FormSection[] = [
  {
    title: "Tax invoice",
    fields: [
      { name: "price", label: "Invoice price incl. GST (₹)", type: "money", required: true, min: 1, hint: "Filled from the finance step; can be changed." },
      { name: "received", label: "Received (₹)", type: "money", hint: "Amount already received; the rest prints as balance." },
    ],
  },
  {
    title: "RTO details",
    fields: [
      { name: "registrationNo", label: "Registration no.", required: true, uppercase: true, maxLength: 15, placeholder: "DL1LAB1234" },
      { name: "registrationDate", label: "Registration date", type: "date", required: true, notFuture: true, hint: "Service Tracker due dates are calculated from this date." },
      serviceBranchField,
    ],
  },
  {
    title: "Insurance details",
    fields: [
      { name: "insuranceCompany", label: "Insurance company", type: "select", dynamic: true, required: true },
      { name: "insurancePolicyNo", label: "Policy no.", required: true, uppercase: true, maxLength: 60 },
      { name: "insuranceDate", label: "Insurance (policy) date", type: "date", required: true },
      { name: "insuranceExpiryDate", label: "Insurance expiry date", type: "date", required: true },
    ],
  },
];

/** All details of an invoiced bill on one form; each step keeps its own price. */
export const modifySections: FormSection[] = [
  {
    title: "Invoice & prices",
    fields: [
      { name: "invoiceNo", label: "Invoice no.", required: true, maxLength: 30, uppercase: true },
      { name: "invoiceDate", label: "Invoice date", type: "date", required: true, notFuture: true },
      { name: "rtoPrice", label: "Step 1 · RTO price incl. GST (₹)", type: "money", required: true, min: 1 },
      { name: "financePrice", label: "Step 2 · Finance price incl. GST (₹)", type: "money", required: true, min: 1 },
      { name: "price", label: "Step 3 · Invoice price incl. GST (₹)", type: "money", required: true, min: 1 },
      { name: "received", label: "Received (₹)", type: "money" },
    ],
  },
  ...step1Sections.slice(1),
  ...step3Sections.slice(1),
  {
    title: "Reason",
    fields: [{ name: "reason", label: "Reason for the change", type: "textarea", required: true, maxLength: 300, hint: "Kept in the bill's History." }],
  },
];

/** Asked for each vehicle; axles and body start from the model master. */
export const form21Sections = (model?: BillingMaster, savedBody = ""): FormSection[] => [
  {
    title: "Form 21",
    fields: [
      { name: "deliveryDate", label: "Delivery date", type: "date", required: true, hint: "Filled from the invoice date; check it." },
      { name: "mfgMonthYear", label: "Month and year of manufacture", required: true, maxLength: 10, placeholder: "9/2026" },
      { name: "relationName", label: "Son / wife / daughter of", required: true, uppercase: true, maxLength: 120 },
      { name: "tempSame", label: "Temporary address", type: "checkbox", placeholder: "Same as permanent address (prints SAME AS ABOVE)" },
      { name: "tempAddress", label: "Temporary address (if different)", type: "textarea", maxLength: 400, showIf: { field: "tempSame", in: [""] }, requiredIf: { field: "tempSame", in: [""] } },
      { name: "form21Body", label: "Type of body", type: "select", options: [...new Set([...BODY_TYPES, model?.form21Body ?? "", savedBody])].filter(Boolean) },
      { name: "otherAxle", label: "Any other axle", uppercase: true, maxLength: 80 },
      { name: "tandemAxle", label: "Tandem axle", uppercase: true, maxLength: 80 },
      ...(isCng(`${model?.fuel} ${model?.name}`)
        ? [
            { name: "cngKitNo", label: "CNG Kit No.", uppercase: true, maxLength: 60 },
            { name: "cngCylinderNo", label: "CNG CYL No. (cylinder)", uppercase: true, maxLength: 60 },
          ]
        : []),
    ],
  },
];

// ---------- list ----------

export const saleColumns: Column[] = [
  { key: "invoiceNo", label: "Invoice No.", link: true },
  { key: "invoiceDate", label: "Invoice Date", type: "date" },
  { key: "stage", label: "Step", type: "badge" },
  { key: "chassisNo", label: "Chassis No." },
  { key: "modelDescription", label: "Model" },
  { key: "customerName", label: "Customer" },
  { key: "mobile", label: "Mobile" },
  { key: "financierName", label: "Financier" },
  { key: "price", label: "Amount", type: "money", total: true },
  { key: "registrationNo", label: "Registration No." },
  { key: "form21", label: "Form 21" },
  { key: "branch", label: "Branch" },
];

export function stageOf(s: VehicleSale): string {
  if (s.status === "Cancelled") return "Cancelled";
  if (s.status === "Invoiced") return "Invoiced";
  return `Step ${s.step} of 3 done`;
}

export async function listSales(user: SessionUser, sp: SP): Promise<{ rows: Row[]; all: VehicleSale[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "vehicleSales", sp), nameMaps()]);
  const rows = all
    .filter((s) => !sp.stage || stageOf(s) === sp.stage)
    .filter((s) => dateFilter(sp, s.invoiceDate))
    .filter((s) => matches(sp.q, s.invoiceNo, s.chassisNo, s.engineNo, s.modelDescription, s.customerName, s.mobile, s.financierName, s.registrationNo))
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceNo.localeCompare(a.invoiceNo, "en-IN", { numeric: true }))
    .map((s) => ({
      id: s.id,
      href: `/vehicle-billing/${s.id}`,
      invoiceNo: s.invoiceNo,
      invoiceDate: s.invoiceDate,
      stage: stageOf(s),
      chassisNo: s.chassisNo,
      modelDescription: s.modelDescription,
      customerName: s.customerName,
      mobile: s.mobile,
      financierName: s.financierName,
      price: (s.invoice ?? s.finance ?? s.rto).price,
      registrationNo: s.registrationNo ?? "",
      form21: s.form21 ? "Made" : "—",
      branch: names.branch.get(s.branchId) ?? "",
    }));
  return { rows, all };
}

export const SALE_STAGES = ["Step 1 of 3 done", "Step 2 of 3 done", "Invoiced", "Cancelled"];

/** The sale of a vehicle that is not cancelled, if any. */
export async function activeSaleOf(vehicleId: string, store = getStore()): Promise<VehicleSale | undefined> {
  return (await store.list("vehicleSales", { vehicleId })).find((s) => s.status !== "Cancelled");
}

export const stepTitle = (no: number) => BILLING_STEPS[no - 1]?.title ?? "";
