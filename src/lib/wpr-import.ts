/**
 * Workshop Performance Report imports (spec sections 5, 6 and 13). Pure
 * definitions shared by the import page, the template download and the
 * server importer.
 *
 *  - Job Card Invoice: the headings of the job card invoice export (the older
 *    ten-heading export is still accepted).
 *  - Direct / Counter Invoice: the exact headings of the counter invoice export.
 *  - Job Cards: vehicle inflow (one row per job card).
 *
 * Every import is two steps: Check file (preview, nothing saved) and then
 * Import (saved in transactions, audited as an import batch).
 */

import type { ImportSource } from "./types";

export const WPR_MAX_ROWS = 10_000;
/** Vercel accepts request bodies up to 4.5 MB (an .xlsx of 10,000 rows is about 1 MB). */
export const WPR_MAX_BYTES = 4 * 1024 * 1024;

export interface ImportColumn {
  key: string;
  /** exact source heading */
  label: string;
  required?: boolean;
  aliases?: string[];
  note?: string;
}

export interface ImportSpec {
  key: ImportSource;
  slug: string;
  title: string;
  short: string;
  description: string;
  /** "branch": the user picks the branch; "mapped": each row names its branch (DEALER_ID / BRANCH_ID) */
  scope: "branch" | "mapped";
  /** label of the reference column, for messages */
  reference: string;
  columns: ImportColumn[];
  /** headings of an older export of the same data, still accepted */
  legacyColumns?: ImportColumn[];
  /** file name of the blank template */
  templateName?: string;
}

/** GST columns: the export has one per tax rate in use, so any "...-CGST-9.000" style heading is accepted. */
export const TAX_HEADING = /-(?:CGST|SGST|IGST|UTGST)-/i;

function taxColumns(...labels: string[]): ImportColumn[] {
  return labels.map((label) => ({ key: label, label }));
}

