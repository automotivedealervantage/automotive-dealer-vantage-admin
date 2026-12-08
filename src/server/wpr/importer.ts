import "server-only";
import { createHash } from "node:crypto";
import { todayIST } from "@/lib/dates";
import { digits, round2 } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import type { Branch, CounterInvoice, ImportBatch, ImportSource, InvoiceRevision, JobCard, RawRow, WorkshopInvoice } from "@/lib/types";
import { fyOf, JOB_CARD_STATUSES, monthOf, normalizeJobType } from "@/lib/wpr";
import { IMPORT_SPECS, type ImportIssue, type ImportPreviewLine, type ImportState } from "@/lib/wpr-import";
import { audit } from "@/server/audit";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";
import { date as parseDate, RowError, text, type Cell } from "@/server/uploads/excel";
import { readSourceTable, type SourceRow, type SourceTable } from "./sheet";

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

const SECTION_LABEL = /^(invoiced|cash|credit|total|grand total|sub ?total|cancelled|pending|bill|summary)\b/i;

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

function parseWorkshop(table: SourceTable, branch: Branch, today: string): Parsed {
  const issues: ImportIssue[] = [];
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
      if (!invNo) throw new RowError("Inv No is blank.");
      const invDate = parseDate(value(r, "invDate"), "Inv Date", { required: true });
      if (invDate > today) throw new RowError("Inv Date cannot be in the future.");
      const parts = signedAmount(value(r, "partsAmt"), "Parts Amt");
      const labour = signedAmount(value(r, "labourAmt"), "Labour Amt");
      const disc = signedAmount(value(r, "headerDisc"), "Header Disc");
      const rnd = signedAmount(value(r, "rndOff"), "Rnd Off");
      const inv = signedAmount(value(r, "invAmt"), "Inv Amt");
      if (parts === null && labour === null) throw new RowError("Parts Amt and Labour Amt are both blank.");

      let agg = byInv.get(invNo);
      if (!agg) {
        agg = { invNo, invDate, jcNo: "", dealerRefNo: "", partsAmt: 0, labourAmt: 0, headerDisc: null, rndOff: null, invAmt: null, rows: [], raw: [], flags: new Set(), bad: false };
        byInv.set(invNo, agg);
      } else if (agg.invDate !== invDate) {
        agg.bad = true;
        throw new RowError(`Inv Date differs from row ${agg.rows[0]} of the same invoice; the invoice is not imported.`);
      }
      agg.rows.push(r.row);
      agg.raw.push(r.raw);
      agg.jcNo ||= ref(r, "jcNo");
      agg.dealerRefNo ||= ref(r, "dealerRefNo");
      agg.partsAmt += parts ?? 0;
      agg.labourAmt += labour ?? 0;
      if (parts === null) agg.flags.add("Parts Amt blank (read as 0)");
      if (labour === null) agg.flags.add("Labour Amt blank (read as 0)");
      if ((parts ?? 0) < 0 || (labour ?? 0) < 0) agg.flags.add("Negative parts / labour amount");
      if ((disc ?? 0) < 0) agg.flags.add("Negative Header Disc");
      const d = headerValue(agg.headerDisc, disc);
      agg.headerDisc = d.value;
      if (d.conflict) agg.flags.add("Header Disc differs between detail rows (first kept)");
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
    const partsBase = round2(partsAmt - headerDisc);
    if (partsBase < 0) a.flags.add("Negative parts base: Header Disc is more than Parts Amt (review)");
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

function parseCounter(table: SourceTable, user: SessionUser, branches: Branch[], today: string): Parsed {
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
      const branch = map.get(mapKey(dealerCode, branchCode));
      if (!branch) {
        unmapped.set(`${dealerCode} / ${branchCode}`, (unmapped.get(`${dealerCode} / ${branchCode}`) ?? 0) + 1);
        throw new RowError(`DEALER_ID ${dealerCode} / BRANCH_ID ${branchCode} is not mapped to a DMS branch.`);
      }
      if (!branch.active) throw new RowError(`Branch ${branch.name} is inactive.`);
      if (!userCanSee(user, { dealerId: branch.dealerId, branchId: branch.id })) {
        throw new RowError(`DEALER_ID ${dealerCode} / BRANCH_ID ${branchCode} belongs to a branch outside your access.`);
      }
      const docDate = parseDate(value(r, "docDate"), "DocDate", { required: true });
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
      for (const k of ["olCgst9", "olSgst9", "prtCgst25", "prtCgst9", "prtIgst18", "prtSgst25", "prtSgst9", "unitPrice"]) {
        signedAmount(value(r, k), IMPORT_SPECS.counterInvoice.columns.find((c) => c.key === k)?.label ?? k);
      }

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
    if (partsBase < 0) a.flags.add("Negative parts base: H_Disc is more than the parts value (review)");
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
      preview: [partsSale, hDisc, partsBase],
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
      };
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
        compare: { jobCardDate, jobType, status, registrationNo: data.registrationNo, frameNo: data.frameNo, customerName: data.customerName, customerMobile: mobile, serviceAdvisor: data.serviceAdvisor, remarks: data.remarks },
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
  const table = await readSourceTable(buffer, fileName, IMPORT_SPECS[source].columns);
  const today = todayIST();
  if (source === "counterInvoice") return parseCounter(table, ctx.user, ctx.branches, today);
  if (!ctx.branch) throw new RowError("Select the branch of this file.");
  return source === "workshopInvoice" ? parseWorkshop(table, ctx.branch, today) : parseJobCards(table, ctx.branch, today);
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
    workshopInvoice: ["Parts Amt", "Header Disc", "Labour Amt"],
    counterInvoice: ["Parts sale", "H_Disc", "Parts base"],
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
