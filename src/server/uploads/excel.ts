import "server-only";
import ExcelJS from "exceljs";
import { todayIST } from "@/lib/dates";
import { digits, round2 } from "@/lib/format";
import { headerKey, MAX_UPLOAD_ROWS, type UploadSpec } from "@/lib/uploads";

export class UploadFileError extends Error {
  /** labels of the required columns that the sheet does not have */
  readonly missing?: string[];
  constructor(message: string, missing?: string[]) {
    super(message);
    this.missing = missing;
  }
}

export type Cell = string | number | Date | null;

export interface SheetRow {
  /** Excel row number (header is row 1) */
  row: number;
  get(key: string): Cell;
}

/** Flattens exceljs cell values (rich text, formulas, hyperlinks) to a plain value. */
function plain(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) return value.richText.map((r) => r.text).join("");
    if ("result" in value) return plain(value.result as ExcelJS.CellValue);
    if ("text" in value && typeof value.text === "string") return value.text;
    if ("error" in value) return null;
  }
  return String(value);
}

/**
 * Reads the upload sheet (by name, else the first sheet), maps headers to the
 * spec's columns and returns the non-empty data rows. Missing required
 * columns and too many rows stop the upload, as in the client's app.
 */
export async function readUploadSheet(buffer: ArrayBuffer, spec: Pick<UploadSpec, "sheetName" | "columns">): Promise<SheetRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new UploadFileError("The file could not be read. Save it as an Excel workbook (.xlsx) and try again.");
  }
  const sheet = workbook.getWorksheet(spec.sheetName) ?? workbook.worksheets[0];
  if (!sheet) throw new UploadFileError("The Excel file has no sheets.");

  const header = sheet.getRow(1);
  const byHeader = new Map<string, number>();
  header.eachCell({ includeEmpty: false }, (cell, col) => {
    const k = headerKey(plain(cell.value));
    if (k && !byHeader.has(k)) byHeader.set(k, col);
  });
  if (!byHeader.size) throw new UploadFileError("No header row found. Row 1 must contain the column headings from the template.");

  const columnIndex = new Map<string, number>();
  const missing: string[] = [];
  for (const c of spec.columns) {
    const names = [c.label, c.key, ...(c.aliases ?? [])].map(headerKey);
    const found = names.map((n) => byHeader.get(n)).find((i) => i !== undefined);
    if (found !== undefined) columnIndex.set(c.key, found);
    else if (c.required) missing.push(c.label);
  }
  if (missing.length) throw new UploadFileError(`Required column(s) missing: ${missing.join(", ")}. Keep the headings of the downloaded template.`, missing);

  const rows: SheetRow[] = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const values = new Map<string, Cell>();
    let hasValue = false;
    for (const [key, col] of columnIndex) {
      const v = plain(row.getCell(col).value);
      if (v !== null && String(v).trim() !== "") hasValue = true;
      values.set(key, v);
    }
    if (!hasValue) continue;
    if (rows.length >= MAX_UPLOAD_ROWS) throw new UploadFileError(`One upload can have at most ${MAX_UPLOAD_ROWS.toLocaleString("en-IN")} rows. Split the file and upload again.`);
    rows.push({ row: r, get: (key) => values.get(key) ?? null });
  }
  if (!rows.length) throw new UploadFileError("The sheet has headings but no data rows.");
  return rows;
}

// ---------------------------------------------------------------------------
// Cell converters. Each throws RowError with a readable message.
// ---------------------------------------------------------------------------

export class RowError extends Error {}

export function text(value: Cell, max = 200): string {
  if (value === null) return "";
  let s: string;
  if (value instanceof Date) s = isoDate(value);
  else if (typeof value === "number") s = Number.isInteger(value) ? String(value) : String(value);
  else s = value;
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}

export function code(value: Cell, max = 40): string {
  return text(value, max).replace(/\s+/g, "").toUpperCase();
}

function isoDate(d: Date): string {
  // exceljs gives dates at UTC midnight of the calendar date
  return d.toISOString().slice(0, 10);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function validYmd(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1990 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Parses an Excel date, serial number, YYYY-MM-DD or DD-MM-YYYY / DD/MM/YYYY / DD.MM.YYYY / DD-MMM-YYYY. "" when blank. */
export function date(value: Cell, label: string, opts: { required?: boolean; notFuture?: boolean } = {}): string {
  let out: string | null = null;
  if (value === null || String(value).trim() === "") {
    if (opts.required) throw new RowError(`${label} is required.`);
    return "";
  }
  if (value instanceof Date) out = isoDate(value);
  else if (typeof value === "number") {
    // Excel serial date (days since 1899-12-30)
    if (value > 20000 && value < 80000) out = new Date(Math.round((value - 25569) * 86400000)).toISOString().slice(0, 10);
  } else {
    const s = value.trim().replace(/\s+.*$/, "");
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
    if (m) out = validYmd(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
    if (!out && m) out = validYmd(+m[3], +m[2], +m[1]);
    // month name: 09-Sep-2026, 9 September 2026
    const named = /^(\d{1,2})[-/. ]([a-z]{3})[a-z]*[-/. ](\d{4})(?:\s|$)/i.exec(value.trim());
    const month = named ? MONTHS.indexOf(named[2].toLowerCase()) + 1 : 0;
    if (!out && named && month) out = validYmd(+named[3], month, +named[1]);
  }
  if (!out) throw new RowError(`${label} "${text(value, 30)}" is not a valid date (use DD-MM-YYYY).`);
  if (opts.notFuture && out > todayIST()) throw new RowError(`${label} cannot be in the future.`);
  return out;
}

/** Parses an amount ("₹ 1,250.50" allowed). 0 when blank. */
export function amount(value: Cell, label: string, opts: { required?: boolean } = {}): number {
  if (value === null || String(value).trim() === "") {
    if (opts.required) throw new RowError(`${label} is required.`);
    return 0;
  }
  const n = typeof value === "number" ? value : Number(String(value).replace(/[₹,\s]/g, ""));
  if (!Number.isFinite(n)) throw new RowError(`${label} must be a number.`);
  if (n < 0) throw new RowError(`${label} cannot be negative.`);
  if (n > 1e9) throw new RowError(`${label} is too large.`);
  return round2(n);
}

/** 10-digit Indian mobile ("+91 98765 43210" allowed). "" when blank. */
export function mobile(value: Cell, label: string, opts: { required?: boolean } = {}): string {
  const d = digits(text(value, 30));
  if (!d) {
    if (opts.required) throw new RowError(`${label} is required.`);
    return "";
  }
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d;
  if (!/^\d{10}$/.test(ten)) throw new RowError(`${label} must be exactly 10 digits.`);
  return ten;
}

export function required(value: string, label: string): string {
  if (!value) throw new RowError(`${label} is required.`);
  return value;
}