export const IMPORT_SPECS: Record<ImportSource, ImportSpec> = {
  workshopInvoice: {
    key: "workshopInvoice",
    slug: "job-card-invoices",
    title: "Job Card Invoice import",
    short: "Job card invoices",
    description:
      "Workshop Parts Sale and Workshop Labour, grouped by DocDate. Rows of one DocNo are added together and H_Disc is taken once. The file has no labour column, so labour = invoice_amt less parts, lubricants, GST and other charges (plus discount), excluding 18% GST. Total and note rows are skipped.",
    scope: "branch",
    reference: "DocNo",
    templateName: "Job Card Invoice For Workshop Import",
    columns: [
      { key: "slNo", label: "SlNo" },
      { key: "titel", label: "Titel" },
      { key: "dealerCode", label: "DEALER_ID", note: "Checked against the selected branch" },
      { key: "branchCode", label: "BRANCH_ID", note: "Checked against the selected branch" },
      { key: "invNo", label: "DocNo", required: true, note: "Invoice reference" },
      { key: "invDate", label: "DocDate", required: true, note: "Month / FY of the invoice" },
      { key: "jcNo", label: "Jc_No", note: "Kept for tracing" },
      { key: "customerId", label: "CUSTOMER_ID" },
      { key: "custName", label: "CUST_NAME" },
      { key: "unitPrice", label: "UNIT_PRICE" },
      { key: "lineDisc", label: "LineDisc", note: "Kept, not deducted (owner to confirm)" },
      { key: "partTaxable", label: "Part_Taxable", required: true, note: "Workshop Parts Sale" },
      { key: "partNonTaxable", label: "Part_Non_Taxable", required: true, note: "Workshop Parts Sale" },
      { key: "lubTaxable", label: "Lub_Taxable", required: true, note: "Lubricants: not in Parts Sale, used to work out labour" },
      { key: "lubNonTaxable", label: "Lub_Non_Taxable", required: true, note: "Lubricants: not in Parts Sale, used to work out labour" },
      ...taxColumns("Ol-CGST-9.000", "Ol-IGST-18.000", "Ol-SGST-9.000", "Prt-CGST-9.000", "Prt-IGST-18.000", "Prt-IGST-5.000", "Prt-SGST-9.000"),
      { key: "headerDisc", label: "H_Disc", required: true, note: "Rupee discount, once per DocNo" },
      { key: "otherCharges", label: "other_charges" },
      { key: "retOthCharg", label: "ret_oth_charg" },
      { key: "invAmt", label: "invoice_amt", required: true, note: "Used to work out labour" },
    ],
    legacyColumns: [
      { key: "no", label: "No" },
      { key: "jcNo", label: "JC No", note: "Kept for tracing" },
      { key: "invNo", label: "Inv No", required: true, note: "Invoice reference (duplicate check with dealer + branch)" },
      { key: "invDate", label: "Inv Date", required: true, note: "Month / FY of the invoice" },
      { key: "dealerRefNo", label: "Dealer Ref No", note: "Kept for reconciliation" },
      { key: "labourAmt", label: "Labour Amt", required: true, note: "Workshop Labour (100%)" },
      { key: "partsAmt", label: "Parts Amt", required: true, note: "Workshop Parts Sale" },
      { key: "headerDisc", label: "Header Disc", required: true, note: "Rupee discount, once per invoice" },
      { key: "rndOff", label: "Rnd Off", note: "Kept separately, not a discount" },
      { key: "invAmt", label: "Inv Amt", note: "Kept for reconciliation only" },
    ],
  },
  counterInvoice: {
    key: "counterInvoice",
    slug: "counter-invoices",
    templateName: "Counter Invoice For Workshop Import",
    title: "Direct / Counter Invoice import",
    short: "Counter invoices",
    description:
      "Counter Parts Sale, grouped by DocDate. Each row is placed in the branch set up with its DEALER_ID and BRANCH_ID; rows with an unknown pair are rejected. GST and LineDisc are kept but not used; H_Disc is taken once per DocNo.",
    scope: "mapped",
    reference: "DocNo",
    columns: [
      { key: "slNo", label: "SlNo" },
      { key: "titel", label: "Titel" },
      { key: "dealerCode", label: "DEALER_ID", required: true, note: "Mapped to a DMS dealer" },
      { key: "branchCode", label: "BRANCH_ID", required: true, note: "Mapped to a DMS branch" },
      { key: "docNo", label: "DocNo", required: true, note: "Invoice reference" },
      { key: "docDate", label: "DocDate", required: true, note: "Month / FY of the invoice" },
      { key: "jcNo", label: "Jc_No", note: "May be 0 for a counter sale" },
      { key: "customerId", label: "CUSTOMER_ID" },
      { key: "custName", label: "CUST_NAME" },
      { key: "unitPrice", label: "unit_price" },
      { key: "lineDisc", label: "LineDisc", note: "Kept, not deducted (owner to confirm)" },
      { key: "partTaxable", label: "Part_Taxable", required: true },
      { key: "partNonTaxable", label: "Part_Non_Taxable", required: true },
      { key: "lubTaxable", label: "Lub_Taxable" },
      { key: "lubNonTaxable", label: "Lub_Non_Taxable" },
      ...taxColumns("Prt-CGST-9.000", "Prt-SGST-9.000"),
      { key: "hDisc", label: "H_Disc", required: true, note: "Rupee discount, once per DocNo" },
      { key: "otherCharges", label: "other_charges" },
      { key: "retOthCharg", label: "ret_oth_charg" },
      { key: "invoiceValue", label: "invoice_value", required: true, note: "Kept for reconciliation only" },
    ],
  },
  jobCards: {
    key: "jobCards",
    slug: "job-cards",
    title: "Job Card import",
    short: "Job cards",
    description:
      "Vehicle inflow. One row per job card; a job card number already in the branch is updated, never counted twice. The job type decides the inflow category.",
    scope: "branch",
    reference: "Job Card No",
    columns: [
      { key: "jobCardNo", label: "Job Card No", required: true, aliases: ["JC No", "Job Card Number", "JobCard No"] },
      { key: "jobCardDate", label: "Job Card Date", required: true, aliases: ["JC Date", "Job Card Dt", "Date"] },
      { key: "jobType", label: "Job Type", required: true, aliases: ["Service Type", "Type of Service", "Job Card Type"] },
      { key: "status", label: "Status", aliases: ["Job Card Status", "JC Status"], note: "Blank = Open" },
      { key: "registrationNo", label: "Registration No", aliases: ["Reg No", "Vehicle No", "Registration Number"] },
      { key: "frameNo", label: "Frame No", aliases: ["Chassis No", "Frame Number", "VIN"] },
      { key: "customerName", label: "Customer Name", aliases: ["Customer", "Cust Name"] },
      { key: "customerMobile", label: "Customer Mobile", aliases: ["Mobile", "Mobile No", "Phone"] },
      { key: "serviceAdvisor", label: "Service Advisor", aliases: ["SA", "Advisor"] },
      { key: "remarks", label: "Remarks", aliases: ["Remark"] },
    ],
  },
};

export function importSpecBySlug(slug: string): ImportSpec | null {
  return Object.values(IMPORT_SPECS).find((s) => s.slug === slug) ?? null;
}

export type IssueLevel = "error" | "warning";

export interface ImportIssue {
  /** source row number (0 = whole file) */
  row: number;
  ref: string;
  level: IssueLevel;
  message: string;
}

export interface ImportPreviewLine {
  ref: string;
  date: string;
  branch: string;
  action: "Insert" | "Update" | "Unchanged";
  lines: number;
  /** headline amounts for the preview table */
  a: number;
  b: number;
  c: number;
  flags: string;
}

export interface ImportState {
  ok?: boolean;
  error?: string;
  message?: string;
  /** "preview": checked, nothing saved; "done": saved */
  stage?: "preview" | "done";
  fileName?: string;
  fileHash?: string;
  /** missing / unknown headings */
  missing?: string[];
  unknown?: string[];
  headerRow?: number;
  counts?: {
    sourceRows: number;
    sectionRows: number;
    records: number;
    insert: number;
    update: number;
    unchanged: number;
    rejectedRows: number;
    warnings: number;
  };
  months?: string[];
  /** a complete import of the same file already exists */
  previousImport?: { at: string; by: string };
  issues?: ImportIssue[];
  lines?: ImportPreviewLine[];
  /** column labels for the preview amounts a / b / c */
  amountLabels?: [string, string, string];
  batchId?: string;
}
