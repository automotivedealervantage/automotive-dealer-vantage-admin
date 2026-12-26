import "server-only";
import type { FieldDef, FormSection } from "@/lib/forms";
import { canAccess, type SessionUser } from "@/lib/permissions";
import { insuranceStatus, INSURANCE_STATUSES, serviceDueDates, serviceType } from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import type { Branch, Vehicle } from "@/lib/types";
import { dateFilter, loadScoped, matches, RuleError, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { getStore, type DataStore } from "@/server/store";

export const VEHICLE_STATUSES = ["STOCK", "SOLD", "OTHER DEALER SOLD"] as const;

export const STOCK_AGE_BANDS = ["Up to 30 days", "31-60 days", "Over 60 days"] as const;

/** Stock age band from the TVSM billing date. */
export function stockAgeBand(v: Vehicle, today: string): string {
  if (!v.billingDate) return STOCK_AGE_BANDS[0];
  const days = Math.round((Date.parse(today) - Date.parse(v.billingDate)) / 86_400_000);
  return days <= 30 ? STOCK_AGE_BANDS[0] : days <= 60 ? STOCK_AGE_BANDS[1] : STOCK_AGE_BANDS[2];
}
export const STOCK_LOCATIONS = ["Showroom", "Godown", "Display", "Workshop", "In Transit"] as const;

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

export const pdiSections: FormSection[] = [
  {
    title: "Vehicle (PDI) details",
    fields: [
      { name: "chassisNo", label: "Chassis / Frame no.", required: true, uppercase: true, maxLength: 30 },
      { name: "engineNo", label: "Engine / Motor no.", required: true, uppercase: true, maxLength: 30 },
      { name: "batterySlNo", label: "Battery serial no.", uppercase: true, maxLength: 40 },
      { name: "modelDescription", label: "Model description", required: true, maxLength: 120 },
      { name: "stockLocation", label: "Stock location", type: "select", options: STOCK_LOCATIONS, required: true },
    ],
  },
  {
    title: "Purchase",
    fields: [
      { name: "purchaseType", label: "Purchase type", type: "select", options: ["TVSM", "DEALER"], required: true },
      {
        name: "purchaseDealerCode",
        label: "Purchase dealer code",
        uppercase: true,
        maxLength: 30,
        hint: "Type the code: dealer name and city fill in.",
        showIf: { field: "purchaseType", in: ["DEALER"] },
        requiredIf: { field: "purchaseType", in: ["DEALER"] },
      },
      { name: "purchaseDealerName", label: "Purchase dealer name", maxLength: 120, showIf: { field: "purchaseType", in: ["DEALER"] }, requiredIf: { field: "purchaseType", in: ["DEALER"] } },
      { name: "purchaseDealerCity", label: "Purchase dealer city", maxLength: 80, showIf: { field: "purchaseType", in: ["DEALER"] }, requiredIf: { field: "purchaseType", in: ["DEALER"] } },
      { name: "tvsmInvoiceNo", label: "TVSM invoice no.", required: true, uppercase: true, maxLength: 40 },
      { name: "billingDate", label: "TVSM billing date", type: "date", required: true, notFuture: true },
      { name: "remark", label: "Remark", type: "textarea", maxLength: 500 },
    ],
  },
];

/** Whose Service Tracker gets the vehicle; asked in the RTO update and in Vehicle Billing. */
export const serviceBranchField: FieldDef = { name: "serviceBranchId", label: "Service branch", type: "select", dynamic: true, required: true, hint: "The vehicle goes to this branch's Service Tracker." };

export const rtoSections: FormSection[] = [
  {
    title: "Retail sale & RTO",
    fields: [
      { name: "customerName", label: "Customer name", required: true, maxLength: 120 },
      { name: "mobileNo", label: "Customer mobile", type: "mobile", required: true },
      { name: "customerType", label: "Customer type", type: "select", dynamic: true, dependsOn: "branchId", required: true },
      { name: "registrationNo", label: "Registration no.", required: true, uppercase: true, maxLength: 15, placeholder: "MH12AB1234", hint: "Vehicle number from the RTO." },
      { name: "registrationDate", label: "Registration (sale) date", type: "date", required: true, notFuture: true, hint: "Service Tracker due dates are calculated from this date." },
      { name: "salesBranchName", label: "Sales branch", maxLength: 120 },
      serviceBranchField,
    ],
  },
  {
    title: "Insurance",
    fields: [
      { name: "insuranceCompany", label: "Insurance company", maxLength: 120 },
      { name: "insurancePolicyNo", label: "Insurance policy no.", uppercase: true, maxLength: 60, hint: "Required when an insurance company is entered." },
      { name: "insuranceExpiryDate", label: "Insurance expiry date", type: "date", hint: "Required when an insurance company is entered." },
    ],
  },
];

/** Dealer code -> dealer name and city (from the DMS dealers, or earlier entries). */
export const PURCHASE_DEALER_AUTOFILL = { field: "purchaseDealerCode", source: "dealerCode" as const, map: { dealerName: "purchaseDealerName", dealerCity: "purchaseDealerCity" } };
export const RECEIVING_DEALER_AUTOFILL = { field: "receivingDealerCode", source: "dealerCode" as const, map: { dealerName: "receivingDealerName", dealerCity: "receivingDealerLocation" } };

export const transferSections: FormSection[] = [
  {
    title: "Other dealer sale",
    fields: [
      { name: "receivingDealerCode", label: "Receiving dealer code", required: true, uppercase: true, maxLength: 30, hint: "Type the code: dealer name and city fill in." },
      { name: "receivingDealerName", label: "Receiving dealer name", required: true, maxLength: 120 },
      { name: "receivingDealerLocation", label: "Receiving dealer location", required: true, maxLength: 120 },
      { name: "dealerSaleDate", label: "Dealer sale date", type: "date", required: true, notFuture: true },
      { name: "remark", label: "Remark", type: "textarea", maxLength: 500 },
    ],
  },
];

export const insuranceSections: FormSection[] = [
  {
    title: "Insurance renewal",
    fields: [
      { name: "insuranceCompany", label: "Insurance company", required: true, maxLength: 120 },
      { name: "insurancePolicyNo", label: "Policy no.", required: true, uppercase: true, maxLength: 60 },
      { name: "insuranceExpiryDate", label: "New expiry date", type: "date", required: true },
    ],
  },
];

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export const vehicleColumns: Column[] = [
  { key: "chassisNo", label: "Chassis no.", type: "mono", link: true },
  { key: "engineNo", label: "Engine no.", type: "mono" },
  { key: "modelDescription", label: "Model" },
  { key: "billingDate", label: "Billing date", type: "date" },
  { key: "tvsmInvoiceNo", label: "TVSM invoice" },
  { key: "stockLocation", label: "Location" },
  { key: "purchaseType", label: "Purchase" },
  { key: "ageDays", label: "Stock age", type: "days" },
  { key: "status", label: "Status", type: "badge" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "batterySlNo", label: "Battery no.", exportOnly: true },
  { key: "purchaseDealerCode", label: "Purchase dealer code", exportOnly: true },
  { key: "purchaseDealerName", label: "Purchase dealer", exportOnly: true },
  { key: "purchaseDealerCity", label: "Purchase dealer city", exportOnly: true },
  { key: "remark", label: "Remark", exportOnly: true },
];

export const stockColumns: Column[] = [
  { key: "chassisNo", label: "Chassis no.", type: "mono", link: true },
  { key: "engineNo", label: "Engine no.", type: "mono" },
  { key: "modelDescription", label: "Model" },
  { key: "billingDate", label: "Billing date", type: "date" },
  { key: "ageDays", label: "Stock age", type: "days" },
  { key: "stockLocation", label: "Location" },
  { key: "purchaseType", label: "Purchase" },
  { key: "purchaseDealer", label: "Purchased from" },
  { key: "tvsmInvoiceNo", label: "TVSM invoice" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "batterySlNo", label: "Battery no.", exportOnly: true },
  { key: "remark", label: "Remark", exportOnly: true },
];

export const soldColumns: Column[] = [
  { key: "chassisNo", label: "Chassis no.", type: "mono", link: true },
  { key: "modelDescription", label: "Model" },
  { key: "registrationNo", label: "Reg. no.", type: "mono" },
  { key: "customerName", label: "Customer" },
  { key: "mobileNo", label: "Mobile" },
  { key: "customerType", label: "Customer type" },
  { key: "registrationDate", label: "Reg. date", type: "date" },
  { key: "insuranceCompany", label: "Insurance" },
  { key: "insuranceExpiryDate", label: "Ins. expiry", type: "date" },
  { key: "insuranceStatus", label: "Insurance status", type: "badge" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "insurancePolicyNo", label: "Policy no.", exportOnly: true },
  { key: "engineNo", label: "Engine no.", exportOnly: true },
  { key: "salesBranchName", label: "Sales branch", exportOnly: true },
];

export const transferColumns: Column[] = [
  { key: "chassisNo", label: "Chassis no.", type: "mono", link: true },
  { key: "modelDescription", label: "Model" },
  { key: "receivingDealerCode", label: "Dealer code", type: "mono" },
  { key: "receivingDealerName", label: "Receiving dealer" },
  { key: "receivingDealerLocation", label: "Location" },
  { key: "dealerSaleDate", label: "Sale date", type: "date" },
  { key: "billingDate", label: "Billing date", type: "date" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "engineNo", label: "Engine no.", exportOnly: true },
];

export const insuranceColumns: Column[] = [
  { key: "chassisNo", label: "Chassis no.", type: "mono", link: true },
  { key: "customerName", label: "Customer" },
  { key: "mobileNo", label: "Mobile" },
  { key: "modelDescription", label: "Model" },
  { key: "registrationNo", label: "Reg. no.", type: "mono" },
  { key: "insuranceCompany", label: "Insurance company" },
  { key: "insurancePolicyNo", label: "Policy no." },
  { key: "insuranceExpiryDate", label: "Expiry date", type: "date" },
  { key: "insuranceStatus", label: "Status", type: "badge" },
  { key: "renewals", label: "Renewals", type: "number" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

function baseRow(v: Vehicle, names: Awaited<ReturnType<typeof nameMaps>>, today: string): Row {
  return {
    id: v.id,
    href: `/vehicles/${v.id}`,
    chassisNo: v.chassisNo,
    engineNo: v.engineNo,
    batterySlNo: v.batterySlNo,
    modelDescription: v.modelDescription,
    billingDate: v.billingDate,
    tvsmInvoiceNo: v.tvsmInvoiceNo,
    stockLocation: v.stockLocation,
    purchaseType: v.purchaseType,
    purchaseDealerName: v.purchaseDealerName,
    purchaseDealerCode: v.purchaseDealerCode ?? "",
    purchaseDealerCity: v.purchaseDealerCity ?? "",
    purchaseDealer: v.purchaseType === "DEALER" ? [v.purchaseDealerCode, v.purchaseDealerName, v.purchaseDealerCity].filter(Boolean).join(" · ") : "TVSM",
    status: v.status,
    remark: v.remark,
    customerName: v.customerName,
    mobileNo: v.mobileNo,
    customerType: v.customerType,
    registrationDate: v.registrationDate,
    registrationNo: v.registrationNo ?? "",
    salesBranchName: v.salesBranchName,
    insuranceCompany: v.insuranceCompany,
    insurancePolicyNo: v.insurancePolicyNo ?? "",
    insuranceExpiryDate: v.insuranceExpiryDate,
    insuranceStatus: v.status === "SOLD" ? insuranceStatus(v, today) : null,
    renewals: v.insuranceHistory.length,
    receivingDealerCode: v.receivingDealerCode ?? "",
    receivingDealerName: v.receivingDealerName,
    receivingDealerLocation: v.receivingDealerLocation,
    dealerSaleDate: v.dealerSaleDate,
    ageDays: v.status === "STOCK" && v.billingDate ? Math.max(0, Math.round((Date.parse(today) - Date.parse(v.billingDate)) / 86_400_000)) : null,
    branch: names.branch.get(v.branchId) ?? "—",
    dealer: names.dealer.get(v.dealerId) ?? "—",
  };
}

export type VehicleView = "all" | "stock" | "sold" | "transfer" | "insurance";

export async function listVehicles(user: SessionUser, sp: SP, view: VehicleView, today: string): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "vehicles", sp), nameMaps()]);
  let list = all;
  if (view === "sold" || view === "insurance") list = list.filter((v) => v.status === "SOLD");
  if (view === "transfer") list = list.filter((v) => v.status === "OTHER DEALER SOLD");
  if (view === "stock") list = list.filter((v) => v.status === "STOCK");
  if (view === "stock" && sp.location) list = list.filter((v) => v.stockLocation === sp.location);
  if (view === "stock" && sp.age) list = list.filter((v) => stockAgeBand(v, today) === sp.age);
  if (view === "all" && sp.status) list = list.filter((v) => v.status === sp.status);
  if (view === "insurance" && sp.insurance) list = list.filter((v) => insuranceStatus(v, today) === sp.insurance);
  if (sp.purchase) list = list.filter((v) => v.purchaseType === sp.purchase);
  const dateOf = (v: Vehicle) => (view === "sold" ? v.registrationDate : view === "transfer" ? v.dealerSaleDate : view === "insurance" ? v.insuranceExpiryDate : v.billingDate);
  list = list
    .filter((v) => dateFilter(sp, dateOf(v)))
    .filter((v) => matches(sp.q, v.chassisNo, v.engineNo, v.batterySlNo, v.modelDescription, v.tvsmInvoiceNo, v.customerName, v.mobileNo, v.registrationNo, v.insurancePolicyNo, v.receivingDealerName, v.receivingDealerCode, v.purchaseDealerName, v.purchaseDealerCode))
    .sort((a, b) => (dateOf(b) || "").localeCompare(dateOf(a) || ""));

  if (view === "stock") list.sort((a, b) => (a.billingDate || "").localeCompare(b.billingDate || "")); // oldest stock first
  const rows = list.map((v) => baseRow(v, names, today));
  let stats: Stat[] = [];
  if (view === "all") {
    stats = [
      { label: "Total vehicles", value: String(all.length), tone: "blue" },
      { label: "In stock", value: String(all.filter((v) => v.status === "STOCK").length), tone: "orange", href: "/vehicles?status=STOCK" },
      { label: "Retail sold", value: String(all.filter((v) => v.status === "SOLD").length), tone: "green", href: canAccess(user, "soldVehicles") ? "/vehicles/sold" : "/vehicles?status=SOLD" },
      { label: "Other dealer sold", value: String(all.filter((v) => v.status === "OTHER DEALER SOLD").length), tone: "purple", href: canAccess(user, "otherDealerSale") ? "/vehicles/other-dealer-sales" : undefined },
    ];
  } else if (view === "stock") {
    const stock = all.filter((v) => v.status === "STOCK");
    const band = (b: string) => stock.filter((v) => stockAgeBand(v, today) === b).length;
    stats = [
      { label: "Vehicles in stock", value: String(stock.length), tone: "blue" },
      { label: "Up to 30 days", value: String(band(STOCK_AGE_BANDS[0])), tone: "green", href: `/vehicles/stock?age=${encodeURIComponent(STOCK_AGE_BANDS[0])}` },
      { label: "31-60 days", value: String(band(STOCK_AGE_BANDS[1])), tone: "orange", href: `/vehicles/stock?age=${encodeURIComponent(STOCK_AGE_BANDS[1])}` },
      { label: "Over 60 days", value: String(band(STOCK_AGE_BANDS[2])), tone: "red", href: `/vehicles/stock?age=${encodeURIComponent(STOCK_AGE_BANDS[2])}` },
    ];
  } else if (view === "insurance" || view === "sold") {
    const sold = all.filter((v) => v.status === "SOLD");
    const by = (s: string) => sold.filter((v) => insuranceStatus(v, today) === s).length;
    const insuranceList = (s: string) => (canAccess(user, "vehicleInsurance") ? `/vehicles/insurance?insurance=${s}` : undefined);
    stats = [
      { label: "Sold vehicles", value: String(sold.length), tone: "blue" },
      { label: "Valid insurance", value: String(by("Valid")), tone: "green", href: insuranceList("Valid") },
      { label: "Expiring in 30 days", value: String(by("Expiring Soon")), tone: "orange", href: insuranceList("Expiring+Soon") },
      { label: "Expired", value: String(by("Expired")), tone: "red", href: insuranceList("Expired") },
      { label: "Details pending", value: String(by("Details Pending")), tone: "gray", href: insuranceList("Details+Pending") },
    ];
  } else {
    stats = [{ label: "Other dealer sales", value: String(list.length), tone: "purple" }];
  }
  return { rows, stats };
}

