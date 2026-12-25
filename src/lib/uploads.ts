/**
 * Bulk Excel uploads, matching the client's app:
 *
 *  - PDI      (Vehicle Master)   create STOCK vehicles; duplicates skipped        any Vehicle Master user
 *  - RTO      (Vehicle Master)   mark existing vehicles SOLD + Service Tracker   any Vehicle Master user
 *  - Warranty (claims)           new claims; any error stops the whole upload    Super Admin
 *  - FSC      (claims)           new or update existing; any error stops it      Super Admin
 *  - Accident (claims)           new claims; any error stops the whole upload    Super Admin
 *  - Service Tracker             create or update vehicles + services 1-6         any Service Tracker user
 *  - Employees                   new employees with auto codes; duplicates skipped any Employees user
 *
 * This file is pure (shared by the upload page, the template download and the
 * server processors). Header matching ignores case, spaces and punctuation, so
 * "TVSM Invoice No." and "tvsm_invoice_no" both match.
 */

import type { AlertGate } from "./action-state";
import type { ModuleKey } from "./permissions";

export type UploadKey = "pdi" | "rto" | "warranty" | "fsc" | "accident" | "service" | "employees";

export interface UploadColumn {
  key: string;
  label: string;
  /** other accepted header names */
  aliases?: string[];
  /** the column must exist in the sheet */
  required?: boolean;
  /** shown on the page and in the template's instructions sheet */
  format?: string;
}

export interface UploadSpec {
  key: UploadKey;
  title: string;
  description: string;
  module: ModuleKey;
  superAdminOnly?: boolean;
  /** "branch": dealer + branch must be chosen; "dealer": the whole dealer (RTO finds vehicles by chassis) */
  scope: "branch" | "dealer";
  /** true: rows are checked first and nothing is saved if any row has an error (client's claim uploads) */
  allOrNothing: boolean;
  sheetName: string;
  backHref: string;
  backLabel: string;
  columns: UploadColumn[];
}

