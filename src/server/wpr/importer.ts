import "server-only";
import { createHash } from "node:crypto";
import { todayIST } from "@/lib/dates";
import { digits, round2 } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import type { Branch, CounterInvoice, ImportBatch, ImportSource, InvoiceRevision, JobCard, RawRow, WorkshopInvoice } from "@/lib/types";
import { fyOf, JOB_CARD_STATUSES, monthOf, normalizeJobType, PARTS_MARGIN } from "@/lib/wpr";
import { IMPORT_SPECS, TAX_HEADING, type ImportIssue, type ImportPreviewLine, type ImportState } from "@/lib/wpr-import";
import { audit } from "@/server/audit";
import { syncPsf } from "@/server/modules/psf";
import { syncServiceTracker } from "@/server/modules/serviceSync";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";
import { date as parseDate, RowError, text, type Cell } from "@/server/uploads/excel";
import { HeadingError, readSourceTable, type SourceRow, type SourceTable } from "./sheet";

/**
 * Workshop Performance Report import engine (spec sections 5, 6, 13).
 *
 *  parse   -> rows are validated (row numbers in every message), section rows
 *             skipped, detail rows of one invoice aggregated, header discounts
 *             applied once per invoice.
 *  plan    -> every record gets a deterministic id (source + branch +
 *             reference), so existing ones are found and classified as
 *             Insert / Update / Unchanged. Nothing is saved.
 *  commit  -> an ImportBatch audit record is written first (Processing), the
 *             records are written in transactions of up to 150, then the batch
 *             is marked Complete (or Failed with the error). Writes are
 *             idempotent: re-running the same file never double counts.
 */

type Kind = "workshopInvoices" | "counterInvoices" | "jobCards";

interface Planned {
  collection: Kind;
  id: string;
  dealerId: string;
  branchId: string;
  ref: string;
  date: string;
  month: string;
  rows: number[];
  lines: number;
  flags: string[];
  /** comparable values: a record whose values are equal is Unchanged */
  compare: Record<string, string | number>;
  data: Record<string, unknown>;
  preview: [number, number, number];
}

export interface Parsed {
  source: ImportSource;
  table: SourceTable;
  records: Planned[];
  issues: ImportIssue[];
  sectionRows: number;
  rejectedRows: number;
}

const SECTION_LABEL = /^(invoiced|cash|credit|total|grand total|sub ?total|cancelled|pending|bill|summary|from|note|branch|company)\b/i;

// ---------------------------------------------------------------------------
// Cell helpers
// ---------------------------------------------------------------------------

/** Signed amount; blank = null (caller decides); text is an error, never zero. */
function signedAmount(value: Cell, label: string): number | null {
  if (value === null || String(value).trim() === "") return null;
  if (value instanceof Date) throw new RowError(`${label} is a date, not an amount.`);
  const s = typeof value === "number" ? value : Number(String(value).replace(/[₹,\s]/g, "").replace(/^\((.*)\)$/, "-$1"));
  if (!Number.isFinite(s)) throw new RowError(`${label} "${text(value, 20)}" is not a number.`);
  if (Math.abs(s) > 1e10) throw new RowError(`${label} is too large.`);
  return s;
}

function swapDayMonth(d: string): string | null {
  const [y, m, day] = d.split("-");
  return Number(day) <= 12 ? `${y}-${day}-${m}` : null;
}

/**
 * Invoice date of an export. The DMS writes US-style text ("12/6/2026 3:47:34 PM"
 * is 6 December), which Excel on an Indian computer turns into 12 June when the
 * file is re-saved. The report dates in the file's footer settle which is meant;
 * a date outside them is an error, never guessed.
 */
const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function exportDate(v: Cell, label: string, period: SourceTable["period"]): string {
  // "01-Nov-26" / "01-Nov-2026" (TVS P101): the month is a name, so there is no day / month doubt
  const named = typeof v === "string" ? /^\s*(\d{1,2})[-\s/]([A-Za-z]{3})[a-z]*[-\s/](\d{2}|\d{4})\s*$/.exec(v) : null;
  if (named) {
    const m = MONTH_NAMES.indexOf(named[2].toLowerCase()) + 1;
    if (!m) throw new RowError(`${label} "${text(v, 30)}" is not a valid date.`);
    const y = named[3].length === 2 ? 2000 + Number(named[3]) : Number(named[3]);
    const d = parseDate(`${y}-${String(m).padStart(2, "0")}-${named[1].padStart(2, "0")}`, label);
    if (period && (d < period.from || d > period.to)) throw new RowError(`${label} "${text(v, 30)}" is outside the report dates in the file (${period.from} to ${period.to}).`);
    return d;
  }
  const us = typeof v === "string" ? /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s+\d{1,2}:\d{2}:\d{2}\s*[AP]M\s*$/i.exec(v) : null;
  const options: string[] = [];
  if (us) {
    if (Number(us[1]) <= 12) options.push(parseDate(`${us[3]}-${us[1]}-${us[2]}`, label));
    if (Number(us[2]) <= 12) options.push(parseDate(`${us[3]}-${us[2]}-${us[1]}`, label));
    if (!options.length) throw new RowError(`${label} "${text(v, 30)}" is not a valid date.`);
  } else {
    const d = parseDate(v, label, { required: true });
    const swapped = swapDayMonth(d);
    options.push(d, ...(swapped ? [swapped] : []));
  }
  if (!period) return options[0];
  const found = options.find((d) => d >= period.from && d <= period.to);
  if (!found) throw new RowError(`${label} "${text(v, 30)}" is outside the report dates in the file (${period.from} to ${period.to}).`);
  return found;
}