export { INSURANCE_STATUSES };

// ---------------------------------------------------------------------------
// RTO -> Service Tracker link (client rule)
// ---------------------------------------------------------------------------

/** Branches of the dealer with a workshop; `keepId` (the current choice) stays even when it was switched off later. */
export async function serviceBranches(dealerId: string, keepId = ""): Promise<Branch[]> {
  const list = await getStore().list("branches", { dealerId });
  return list.filter((b) => b.id === keepId || (b.active && b.serviceEnabled !== false)).sort((a, b) => a.name.localeCompare(b.name));
}

/** The branch whose Service Tracker has a SOLD vehicle; "" while it is not sold. */
export const currentServiceBranch = (v: Vehicle) => (v.status === "SOLD" ? v.serviceBranchId || v.branchId : "");

/** Options and first value of the Service branch field. */
export async function serviceBranchChoice(v: Vehicle) {
  const branches = await serviceBranches(v.dealerId, currentServiceBranch(v));
  const first = currentServiceBranch(v) || v.branchId;
  return { options: branches.map((b) => ({ value: b.id, label: b.name })), value: branches.some((b) => b.id === first) ? first : "" };
}

/** The chosen service branch, or an error when it is not one of the vehicle's dealer. */
export async function assertServiceBranch(v: Vehicle, branchId: string): Promise<Branch> {
  const branch = (await serviceBranches(v.dealerId, currentServiceBranch(v))).find((b) => b.id === branchId);
  if (!branch) throw new RuleError("Choose a service branch from the list.");
  return branch;
}

