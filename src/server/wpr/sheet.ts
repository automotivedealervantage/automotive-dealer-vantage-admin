import "server-only";
import ExcelJS from "exceljs";
import { headerKey } from "@/lib/uploads";
import type { ImportColumn } from "@/lib/wpr-import";
import { TAX_HEADING, WPR_MAX_ROWS } from "@/lib/wpr-import";
import type { Cell } from "@/server/uploads/excel";
import { UploadFileError } from "@/server/uploads/excel";

/**
 * Reads a source export (.xlsx, .csv or the DMS ".xls", which is really
 * tab-separated text) whose heading row is not always on
 * row 1 (DMS exports often start with a title block). The heading row is the
 * first row, within the first 30, that has every required heading.
 */

export interface SourceRow {
  /** row number in the file (1-based, as Excel shows it) */
  row: number;
  /** values by column key */
  values: Map<string, Cell>;
  /** every non-empty cell of the row by its original heading (kept for audit) */
  raw: Record<string, string>;
  /** non-empty cells in the row (any column) */
  filled: string[];
}

export interface SourceTable {
  headerRow: number;
  rows: SourceRow[];
  unknown: string[];
  /** report dates from the export's footer ("From : 01-Dec-2026 To 11-Dec-2026") */
  period: { from: string; to: string } | null;
}

export class HeadingError extends UploadFileError {
  readonly missing: string[];
  readonly headerRow: number;
  constructor(message: string, missing: string[], headerRow: number) {
    super(message);
    this.missing = missing;
    this.headerRow = headerRow;
  }
}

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

/** RFC 4180 CSV (quoted fields, "" escapes, CRLF or LF). */
export function parseCsv(input: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      out.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    out.push(row);
  }
  return out;
}

function decode(buffer: ArrayBuffer): string {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

/** Tab-separated text, as the DMS writes it: one line per row, no quoting rules (Excel may wrap a value in quotes). */
function parseTabs(input: string): string[][] {
  return input.split(/\r\n|\n|\r/).map((line) => line.split("\t").map((v) => v.replace(/^"(.*)"$/, "$1").replace(/""/g, '"')));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "01-Dec-2026" or a real Excel date (2026-12-01). */
function footerDate(s: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})-([A-Za-z]{3})[a-z]*-(\d{4})$/.exec(s);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  return m && month ? `${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}

function reportPeriod(rows: SourceRow[]): SourceTable["period"] {
  for (const r of rows) {
    if (!/^from\b/i.test(r.filled[0] ?? "")) continue;
    const dates = r.filled.slice(1).map(footerDate).filter((d): d is string => !!d);
    if (dates.length === 2 && dates[0] <= dates[1]) return { from: dates[0], to: dates[1] };
  }
  return null;
}

async function grid(buffer: ArrayBuffer, fileName: string): Promise<Cell[][]> {
  const head = new Uint8Array(buffer.slice(0, 4));
  const isXlsx = head[0] === 0x50 && head[1] === 0x4b;
  if (!isXlsx) {
    if (head[0] === 0xd0 && head[1] === 0xcf) {
      throw new UploadFileError("This is an old-style Excel 97-2003 file. Upload the file exactly as downloaded from the DMS, or open it in Excel and Save As .xlsx.");
    }
    // the DMS ".xls" export is tab-separated text, so the content decides, not the extension
    const content = decode(buffer).replace(/^\uFEFF/, "");
    if (/^\s*</.test(content)) throw new UploadFileError("This file is a web page, not an Excel export. Open it in Excel and Save As .xlsx.");
    const table = !/\.csv$/i.test(fileName) || content.includes("\t") ? parseTabs(content) : parseCsv(content);
    return table.map((r) => r.map((v) => (v.trim() === "" ? null : v)));
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new UploadFileError("The file could not be read. Save it as an Excel workbook (.xlsx) or CSV and try again.");
  }
  const sheet = workbook.worksheets.find((s) => s.rowCount > 0) ?? workbook.worksheets[0];
  if (!sheet) throw new UploadFileError("The Excel file has no sheets.");
  const rows: Cell[][] = [];
  const width = Math.min(sheet.columnCount, 200);
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const cells: Cell[] = [];
    for (let c = 1; c <= width; c++) cells.push(plain(row.getCell(c).value));
    rows.push(cells);
  }
  return rows;
}

function str(v: Cell): string {
  if (v === null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\s+/g, " ").trim();
}

export async function readSourceTable(buffer: ArrayBuffer, fileName: string, columns: ImportColumn[]): Promise<SourceTable> {
  const cells = await grid(buffer, fileName);
  const names = (c: ImportColumn) => [c.label, ...(c.aliases ?? [])].map(headerKey);
  const required = columns.filter((c) => c.required);

  // Heading row: the first row (of the first 30) with the most required headings.
  let best = { row: -1, hits: 0 };
  for (let r = 0; r < Math.min(cells.length, 30); r++) {
    const keys = new Set(cells[r].map((v) => headerKey(str(v))));
    const hits = required.filter((c) => names(c).some((n) => keys.has(n))).length;
    if (hits > best.hits) best = { row: r, hits };
    if (hits === required.length) break;
  }
  if (best.row < 0) {
    throw new HeadingError(
      `No heading row found. The file must have these headings: ${required.map((c) => c.label).join(", ")}.`,
      required.map((c) => c.label),
      0,
    );
  }

  const header = cells[best.row];
  const byKey = new Map<string, number>();
  header.forEach((v, i) => {
    const k = headerKey(str(v));
    if (k && !byKey.has(k)) byKey.set(k, i);
  });
  const index = new Map<string, number>();
  const missing: string[] = [];
  for (const c of columns) {
    const found = names(c).map((n) => byKey.get(n)).find((i) => i !== undefined);
    if (found !== undefined) index.set(c.key, found);
    else if (c.required) missing.push(c.label);
  }
  if (missing.length) {
    throw new HeadingError(`Heading(s) missing or renamed on row ${best.row + 1}: ${missing.join(", ")}. Use the exact headings of the source file.`, missing, best.row + 1);
  }
  const known = new Set(index.values());
  const unknown = header.map((v, i) => (!known.has(i) && str(v) && !TAX_HEADING.test(str(v)) ? str(v) : "")).filter(Boolean);
  const headings = header.map((v, i) => str(v) || `Column ${i + 1}`);

  const rows: SourceRow[] = [];
  for (let r = best.row + 1; r < cells.length; r++) {
    const line = cells[r];
    const filled = line.map(str).filter(Boolean);
    if (!filled.length) continue;
    if (rows.length >= WPR_MAX_ROWS) {
      throw new UploadFileError(`One file can have at most ${WPR_MAX_ROWS.toLocaleString("en-IN")} rows. Split the file by month and import each part.`);
    }
    const values = new Map<string, Cell>();
    for (const [key, i] of index) values.set(key, line[i] ?? null);
    const raw: Record<string, string> = {};
    line.forEach((v, i) => {
      const s = str(v);
      if (s) raw[headings[i] ?? `Column ${i + 1}`] = s.slice(0, 200);
    });
    rows.push({ row: r + 1, values, raw, filled });
  }
  if (!rows.length) throw new UploadFileError("The file has the headings but no data rows.");
  return { headerRow: best.row + 1, rows, unknown, period: reportPeriod(rows) };
}