/** Every GST column of the row (the export has one column per tax rate), checked to be numbers. */
function taxTotal(row: SourceRow): number {
  let sum = 0;
  for (const [heading, v] of Object.entries(row.raw)) if (TAX_HEADING.test(heading)) sum += signedAmount(v, heading) ?? 0;
  return sum;
}

function value(row: SourceRow, key: string): Cell {
  return row.values.get(key) ?? null;
}

/** Excel shows numeric references like 12345 as numbers; keep them as plain text. */
function ref(row: SourceRow, key: string, max = 40): string {
  return text(value(row, key), max).toUpperCase();
}

function isSectionRow(row: SourceRow, refKey: string, dateKey: string): boolean {
  if (ref(row, refKey) || text(value(row, dateKey))) return false;
  return row.filled.length <= 2 || SECTION_LABEL.test(row.filled[0] ?? "");
}

function issue(list: ImportIssue[], row: number, refText: string, level: ImportIssue["level"], message: string) {
  if (list.length < 2000) list.push({ row, ref: refText, level, message });
}

/** Header values (discount, round off...) repeat on every detail row or appear once: take the first non-zero. */
function headerValue(current: number | null, next: number | null): { value: number | null; conflict: boolean } {
  if (next === null || next === 0) return { value: current, conflict: false };
  if (current === null || current === 0) return { value: next, conflict: false };
  return { value: current, conflict: Math.abs(current - next) > 0.004 };
}

// ---------------------------------------------------------------------------
// Job Card Invoice (workshop)
// ---------------------------------------------------------------------------

interface WorkshopAgg {
  invNo: string;
  invDate: string;
  jcNo: string;
  dealerRefNo: string;
  partsAmt: number;
  labourAmt: number;
  headerDisc: number | null;
  rndOff: number | null;
  invAmt: number | null;
  rows: number[];
  raw: RawRow[];
  flags: Set<string>;
  bad: boolean;
}

const LABOUR_GST = 1.18;

/**
 * The job card invoice export has no labour column. Labour is what is left of
 * invoice_amt after parts, lubricants, GST and other charges (and adding back
 * H_Disc), without its 18% GST. invoice_amt is rounded to the rupee, so a
 * difference under one rupee is rounding, not labour. Fills the parts / labour
 * values that parseWorkshop reads.
 */
function fillWorkshopAmounts(table: SourceTable, issues: ImportIssue[]) {
  const invoices = new Map<string, { rows: SourceRow[]; billed: number; disc: number | null; inv: number | null; ok: boolean }>();
  let lubricants = 0;
  for (const r of table.rows) {
    if (isSectionRow(r, "invNo", "invDate")) continue;
    const no = ref(r, "invNo");
    const g = invoices.get(no) ?? { rows: [], billed: 0, disc: null, inv: null, ok: true };
    invoices.set(no, g);
    g.rows.push(r);
    try {
      const n = (key: string, label: string) => signedAmount(value(r, key), label);
      const taxable = n("partTaxable", "Part_Taxable");
      const nonTaxable = n("partNonTaxable", "Part_Non_Taxable");
      const lub = (n("lubTaxable", "Lub_Taxable") ?? 0) + (n("lubNonTaxable", "Lub_Non_Taxable") ?? 0);
      n("lineDisc", "LineDisc");
      n("unitPrice", "UNIT_PRICE");
      const parts = (taxable ?? 0) + (nonTaxable ?? 0);
      r.values.set("partsAmt", taxable === null && nonTaxable === null ? null : parts);
      lubricants += lub;
      g.billed += parts + lub + taxTotal(r) + (n("otherCharges", "other_charges") ?? 0) - (n("retOthCharg", "ret_oth_charg") ?? 0);
      g.disc = headerValue(g.disc, n("headerDisc", "H_Disc")).value;
      g.inv = headerValue(g.inv, n("invAmt", "invoice_amt")).value;
    } catch (e) {
      if (!(e instanceof RowError)) throw e;
      // an amount of this row is not a number: the whole invoice is rejected with that message
      r.values.set("rowError", e.message);
      g.ok = false;
    }
  }
  for (const [no, g] of invoices) {
    if (!g.ok) {
      for (const r of g.rows) if (!r.values.get("rowError")) r.values.set("rowError", "Another row of this invoice is rejected, so the invoice is not imported.");
      continue;
    }
    const left = round2((g.inv ?? 0) - (g.billed - (g.disc ?? 0)));
    const labour = left >= 1 ? round2(left / LABOUR_GST) : 0;
    if (left <= -1) issue(issues, g.rows[0].row, no, "warning", "invoice_amt is less than parts + lubricants + GST; labour is taken as 0 (review).");
    g.rows.forEach((r, i) => r.values.set("labourAmt", i === 0 ? labour : 0));
  }
  issue(issues, 0, "Labour", "warning", "This file has no labour column. Labour is calculated from invoice_amt (less parts, lubricants and GST, at 18% GST), so it can differ from the actual by up to about 50 paise per invoice.");
  if (lubricants) issue(issues, 0, "Lubricants", "warning", `Lubricants of ₹ ${round2(lubricants).toLocaleString("en-IN")} are not counted in Workshop Parts Sale.`);
}

/** The selected branch must be the one named in the file, wherever TVS IDs are set on branches. */
function wrongBranch(r: SourceRow, branch: Branch, branches: Branch[]): string | null {
  const dealerCode = ref(r, "dealerCode");
  const branchCode = ref(r, "branchCode");
  if (!dealerCode || !branchCode) return null;
  const pair = mapKey(dealerCode, branchCode);
  const pairOf = (b: Branch) => (b.sourceDealerId && b.sourceBranchId ? mapKey(b.sourceDealerId, b.sourceBranchId) : "");
  const owner = branches.find((b) => pairOf(b) === pair);
  if (owner ? owner.id === branch.id : !pairOf(branch)) return null;
  return `DEALER_ID ${dealerCode} / BRANCH_ID ${branchCode} is not the selected branch (${branch.name}).`;
}