/**
 * After a successful RTO update the vehicle appears in the Service Tracker of its service branch
 * exactly once, with sale date = registration date and services 1-6.
 * On a later RTO edit, customer details are synced and due dates of
 * services not yet completed are recalculated from the new date. Another service
 * branch moves the tracker, only while no service work is recorded on it.
 */
export async function syncServiceTracker(tx: DataStore, v: Vehicle): Promise<"created" | "updated"> {
  const existing = (await tx.list("serviceVehicles", { sourceVehicleId: v.id }))[0];
  const branchId = v.serviceBranchId || existing?.branchId || v.branchId;
  const data = {
    tvsmBillingDate: v.billingDate,
    tvsmInvoiceNo: v.tvsmInvoiceNo,
    partDesc: v.modelDescription,
    saleDate: v.registrationDate,
    customerName: v.customerName,
    mobileNumber: v.mobileNo,
    frameNo: v.chassisNo,
    engNo: v.engineNo,
    customerType: v.customerType,
    purchaseType: v.purchaseType,
    purchaseDealerName: v.purchaseDealerName,
    registrationNo: v.registrationNo ?? "",
  };
  if (existing && existing.branchId !== branchId) {
    // records are stored under their branch, so the untouched tracker is made again there
    const [entries, calls] = [await tx.list("serviceEntries", { vehicleId: existing.id }), await tx.list("serviceCalls", { vehicleId: existing.id })];
    if (calls.length || entries.some((e) => e.completedDate || e.appointmentDate || e.remarks)) {
      throw new RuleError("Calls, appointments or services are already recorded for this vehicle in Service Tracker, so its service branch cannot be changed.");
    }
    for (const e of entries) await tx.remove("serviceEntries", e.id);
    await tx.remove("serviceVehicles", existing.id);
  } else if (existing) {
    await tx.update("serviceVehicles", existing.id, data);
    if (existing.saleDate !== v.registrationDate) {
      const entries = await tx.list("serviceEntries", { vehicleId: existing.id });
      for (const e of entries) {
        if (!e.completedDate) await tx.update("serviceEntries", e.id, serviceDueDates(v.registrationDate, e.serviceNo));
      }
    }
    return "updated";
  }
  const sv = await tx.create("serviceVehicles", { dealerId: v.dealerId, branchId, ...data, assignedCre: "", sourceVehicleId: v.id });
  for (let n = 1; n <= 6; n++) {
    await tx.create("serviceEntries", {
      dealerId: v.dealerId,
      branchId,
      vehicleId: sv.id,
      serviceNo: n,
      ...serviceDueDates(v.registrationDate, n),
      serviceType: serviceType(n),
      appointmentDate: "",
      completedDate: "",
      billAmount: 0,
      paymentStatus: "Pending",
      serviceInvoiceNo: "",
      serviceCenter: "",
      advisorName: "",
      remarks: "",
    });
  }
  return existing ? "updated" : "created";
}