export const MAX_UPLOAD_ROWS = 2000;
/** Vercel accepts request bodies up to 4.5 MB. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const DATE = "Date (DD-MM-YYYY or an Excel date)";
const AMOUNT = "Amount in ₹ (numbers only)";

const claimColumns: UploadColumn[] = [
  { key: "invoiceDate", label: "Date", aliases: ["Invoice Date", "Claim Date"], required: true, format: DATE },
  { key: "invoiceNo", label: "Ref No", aliases: ["Reference No", "Reference Number", "Invoice No", "Invoice Number", "Claim No", "Claim Number"], required: true, format: "Claim reference (unique per branch)" },
  { key: "sapRsoNo", label: "SAP RSO No", aliases: ["RSO", "SAP RSO Number", "SAP RSO"] },
  { key: "lrDate", label: "LR Date", format: DATE },
  { key: "lrNo", label: "LR No", aliases: ["LR Number"] },
  { key: "courierName", label: "Courier Name", aliases: ["Courier"] },
  { key: "claimValue", label: "Claim Value", aliases: ["Claim Amount"], required: true, format: AMOUNT },
  { key: "creditValue", label: "Credit Value", aliases: ["Credit Amount"], format: AMOUNT },
  { key: "creditDate", label: "Credit Date", format: DATE },
  { key: "deliveryDate", label: "Delivery Date", format: `${DATE}; filled = Delivered, blank = On The Way (or as saved before)` },
  { key: "excelClaimType", label: "Claim Type", aliases: ["Claim Type Name"], format: "Optional, kept in remarks" },
  { key: "excelStatus", label: "Status", format: "Optional, kept in remarks (status is calculated from the amounts)" },
];

export const UPLOADS: Record<UploadKey, UploadSpec> = {
  pdi: {
    key: "pdi",
    title: "PDI bulk upload",
    description: "Adds new vehicles to Vehicle Master as STOCK. Existing chassis numbers (anywhere in this dealer) and repeats in the file are skipped; nothing is overwritten.",
    module: "vehicles",
    scope: "branch",
    allOrNothing: false,
    sheetName: "PDI Upload",
    backHref: "/vehicles",
    backLabel: "Vehicle Master",
    columns: [
      { key: "chassisNo", label: "Chassis Number", aliases: ["Frame No", "Frame Number", "Chassis No", "Frame/Chassis Number", "Frame/Chassis No", "Frame Chassis"], required: true },
      { key: "engineNo", label: "Engine Number", aliases: ["Eng No", "Engine No"] },
      { key: "batterySlNo", label: "Battery Sl No 1", aliases: ["Battery Serial Number", "Battery Serial No", "Battery Sl No", "Battery Number"] },
      { key: "tvsmInvoiceNo", label: "TVSM Invoice Number", aliases: ["TVSM Invoice No", "Invoice Number", "Invoice No"], required: true },
      { key: "billingDate", label: "Billing Date", aliases: ["TVSM Billing Date", "Invoice Date"], required: true, format: DATE },
      { key: "modelDescription", label: "Model / Part Description", aliases: ["Part Desc", "Model Description", "Part Description"], required: true },
      { key: "stockLocation", label: "Stock Location", aliases: ["Current Stock Location", "Location"], required: true },
      { key: "purchaseType", label: "Purchase Type", aliases: ["Purchase Category", "Purchase From"], required: true, format: "TVSM or Dealer" },
      { key: "purchaseDealerName", label: "Purchase Dealer Name", aliases: ["Dealer Purchase Name", "Purchase Dealer"], required: true, format: "Required when Purchase Type is Dealer" },
      { key: "purchaseDealerCode", label: "Purchase Dealer Code", aliases: ["Dealer Code", "Purchase Dealer Cd"], format: "Purchase Type Dealer: the selling dealer's code" },
      { key: "purchaseDealerCity", label: "Purchase Dealer City", aliases: ["Dealer City", "Purchase Dealer Location"], format: "Purchase Type Dealer: the selling dealer's city" },
    ],
  },
  rto: {
    key: "rto",
    title: "RTO bulk update",
    description: "Marks existing STOCK vehicles as SOLD (found by chassis number) and adds them to the Service Tracker of their Service Branch with services 1-6. Vehicles already sold or sold to another dealer are skipped.",
    module: "vehicles",
    scope: "dealer",
    allOrNothing: false,
    sheetName: "RTO Upload",
    backHref: "/vehicles/sold",
    backLabel: "Sold Vehicles",
    columns: [
      { key: "chassisNo", label: "Chassis Number", aliases: ["Chassis No", "Frame/Chassis Number", "Frame/Chassis No", "Frame No", "Frame Chassis"], required: true },
      { key: "customerName", label: "Customer Name", required: true },
      { key: "mobileNo", label: "Mobile Number", aliases: ["Customer Mobile Number", "Mobile", "Mobile No"], required: true, format: "10 digits" },
      { key: "salesBranchName", label: "Sales Branch", aliases: ["Sales Branch Name"], required: true },
      { key: "serviceBranch", label: "Service Branch", aliases: ["Service Branch Name", "Service Branch Code"], format: "Branch name or code; blank = the vehicle's own branch" },
      { key: "registrationDate", label: "Registration Date", aliases: ["Vehicle Registration Date"], required: true, format: DATE },
      { key: "registrationNo", label: "Registration No", aliases: ["Registration Number", "Vehicle No", "Vehicle Number", "Reg No"], format: "e.g. MH12AB1234" },
      { key: "customerType", label: "Customer Type", required: true, format: "Must exist in Customer Types for the vehicle's branch" },
      { key: "insuranceCompany", label: "Insurance Company", aliases: ["Insurer"] },
      { key: "insurancePolicyNo", label: "Insurance Policy No", aliases: ["Policy No", "Policy Number", "Insurance Policy Number"] },
      { key: "insuranceExpiryDate", label: "Insurance Expiry Date", aliases: ["Insurance Valid Till", "Valid Till"], format: DATE },
    ],
  },
  warranty: {
    key: "warranty",
    title: "Warranty claims bulk upload",
    description: "Adds Warranty claims for the selected branch. If any row has an error, nothing is saved: fix the file and upload again. A Ref No that already exists for the branch is an error.",
    module: "warranty",
    superAdminOnly: true,
    scope: "branch",
    allOrNothing: true,
    sheetName: "Warranty Upload",
    backHref: "/claims/warranty",
    backLabel: "Warranty Claim",
    columns: claimColumns,
  },
  fsc: {
    key: "fsc",
    title: "FSC claims bulk upload",
    description: "Adds new FSC claims and updates existing ones (matched by Ref No in the selected branch; their rejection value is kept). Parts Amount and Labour Amount feed the Workshop Performance Report. If any row has an error, nothing is saved.",
    module: "fsc",
    superAdminOnly: true,
    scope: "branch",
    allOrNothing: true,
    sheetName: "FSC Upload",
    backHref: "/claims/fsc",
    backLabel: "FSC Claim",
    columns: [
      ...claimColumns,
      { key: "partsAmount", label: "Parts Amount", aliases: ["Parts Amt", "FSC Parts Amount"], format: `${AMOUNT}; blank = not entered (Pending in the workshop report)` },
      { key: "labourAmount", label: "Labour Amount", aliases: ["Labour Amt", "Labor Amount", "FSC Labour Amount"], format: `${AMOUNT}; blank = not entered` },
    ],
  },
  accident: {
    key: "accident",
    title: "Accident claims bulk upload",
    description: "Adds accident claims for the selected branch. If any row has an error, nothing is saved. A Claim ID that already exists for the branch is an error.",
    module: "accident",
    superAdminOnly: true,
    scope: "branch",
    allOrNothing: true,
    sheetName: "Accident Upload",
    backHref: "/accident-claims",
    backLabel: "Accident Claim",
    columns: [
      { key: "claimNo", label: "Claim ID", aliases: ["Claim No", "Claim Number"], required: true, format: "Unique per branch" },
      { key: "registrationNo", label: "Registration No", aliases: ["Vehicle No", "Vehicle Number", "Registration Number"] },
      { key: "frameNo", label: "Frame No", aliases: ["Frame Number"] },
      { key: "jobCardNo", label: "Job Card No", aliases: ["Job Card Number", "Job Card"] },
      { key: "vehicleInDate", label: "Vehicle In Date", format: `${DATE}; blank = intimation date, else today` },
      { key: "customerName", label: "Customer Name", aliases: ["Customer"] },
      { key: "customerMobile", label: "Customer Mobile", aliases: ["Customer Mobile No", "Mobile"], format: "10 digits" },
      { key: "customerType", label: "Customer Type" },
      { key: "insuranceCompany", label: "Insurance Company", aliases: ["Insurance"] },
      { key: "policyNo", label: "Policy No", aliases: ["Policy Number"] },
      { key: "insuranceClaimNo", label: "Insurance Claim No", aliases: ["Insurance Claim Number"] },
      { key: "intimationDate", label: "Intimation Date", aliases: ["Claim Intimation Date"], format: DATE },
      { key: "surveyorName", label: "Surveyor Name", aliases: ["Surveyor"] },
      { key: "surveyorMobile", label: "Surveyor Mobile", aliases: ["Surveyor Mobile No", "Surveyor Number"], format: "10 digits" },
      { key: "surveyDate", label: "Survey Date", format: DATE },
      { key: "status", label: "Claim Status", aliases: ["Status"], format: "Blank = Claim Intimated" },
      { key: "estimateAmount", label: "Estimate Amount", aliases: ["Estimate"], format: AMOUNT },
      { key: "finalBillAmount", label: "Final Bill Amount", aliases: ["Final Bill"], format: AMOUNT },
      { key: "insuranceShareAmount", label: "Insurance Share", aliases: ["Insurance Share Amount"], format: `${AMOUNT}; blank = whole final bill` },
      { key: "customerShareAmount", label: "Customer Share", aliases: ["Customer Share Amount"], format: `${AMOUNT}; shares must add up to the final bill` },
      { key: "insurancePayAmount", label: "Insurance Pay Amount", aliases: ["Insurance Pay", "Received From Insurance"], format: AMOUNT },
      { key: "customerPayAmount", label: "Customer Pay Amount", aliases: ["Customer Pay", "Received From Customer"], format: AMOUNT },
      { key: "deliveryDate", label: "Delivery Date", format: DATE },
      { key: "remarks", label: "Remarks", aliases: ["Remark"] },
    ],
  },
  service: {
    key: "service",
    title: "Service Tracker import",
    description: "Adds sold vehicles to Service Tracker with services 1-6 due from the sale date. A frame number that already exists in the branch is updated. Rows with problems are rejected and listed below.",
    module: "serviceTracker",
    scope: "branch",
    allOrNothing: false,
    sheetName: "Service Tracker",
    backHref: "/service-tracker?view=vehicles",
    backLabel: "Service Tracker",
    columns: [
      { key: "tvsmBillingDate", label: "TVSM Billing Date", required: true, format: DATE },
      { key: "tvsmInvoiceNo", label: "TVSM Invoice No.", aliases: ["TVSM Invoice Number"], required: true },
      { key: "partDesc", label: "Part Desc", aliases: ["Part Description", "Model"], required: true },
      { key: "saleDate", label: "Sale Date", required: true, format: DATE },
      { key: "customerName", label: "Customer Name", required: true },
      { key: "mobileNumber", label: "Mobile Number", aliases: ["Mobile", "Mobile No"], required: true, format: "10 digits" },
      { key: "frameNo", label: "Frame No", aliases: ["Frame Number", "Chassis No", "Chassis Number"], required: true },
      { key: "engNo", label: "Eng No", aliases: ["Engine No", "Engine Number"], required: true },
    ],
  },
  employees: {
    key: "employees",
    title: "Employees bulk import",
    description:
      "Adds the branch's employees. Each gets the next Employee ID automatically (first 4 letters of the name + running number, e.g. DHAR01), unique in the whole DMS. An employee already in the branch (same mobile, or same name and designation) is skipped.",
    module: "employees",
    scope: "branch",
    allOrNothing: false,
    sheetName: "Employees",
    backHref: "/employees",
    backLabel: "Employees",
    columns: [
      { key: "name", label: "Name", aliases: ["Employee Name"], required: true },
      { key: "mobile", label: "Mobile", aliases: ["Mobile No", "Mobile Number", "Phone"], required: true, format: "10 digits" },
      { key: "department", label: "Department", required: true, format: "Sales, Service or Finance" },
      { key: "designation", label: "Designation", format: "e.g. Service Advisor, Technician, Sales Executive, Accountant (blank = Other)" },
      { key: "salary", label: "Salary", aliases: ["Monthly Salary"], format: `${AMOUNT}; imported only by users who may see salaries` },
      { key: "joiningDate", label: "Date of Joining", aliases: ["Joining Date", "DOJ"], format: DATE },
    ],
  },
};

export function uploadSpec(key: string): UploadSpec | null {
  return Object.prototype.hasOwnProperty.call(UPLOADS, key) ? UPLOADS[key as UploadKey] : null;
}

/** Normalised header: lowercase letters and digits only. */
export function headerKey(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export type UploadRowStatus = "Added" | "Updated" | "Skipped" | "Failed";

export interface UploadRowResult {
  row: number;
  ref: string;
  status: UploadRowStatus;
  message: string;
}

export interface UploadState {
  /** vehicles in the file have active alerts: nothing was saved, a reason is needed first */
  alertGate?: AlertGate;
  ok?: boolean;
  error?: string;
  message?: string;
  fileName?: string;
  results?: UploadRowResult[];
  summary?: { total: number; added: number; updated: number; skipped: number; failed: number };
}