function parseWorkshop(table: SourceTable, branch: Branch, branches: Branch[], today: string, dmsFormat: boolean): Parsed {
  const legacy = !dmsFormat; // "legacy" below = the ten-heading S301 file
  const issues: ImportIssue[] = [];
  if (!legacy) fillWorkshopAmounts(table, issues);
  const L = legacy
    ? { no: "Inv No.", date: "Inv Date", parts: "Parts Amt", labour: "Labour Amt", disc: "Header Discount", inv: "Invoice Amt" }
    : { no: "DocNo", date: "DocDate", parts: "Part_Taxable / Part_Non_Taxable", labour: "Labour", disc: "H_Disc", inv: "invoice_amt" };
  const byInv = new Map<string, WorkshopAgg>();
  let sectionRows = 0;
  let rejectedRows = 0;

  for (const r of table.rows) {
    if (isSectionRow(r, "invNo", "invDate")) {
      sectionRows++;
      continue;
    }
    const invNo = ref(r, "invNo");
    try {
      if (!invNo) throw new RowError(`${L.no} is blank.`);
      const rowError = value(r, "rowError");
      if (rowError) throw new RowError(text(rowError));
      const misplaced = wrongBranch(r, branch, branches);
      if (misplaced) throw new RowError(misplaced);
      const invDate = exportDate(value(r, "invDate"), L.date, table.period);
      if (invDate > today) throw new RowError(`${L.date} cannot be in the future.`);
      const parts = signedAmount(value(r, "partsAmt"), L.parts);
      const labour = signedAmount(value(r, "labourAmt"), L.labour);
      const disc = signedAmount(value(r, "headerDisc"), L.disc);
      const rnd = signedAmount(value(r, "rndOff"), "Rnd Off");
      const inv = signedAmount(value(r, "invAmt"), L.inv);
      if (parts === null && (labour === null || !legacy)) throw new RowError(legacy ? "Parts Amt and Labour Amt are both blank." : `${L.parts} are blank.`);

      let agg = byInv.get(invNo);
      if (!agg) {
        agg = { invNo, invDate, jcNo: "", dealerRefNo: "", partsAmt: 0, labourAmt: 0, headerDisc: null, rndOff: null, invAmt: null, rows: [], raw: [], flags: new Set(), bad: false };
        byInv.set(invNo, agg);
      } else if (agg.invDate !== invDate) {
        agg.bad = true;
        throw new RowError(`${L.date} differs from row ${agg.rows[0]} of the same invoice; the invoice is not imported.`);
      }
      agg.rows.push(r.row);
      agg.raw.push(r.raw);
      agg.jcNo ||= ref(r, "jcNo");
      agg.dealerRefNo ||= ref(r, "dealerRefNo");
      agg.partsAmt += parts ?? 0;
      agg.labourAmt += labour ?? 0;
      if (parts === null) agg.flags.add(`${L.parts} blank (read as 0)`);
      if (labour === null) agg.flags.add("Labour Amt blank (read as 0)");
      if ((parts ?? 0) < 0 || (labour ?? 0) < 0) agg.flags.add("Negative parts / labour amount");
      if ((disc ?? 0) < 0) agg.flags.add(`Negative ${L.disc}`);
      const d = headerValue(agg.headerDisc, disc);
      agg.headerDisc = d.value;
      if (d.conflict) agg.flags.add(`${L.disc} differs between detail rows (first kept)`);
      agg.rndOff = headerValue(agg.rndOff, rnd).value;
      agg.invAmt = headerValue(agg.invAmt, inv).value;
    } catch (e) {
      if (!(e instanceof RowError)) throw e;
      rejectedRows++;
      issue(issues, r.row, invNo, "error", e.message);
    }
  }

  const records: Planned[] = [];
  for (const a of byInv.values()) {
    if (a.bad) {
      rejectedRows += a.rows.length;
      continue;
    }
    const partsAmt = round2(a.partsAmt);
    const labourAmt = round2(a.labourAmt);
    const headerDisc = round2(a.headerDisc ?? 0);
    // kept on the record; the report uses Profit Parts = 28% of Parts Amt and subtracts the discount in full
    const partsBase = round2(partsAmt - headerDisc);
    const flags = [...a.flags];
    for (const f of flags) issue(issues, a.rows[0], a.invNo, "warning", f);
    const data: Omit<WorkshopInvoice, "id" | "createdAt" | "updatedAt" | "batchId" | "revisions"> = {
      dealerId: branch.dealerId,
      branchId: branch.id,
      invNo: a.invNo,
      invDate: a.invDate,
      fy: fyOf(a.invDate),
      month: monthOf(a.invDate),
      jcNo: a.jcNo,
      dealerRefNo: a.dealerRefNo,
      partsAmt,
      labourAmt,
      headerDisc,
      rndOff: round2(a.rndOff ?? 0),
      invAmt: round2(a.invAmt ?? 0),
      partsBase,
      lineCount: a.rows.length,
      flags,
      raw: a.raw,
    };
    records.push({
      collection: "workshopInvoices",
      id: branchRecordId(branch.id, "wsinv", a.invNo),
      dealerId: branch.dealerId,
      branchId: branch.id,
      ref: a.invNo,
      date: a.invDate,
      month: data.month,
      rows: a.rows,
      lines: a.rows.length,
      flags,
      compare: { invDate: a.invDate, partsAmt, labourAmt, headerDisc, rndOff: data.rndOff, invAmt: data.invAmt, jcNo: a.jcNo, dealerRefNo: a.dealerRefNo, lines: a.rows.length },
      data,
      preview: [partsAmt, headerDisc, labourAmt],
    });
  }
  return { source: "workshopInvoice", table, records, issues, sectionRows, rejectedRows };
}

