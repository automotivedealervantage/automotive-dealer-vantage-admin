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

import type { AlertGate } from "./action-state";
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
  /** TVS DMS report the file is taken from */
  reportCode?: string;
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
    title: "Job Card Invoice import (TVS report S301)",
    short: "Job card invoices (S301)",
    description:
      "TVS DMS report S301. Workshop Parts Sale = 100% of Parts Amt, Profit Parts = 28% of Parts Amt, Workshop Labour = 100% of Labour Amt, Header Discount subtracted in full from net profit. Rnd Off and Invoice Amt are kept for reference only. Grouped by Inv Date; an invoice already imported for the branch is updated, never counted twice. The DMS \"Job Card Invoice For Workshop Import\" file (DocNo / DocDate headings) is also accepted.",
    scope: "branch",
    reference: "Inv No",
    templateName: "Job Card Invoice S301",
    reportCode: "S301",
    columns: [
      { key: "no", label: "No.", note: "Source serial number" },
      { key: "jcNo", label: "JC No.", aliases: ["JC No"], note: "Job card reference" },
      { key: "invNo", label: "Inv No.", required: true, aliases: ["Inv No", "Invoice No"], note: "Invoice reference; duplicate check with dealer + branch" },
      { key: "invDate", label: "Inv Date", required: true, aliases: ["Invoice Date"], note: "Month and financial year" },
      { key: "dealerRefNo", label: "Dealer Ref. No.", aliases: ["Dealer Ref No"], note: "Kept for reference" },
      { key: "labourAmt", label: "Labour Amt", required: true, note: "Workshop Labour (100%, in net profit)" },
      { key: "partsAmt", label: "Parts Amt", required: true, note: "Workshop Parts Sale (100%); Profit Parts = 28%" },
      { key: "headerDisc", label: "Header Discount", required: true, aliases: ["Header Disc"], note: "Rupee discount, subtracted in full from net profit" },
      { key: "rndOff", label: "Rnd Off", note: "Kept for reference, not in net profit" },
      { key: "invAmt", label: "Invoice Amt", aliases: ["Inv Amt", "Invoice Amount"], note: "Kept for reference, not added again" },
    ],
    legacyColumns: [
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
  },
  counterInvoice: {
    key: "counterInvoice",
    slug: "counter-invoices",
    templateName: "Counter Invoice P101",
    reportCode: "P101",
    title: "Direct / Counter Invoice import (TVS report P101)",
    short: "Counter invoices (P101)",
    description:
      "TVS DMS report P101. Counter Parts Sale = Taxable Amt; Profit Parts = 28% of Taxable Amt, less Header Disc and the signed Round Off (a Round Off of -0.01 adds 0.01). Line Discount, Part Value, Other Charges, Invoice Value and Customer Name are kept for reference. Grouped by Doc Date; an invoice already imported for the branch is updated, never counted twice. The DMS \"Counter Invoice For Workshop Import\" file (DEALER_ID / BRANCH_ID headings) is also accepted.",
    scope: "branch",
    reference: "Doc No",
    columns: [
      { key: "slNo", label: "SlNo", aliases: ["Sl No", "S No"] },
      { key: "docDate", label: "Doc Date", required: true, note: "Month and financial year" },
      { key: "docNo", label: "Doc No", required: true, note: "Invoice reference; duplicate check with dealer + branch" },
      { key: "partValue", label: "Part Value", note: "Kept for reference" },
      { key: "lineDisc", label: "Line Discount", note: "Kept; already taken out of Taxable Amt" },
      { key: "taxableAmt", label: "Taxable Amt", required: true, aliases: ["Taxable Amount"], note: "Counter Parts Sale; Profit Parts = 28% of it" },
      { key: "hDisc", label: "Header Disc", required: true, aliases: ["Header Discount"], note: "Rupee amount, subtracted from Profit Parts" },
      { key: "otherCharges", label: "Other Charges", note: "Kept, not in net profit" },
      { key: "roundOff", label: "Round Off", required: true, aliases: ["Rnd Off"], note: "Subtracted from Profit Parts with its sign" },
      { key: "invoiceValue", label: "Invoice Value", aliases: ["Invoice Amt"], note: "Kept, not added to net profit" },
      { key: "custName", label: "Customer Name", note: "Kept for reference" },
    ],
    legacyColumns: [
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
      { key: "closedDate", label: "Closed Date", aliases: ["Close Date", "JC Close Date", "Job Card Closed Date", "Closing Date"], note: "Closed job cards: the PSF month" },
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
  /** vehicles in the file have active alerts: nothing was saved, a reason is needed first */
  alertGate?: AlertGate;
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