// ---------------------------------------------------------------------------
// Direct / Counter Invoice
// ---------------------------------------------------------------------------

interface CounterAgg {
  branch: Branch;
  docNo: string;
  docDate: string;
  jcNo: string;
  customerId: string;
  custName: string;
  sourceDealerId: string;
  sourceBranchId: string;
  sums: { partTaxable: number; partNonTaxable: number; lubTaxable: number; lubNonTaxable: number; lineDisc: number };
  head: { hDisc: number | null; otherCharges: number | null; retOthCharg: number | null; invoiceValue: number | null };
  rows: number[];
  raw: RawRow[];
  flags: Set<string>;
  bad: boolean;
}

function mapKey(dealerCode: string, branchCode: string) {
  return `${dealerCode.toUpperCase()}|${branchCode.toUpperCase()}`;
}

function parseCounter(table: SourceTable, user: SessionUser, branches: Branch[], today: string, selected: Branch | null): Parsed {
  const issues: ImportIssue[] = [];
  const map = new Map<string, Branch>();
  for (const b of branches) if (b.sourceDealerId && b.sourceBranchId) map.set(mapKey(b.sourceDealerId, b.sourceBranchId), b);
  const byDoc = new Map<string, CounterAgg>();
  const unmapped = new Map<string, number>();
  let sectionRows = 0;
  let rejectedRows = 0;

  for (const r of table.rows) {
    if (isSectionRow(r, "docNo", "docDate")) {
      sectionRows++;
      continue;
    }
    const docNo = ref(r, "docNo");
    try {
      if (!docNo) throw new RowError("DocNo is blank.");
      const dealerCode = ref(r, "dealerCode");
      const branchCode = ref(r, "branchCode");
      if (!dealerCode || !branchCode) throw new RowError("DEALER_ID and BRANCH_ID are required to place the invoice in a branch.");
      const pairOf = (b: Branch) => (b.sourceDealerId && b.sourceBranchId ? mapKey(b.sourceDealerId, b.sourceBranchId) : "");
      const mapped = map.get(mapKey(dealerCode, branchCode));
      // a file for the selected branch: its pair must be that branch's, or not set on any branch (and none on the selected one)
      const branch = selected ? (mapped ? mapped : !pairOf(selected) ? selected : undefined) : mapped;
      if (selected && branch && branch.id !== selected.id) throw new RowError(`DEALER_ID ${dealerCode} / BRANCH_ID ${branchCode} is not the selected branch (${selected.name}).`);
      if (!branch) {
        unmapped.set(`${dealerCode} / ${branchCode}`, (unmapped.get(`${dealerCode} / ${branchCode}`) ?? 0) + 1);
        throw new RowError(`DEALER_ID ${dealerCode} / BRANCH_ID ${branchCode} is not mapped to a DMS branch.`);
      }
      if (!branch.active) throw new RowError(`Branch ${branch.name} is inactive.`);
      if (!userCanSee(user, { dealerId: branch.dealerId, branchId: branch.id })) {
        throw new RowError(`DEALER_ID ${dealerCode} / BRANCH_ID ${branchCode} belongs to a branch outside your access.`);
      }
      const docDate = exportDate(value(r, "docDate"), "DocDate", table.period);
      if (docDate > today) throw new RowError("DocDate cannot be in the future.");
      const nums = {
        partTaxable: signedAmount(value(r, "partTaxable"), "Part_Taxable"),
        partNonTaxable: signedAmount(value(r, "partNonTaxable"), "Part_Non_Taxable"),
        lubTaxable: signedAmount(value(r, "lubTaxable"), "Lub_Taxable"),
        lubNonTaxable: signedAmount(value(r, "lubNonTaxable"), "Lub_Non_Taxable"),
        lineDisc: signedAmount(value(r, "lineDisc"), "LineDisc"),
        hDisc: signedAmount(value(r, "hDisc"), "H_Disc"),
        otherCharges: signedAmount(value(r, "otherCharges"), "other_charges"),
        retOthCharg: signedAmount(value(r, "retOthCharg"), "ret_oth_charg"),
        invoiceValue: signedAmount(value(r, "invoiceValue"), "invoice_value"),
      };
      // the tax columns are only checked to be numbers (kept in the raw row)
      taxTotal(r);
      signedAmount(value(r, "unitPrice"), "unit_price");

      const key = `${branch.id}|${docNo}`;
      let agg = byDoc.get(key);
      if (!agg) {
        agg = {
          branch,
          docNo,
          docDate,
          jcNo: "",
          customerId: "",
          custName: "",
          sourceDealerId: dealerCode,
          sourceBranchId: branchCode,
          sums: { partTaxable: 0, partNonTaxable: 0, lubTaxable: 0, lubNonTaxable: 0, lineDisc: 0 },
          head: { hDisc: null, otherCharges: null, retOthCharg: null, invoiceValue: null },
          rows: [],
          raw: [],
          flags: new Set(),
          bad: false,
        };
        byDoc.set(key, agg);
      } else if (agg.docDate !== docDate) {
        agg.bad = true;
        throw new RowError(`DocDate differs from row ${agg.rows[0]} of the same DocNo; the invoice is not imported.`);
      }
      agg.rows.push(r.row);
      agg.raw.push(r.raw);
      const jc = ref(r, "jcNo");
      if (jc && jc !== "0") agg.jcNo ||= jc;
      agg.customerId ||= ref(r, "customerId");
      agg.custName ||= text(value(r, "custName"), 120);
      for (const k of Object.keys(agg.sums) as (keyof CounterAgg["sums"])[]) agg.sums[k] += nums[k] ?? 0;
      if (nums.partTaxable === null && nums.partNonTaxable === null) agg.flags.add("Part_Taxable and Part_Non_Taxable blank (read as 0)");
      if ((nums.partTaxable ?? 0) < 0 || (nums.partNonTaxable ?? 0) < 0) agg.flags.add("Negative parts amount");
      if ((nums.hDisc ?? 0) < 0) agg.flags.add("Negative H_Disc");
      for (const k of Object.keys(agg.head) as (keyof CounterAgg["head"])[]) {
        const h = headerValue(agg.head[k], nums[k]);
        agg.head[k] = h.value;
        if (h.conflict && k === "hDisc") agg.flags.add("H_Disc differs between rows of the DocNo (first kept)");
      }
    } catch (e) {
      if (!(e instanceof RowError)) throw e;
      rejectedRows++;
      issue(issues, r.row, docNo, "error", e.message);
    }
  }
  for (const [pair, n] of unmapped) {
    issue(issues, 0, pair, "error", `${n} row(s) have DEALER_ID / BRANCH_ID ${pair}, which is not set up on any branch. Super Admin can set it on the branch (Admin > Branches).`);
  }

  const records: Planned[] = [];
  for (const a of byDoc.values()) {
    if (a.bad) {
      rejectedRows += a.rows.length;
      continue;
    }
    const s = Object.fromEntries(Object.entries(a.sums).map(([k, v]) => [k, round2(v)])) as CounterAgg["sums"];
    const hDisc = round2(a.head.hDisc ?? 0);
    const partsSale = round2(s.partTaxable + s.partNonTaxable);
    const partsBase = round2(partsSale - hDisc);
    const profit = round2(round2(partsSale * PARTS_MARGIN) - hDisc);
    const flags = [...a.flags];
    for (const f of flags) issue(issues, a.rows[0], a.docNo, "warning", f);
    const data: Omit<CounterInvoice, "id" | "createdAt" | "updatedAt" | "batchId" | "revisions"> = {
      dealerId: a.branch.dealerId,
      branchId: a.branch.id,
      docNo: a.docNo,
      docDate: a.docDate,
      fy: fyOf(a.docDate),
      month: monthOf(a.docDate),
      jcNo: a.jcNo,
      customerId: a.customerId,
      custName: a.custName,
      sourceDealerId: a.sourceDealerId,
      sourceBranchId: a.sourceBranchId,
      ...s,
      hDisc,
      otherCharges: round2(a.head.otherCharges ?? 0),
      retOthCharg: round2(a.head.retOthCharg ?? 0),
      invoiceValue: round2(a.head.invoiceValue ?? 0),
      partsSale,
      partsBase,
      lineCount: a.rows.length,
      flags,
      raw: a.raw,
    };
    records.push({
      collection: "counterInvoices",
      id: branchRecordId(a.branch.id, "ctinv", a.docNo),
      dealerId: a.branch.dealerId,
      branchId: a.branch.id,
      ref: a.docNo,
      date: a.docDate,
      month: data.month,
      rows: a.rows,
      lines: a.rows.length,
      flags,
      compare: { docDate: a.docDate, partsSale, hDisc, ...s, invoiceValue: data.invoiceValue, lines: a.rows.length, jcNo: a.jcNo },
      data,
      preview: [partsSale, hDisc, profit],
    });
  }
  return { source: "counterInvoice", table, records, issues, sectionRows, rejectedRows };
}

// ---------------------------------------------------------------------------
// Direct / Counter Invoice, TVS report P101 (one branch per file)
// ---------------------------------------------------------------------------

function parseCounterP101(table: SourceTable, branch: Branch, today: string): Parsed {
  const issues: ImportIssue[] = [];
  type Agg = { docNo: string; docDate: string; custName: string; sums: { partValue: number; lineDisc: number; taxable: number }; head: { hDisc: number | null; otherCharges: number | null; roundOff: number | null; invoiceValue: number | null }; rows: number[]; raw: RawRow[]; flags: Set<string>; bad: boolean };
  const byDoc = new Map<string, Agg>();
  let sectionRows = 0;
  let rejectedRows = 0;
  for (const r of table.rows) {
    if (isSectionRow(r, "docNo", "docDate")) {
      sectionRows++;
      continue;
    }
    const docNo = ref(r, "docNo");
    try {
      if (!docNo) throw new RowError("Doc No is blank.");
      const docDate = exportDate(value(r, "docDate"), "Doc Date", table.period);
      if (docDate > today) throw new RowError("Doc Date cannot be in the future.");
      const taxable = signedAmount(value(r, "taxableAmt"), "Taxable Amt");
      if (taxable === null) throw new RowError("Taxable Amt is blank.");
      const n = {
        partValue: signedAmount(value(r, "partValue"), "Part Value"),
        lineDisc: signedAmount(value(r, "lineDisc"), "Line Discount"),
        hDisc: signedAmount(value(r, "hDisc"), "Header Disc"),
        otherCharges: signedAmount(value(r, "otherCharges"), "Other Charges"),
        roundOff: signedAmount(value(r, "roundOff"), "Round Off"),
        invoiceValue: signedAmount(value(r, "invoiceValue"), "Invoice Value"),
      };
      let agg = byDoc.get(docNo);
      if (!agg) {
        agg = { docNo, docDate, custName: "", sums: { partValue: 0, lineDisc: 0, taxable: 0 }, head: { hDisc: null, otherCharges: null, roundOff: null, invoiceValue: null }, rows: [], raw: [], flags: new Set(), bad: false };
        byDoc.set(docNo, agg);
      } else if (agg.docDate !== docDate) {
        agg.bad = true;
        throw new RowError(`Doc Date differs from row ${agg.rows[0]} of the same Doc No; the invoice is not imported.`);
      }
      agg.rows.push(r.row);
      agg.raw.push(r.raw);
      agg.custName ||= text(value(r, "custName"), 120);
      agg.sums.partValue += n.partValue ?? 0;
      agg.sums.lineDisc += n.lineDisc ?? 0;
      agg.sums.taxable += taxable;
      if (taxable < 0) agg.flags.add("Negative Taxable Amt");
      if ((n.hDisc ?? 0) < 0) agg.flags.add("Negative Header Disc");
      for (const k of Object.keys(agg.head) as (keyof Agg["head"])[]) {
        const h = headerValue(agg.head[k], n[k]);
        agg.head[k] = h.value;
        if (h.conflict && k === "hDisc") agg.flags.add("Header Disc differs between rows of the Doc No (first kept)");
      }
    } catch (e) {
      if (!(e instanceof RowError)) throw e;
      rejectedRows++;
      issue(issues, r.row, docNo, "error", e.message);
    }
  }
  const records: Planned[] = [];
  for (const a of byDoc.values()) {
    if (a.bad) {
      rejectedRows += a.rows.length;
      continue;
    }
    const partsSale = round2(a.sums.taxable);
    const hDisc = round2(a.head.hDisc ?? 0);
    const roundOff = round2(a.head.roundOff ?? 0);
    const profit = round2(round2(partsSale * PARTS_MARGIN) - hDisc - roundOff);
    if (profit < 0) a.flags.add("Profit Parts is negative: Header Disc is more than 28% of Taxable Amt (review)");
    const flags = [...a.flags];
    for (const f of flags) issue(issues, a.rows[0], a.docNo, "warning", f);
    const data: Omit<CounterInvoice, "id" | "createdAt" | "updatedAt" | "batchId" | "revisions"> = {
      dealerId: branch.dealerId,
      branchId: branch.id,
      docNo: a.docNo,
      docDate: a.docDate,
      fy: fyOf(a.docDate),
      month: monthOf(a.docDate),
      jcNo: "",
      customerId: "",
      custName: a.custName,
      sourceDealerId: branch.sourceDealerId ?? "",
      sourceBranchId: branch.sourceBranchId ?? "",
      partTaxable: partsSale,
      partNonTaxable: 0,
      lubTaxable: 0,
      lubNonTaxable: 0,
      lineDisc: round2(a.sums.lineDisc),
      partValue: round2(a.sums.partValue),
      hDisc,
      otherCharges: round2(a.head.otherCharges ?? 0),
      retOthCharg: 0,
      roundOff,
      invoiceValue: round2(a.head.invoiceValue ?? 0),
      partsSale,
      partsBase: round2(partsSale - hDisc),
      lineCount: a.rows.length,
      flags,
      raw: a.raw,
    };
    records.push({
      collection: "counterInvoices",
      id: branchRecordId(branch.id, "ctinv", a.docNo),
      dealerId: branch.dealerId,
      branchId: branch.id,
      ref: a.docNo,
      date: a.docDate,
      month: data.month,
      rows: a.rows,
      lines: a.rows.length,
      flags,
      compare: { docDate: a.docDate, partsSale, hDisc, roundOff, lineDisc: data.lineDisc, partValue: data.partValue!, otherCharges: data.otherCharges, invoiceValue: data.invoiceValue, custName: a.custName, lines: a.rows.length },
      data,
      preview: [partsSale, hDisc, profit],
    });
  }
  return { source: "counterInvoice", table, records, issues, sectionRows, rejectedRows };
}

// ---------------------------------------------------------------------------
// Job cards (vehicle inflow)
// ---------------------------------------------------------------------------

function parseJobCards(table: SourceTable, branch: Branch, today: string): Parsed {
  const issues: ImportIssue[] = [];
  const byNo = new Map<string, Planned>();
  let sectionRows = 0;
  let rejectedRows = 0;
  for (const r of table.rows) {
    if (isSectionRow(r, "jobCardNo", "jobCardDate")) {
      sectionRows++;
      continue;
    }
    const jobCardNo = ref(r, "jobCardNo");
    try {
      if (!jobCardNo) throw new RowError("Job Card No is blank.");
      const jobCardDate = parseDate(value(r, "jobCardDate"), "Job Card Date", { required: true });
      if (jobCardDate > today) throw new RowError("Job Card Date cannot be in the future.");
      const typeText = text(value(r, "jobType"), 60);
      const jobType = normalizeJobType(typeText);
      if (!jobType) throw new RowError(`Job Type "${typeText || "blank"}" is not one of the inflow types (1st-3rd Free Service, Running Repair, 4th-11th Paid Service, Paid Service, PDI, Accident).`);
      const statusText = text(value(r, "status"), 30);
      const status = statusText ? JOB_CARD_STATUSES.find((s) => s.toLowerCase() === statusText.toLowerCase()) : "Open";
      if (!status) throw new RowError(`Status "${statusText}" is not one of: ${JOB_CARD_STATUSES.join(", ")}.`);
      // closed date (used for PSF): only for a Closed job card
      const closedDate = status === "Closed" ? parseDate(value(r, "closedDate"), "Closed Date", { required: false }) : "";
      if (closedDate && closedDate > today) throw new RowError("Closed Date cannot be in the future.");
      if (closedDate && closedDate < jobCardDate) throw new RowError("Closed Date cannot be before the Job Card Date.");
      let mobile = digits(text(value(r, "customerMobile"), 20));
      if (mobile.length === 12 && mobile.startsWith("91")) mobile = mobile.slice(2);
      if (mobile && !/^\d{10}$/.test(mobile)) {
        issue(issues, r.row, jobCardNo, "warning", "Customer Mobile is not 10 digits; left blank.");
        mobile = "";
      }
      const prev = byNo.get(jobCardNo);
      if (prev) issue(issues, r.row, jobCardNo, "warning", `Job card also on row ${prev.rows[0]}; counted once (this row is used).`);
      const data: Omit<JobCard, "id" | "createdAt" | "updatedAt" | "batchId"> = {
        dealerId: branch.dealerId,
        branchId: branch.id,
        jobCardNo,
        jobCardDate,
        fy: fyOf(jobCardDate),
        month: monthOf(jobCardDate),
        jobType,
        status,
        registrationNo: ref(r, "registrationNo", 20),
        frameNo: ref(r, "frameNo", 30),
        customerName: text(value(r, "customerName"), 120),
        customerMobile: mobile,
        serviceAdvisor: text(value(r, "serviceAdvisor"), 80),
        remarks: text(value(r, "remarks"), 500),
        source: "Upload",
        ...(closedDate ? { closedDate } : {}),
      };
      if (status === "Closed" && !closedDate && /Service$/.test(jobType)) issue(issues, r.row, jobCardNo, "warning", "Closed job card without a Closed Date: its PSF uses the Job Card Date as the closed date.");
      byNo.set(jobCardNo, {
        collection: "jobCards",
        id: branchRecordId(branch.id, "jc", jobCardNo),
        dealerId: branch.dealerId,
        branchId: branch.id,
        ref: jobCardNo,
        date: jobCardDate,
        month: data.month,
        rows: [...(prev?.rows ?? []), r.row],
        lines: 1,
        flags: [],
        compare: { jobCardDate, jobType, status, closedDate: closedDate || "", registrationNo: data.registrationNo, frameNo: data.frameNo, customerName: data.customerName, customerMobile: mobile, serviceAdvisor: data.serviceAdvisor, remarks: data.remarks },
        data,
        preview: [0, 0, 0],
      });
    } catch (e) {
      if (!(e instanceof RowError)) throw e;
      rejectedRows++;
      issue(issues, r.row, jobCardNo, "error", e.message);
    }
  }
  return { source: "jobCards", table, records: [...byNo.values()], issues, sectionRows, rejectedRows };
}

// ---------------------------------------------------------------------------
// Parse + plan + commit
// ---------------------------------------------------------------------------

export function fileHash(buffer: ArrayBuffer): string {
  return createHash("sha256").update(Buffer.from(buffer)).digest("hex");
}

export async function parseImport(
  source: ImportSource,
  buffer: ArrayBuffer,
  fileName: string,
  ctx: { user: SessionUser; branch: Branch | null; branches: Branch[] },
): Promise<Parsed> {
  const spec = IMPORT_SPECS[source];
  let legacy = false;
  let table: SourceTable;
  try {
    table = await readSourceTable(buffer, fileName, spec.columns);
  } catch (e) {
    if (!(e instanceof HeadingError) || !spec.legacyColumns) throw e;
    const older = await readSourceTable(buffer, fileName, spec.legacyColumns).catch(() => null);
    if (!older) throw e;
    table = older;
    legacy = true;
  }
  const today = todayIST();
  if (!ctx.branch) throw new RowError("Select the branch of this file.");
  if (source === "counterInvoice") return legacy ? parseCounter(table, ctx.user, ctx.branches, today, ctx.branch) : parseCounterP101(table, ctx.branch, today);
  return source === "workshopInvoice" ? parseWorkshop(table, ctx.branch, ctx.branches, today, legacy) : parseJobCards(table, ctx.branch, today);
}

type Existing = WorkshopInvoice | CounterInvoice | JobCard;

function comparable(p: Planned, e: Existing): boolean {
  const cur = e as unknown as Record<string, unknown>;
  return Object.entries(p.compare).every(([k, v]) => (k === "lines" ? cur.lineCount === v : String(cur[k] ?? "") === String(v)));
}

export interface Plan {
  parsed: Parsed;
  actions: Map<string, "Insert" | "Update" | "Unchanged">;
}

export async function planImport(parsed: Parsed): Promise<Plan> {
  const actions = new Map<string, "Insert" | "Update" | "Unchanged">();
  const collection = parsed.records[0]?.collection;
  if (collection) {
    const existing = await getStore().getMany(collection, parsed.records.map((r) => r.id));
    for (const p of parsed.records) {
      const e = existing.get(p.id) as Existing | undefined;
      actions.set(p.id, !e ? "Insert" : comparable(p, e) ? "Unchanged" : "Update");
    }
  }
  return { parsed, actions };
}

export function previewState(plan: Plan, names: Map<string, string>, fileName: string, hash: string): ImportState {
  const { parsed, actions } = plan;
  const count = (a: string) => [...actions.values()].filter((x) => x === a).length;
  const months = [...new Set(parsed.records.map((r) => r.month))].sort();
  const lines: ImportPreviewLine[] = parsed.records
    .map((r) => ({
      ref: r.ref,
      date: r.date,
      branch: names.get(r.branchId) ?? "",
      action: actions.get(r.id) ?? "Insert",
      lines: r.lines,
      a: r.preview[0],
      b: r.preview[1],
      c: r.preview[2],
      flags: r.flags.join("; "),
    }))
    .sort((x, y) => x.date.localeCompare(y.date) || x.ref.localeCompare(y.ref));
  const amountLabels: Record<ImportSource, [string, string, string]> = {
    workshopInvoice: ["Parts Amt", "Header Discount", "Labour Amt"],
    counterInvoice: ["Counter parts sale", "Header Disc", "Profit parts"],
    jobCards: ["", "", ""],
  };
  return {
    stage: "preview",
    fileName,
    fileHash: hash,
    headerRow: parsed.table.headerRow,
    unknown: parsed.table.unknown,
    counts: {
      sourceRows: parsed.table.rows.length,
      sectionRows: parsed.sectionRows,
      records: parsed.records.length,
      insert: count("Insert"),
      update: count("Update"),
      unchanged: count("Unchanged"),
      rejectedRows: parsed.rejectedRows,
      warnings: parsed.issues.filter((i) => i.level === "warning").length,
    },
    months,
    issues: parsed.issues.slice(0, 500),
    lines: lines.slice(0, 3000),
    amountLabels: amountLabels[parsed.source],
  };
}

const ENTITY: Record<ImportSource, string> = {
  workshopInvoice: "workshop invoice import",
  counterInvoice: "counter invoice import",
  jobCards: "job card import",
};

/** Writes a planned import. Returns the batch id. */
export async function commitImport(plan: Plan, user: SessionUser, fileName: string, hash: string): Promise<{ batchId: string; inserted: number; updated: number; unchanged: number }> {
  const { parsed, actions } = plan;
  const store = getStore();
  const dealers = new Set(parsed.records.map((r) => r.dealerId));
  const branchIds = [...new Set(parsed.records.map((r) => r.branchId))];
  const dealerId = dealers.size === 1 ? [...dealers][0] : "";
  const branchId = dealerId && branchIds.length === 1 ? branchIds[0] : "";
  const months = [...new Set(parsed.records.map((r) => r.month))].sort();
  const writes = parsed.records.filter((r) => actions.get(r.id) !== "Unchanged");

  const batch: ImportBatch = await store.create("importBatches", {
    dealerId,
    branchId,
    source: parsed.source,
    fileName: fileName.slice(0, 200),
    fileHash: hash,
    uploadedBy: user.username,
    status: "Processing",
    months,
    sourceRows: parsed.table.rows.length,
    sectionRows: parsed.sectionRows,
    records: parsed.records.length,
    inserted: 0,
    updated: 0,
    unchanged: parsed.records.length - writes.length,
    rejected: parsed.rejectedRows,
    warnings: parsed.issues.filter((i) => i.level === "warning").length,
    branchIds,
    error: "",
  });

  let inserted = 0;
  let updated = 0;
  const at = new Date().toISOString();
  try {
    for (let i = 0; i < writes.length; i += 150) {
      const chunk = writes.slice(i, i + 150);
      const result = await store.transaction(async (tx) => {
        const collection = chunk[0].collection;
        const existing = await tx.getMany(collection, chunk.map((r) => r.id));
        let ins = 0;
        let upd = 0;
        for (const p of chunk) {
          const e = existing.get(p.id) as Existing | undefined;
          if (!e) {
            const base = { ...p.data, id: p.id, batchId: batch.id };
            await tx.create(p.collection, (p.collection === "jobCards" ? base : { ...base, revisions: [] }) as never);
            if (p.collection === "jobCards") {
              await syncPsf(tx, base as unknown as JobCard, user.username);
              // imported Closed job cards: this dealer's own trackers only (keeps the import fast)
              await syncServiceTracker(tx, base as unknown as JobCard, user.username, { global: false });
            }
            ins++;
          } else if (!comparable(p, e)) {
            const patch: Record<string, unknown> = { ...p.data, batchId: batch.id };
            if (p.collection !== "jobCards") {
              const inv = e as WorkshopInvoice | CounterInvoice;
              const revision: InvoiceRevision = {
                batchId: inv.batchId,
                at,
                by: user.username,
                partsBase: inv.partsBase,
                partsSale: "partsSale" in inv ? inv.partsSale : inv.partsAmt,
                labour: "labourAmt" in inv ? inv.labourAmt : 0,
              };
              patch.revisions = [...(inv.revisions ?? []), revision].slice(-20);
            }
            await tx.update(p.collection, p.id, patch as never);
            if (p.collection === "jobCards") {
              await syncPsf(tx, { ...(e as JobCard), ...patch } as JobCard, user.username);
              await syncServiceTracker(tx, { ...(e as JobCard), ...patch } as JobCard, user.username, { global: false });
            }
            upd++;
          }
        }
        return { ins, upd };
      });
      inserted += result.ins;
      updated += result.upd;
    }
  } catch (e) {
    console.error(e);
    await store.update("importBatches", batch.id, { status: "Failed", inserted, updated, error: "Saving stopped part way. Import the same file again to finish; records already saved are not counted twice." });
    throw e;
  }
  await store.update("importBatches", batch.id, { status: "Complete", inserted, updated });
  await audit(
    user,
    "import",
    ENTITY[parsed.source],
    batch.id,
    `${fileName}: ${parsed.table.rows.length} rows, ${parsed.records.length} ${parsed.source === "jobCards" ? "job cards" : "invoices"} (${inserted} new, ${updated} updated, ${parsed.records.length - writes.length} unchanged), ${parsed.rejectedRows} rejected rows, months ${months.join(", ")}`,
    { dealerId, branchId },
  );
  return { batchId: batch.id, inserted, updated, unchanged: parsed.records.length - writes.length };
}
