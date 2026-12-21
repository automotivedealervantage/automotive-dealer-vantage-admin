/**
 * Serializable table + stat definitions shared by server pages, the client
 * DataTable and the Excel export, so a list and its export always match.
 */

export type CellValue = string | number | boolean | null;

export interface Row {
  id: string;
  href?: string;
  /** Modify page; absent when the record can no longer be changed (e.g. a Closed job card) */
  editHref?: string;
  [key: string]: CellValue | undefined;
}

/** map = a Google Maps address, shown as a "Map" link; files = one "name|address" per line, shown as links; links = the same as buttons to DMS pages; photos = "label|address" per line, shown as small pictures */
export type ColumnType = "text" | "mono" | "money" | "number" | "date" | "datetime" | "timestamp" | "badge" | "map" | "files" | "links" | "photos" | "days" | "actions";

export interface Column {
  key: string;
  label: string;
  type?: ColumnType;
  /** first column usually links to the record (row.href) */
  link?: boolean;
  /** links to the address in this row value instead (e.g. the claim of a docket) */
  hrefKey?: string;
  /** include in the table footer total */
  total?: boolean;
  /** hide in the on-screen table (still exported) */
  exportOnly?: boolean;
  /** hide from the Excel export */
  screenOnly?: boolean;
  wrap?: boolean;
}

/** View / Modify buttons at the end of a row (screen only). */
export const ACTIONS_COLUMN: Column = { key: "_actions", label: "Actions", type: "actions", screenOnly: true };

export type Tone = "blue" | "green" | "orange" | "red" | "purple" | "teal" | "gray";

export interface Stat {
  label: string;
  value: string;
  tone?: Tone;
  sub?: string;
  href?: string;
}

/** Badge colour for any status value used in the DMS. */
export function toneFor(value: string | null | undefined): Tone {
  const v = (value ?? "").toLowerCase();
  if (!v) return "gray";
  if (
    [
      "credited",
      "completed",
      "resolved",
      "valid",
      "delivered",
      "vehicle delivered",
      "paid",
      "sent",
      "active",
      "claim closed",
      "payment received",
      "vehicle ready",
      "motor replaced",
      "chassis replaced",
      "connected",
      "added",
      "updated",
      "will update",
      "within tat",
      "yes",
      "free",
      "invoiced",
      "promoters",
      "satisfied",
      "present",
      "punched in",
    ].includes(v)
  )
    return "green";
  if (["rejected", "expired", "breached", "overdue", "critical", "failed", "inactive", "high", "wrong number", "cancelled", "detractors", "dissatisfied", "absent", "missing punch out"].includes(v) || v.startsWith("appointment missed"))
    return "red";
  if (
    [
      "pending",
      "due",
      "due today",
      "open",
      "expiring soon",
      "queued",
      "partially credited",
      "partially paid",
      "medium",
      "not connected",
      "busy",
      "skipped",
      "switched off",
      "insurance payment pending",
      "survey pending",
      "motor pending",
      "chassis pending",
      "repair/pending",
      "unallocated",
      "passives",
      "half day",
    ].includes(v)
  )
    return "orange";
  if (["hold", "in progress", "in process", "processing", "parts on the way", "appointment booked", "on the way", "stock", "float motor fitted", "allocated", "weekly off", "upcoming"].includes(v)) return "blue";
  if (["sold", "paid service", "paid", "job complete"].includes(v) || v.endsWith("(pending)")) return "teal";
  if (["other dealer sold", "super admin", "leave"].includes(v)) return "purple";
  return "gray";
}

/** Primitive fields of a record for a table row (drops ids, timestamps, scope and nested data). */
export function plainFields(record: object): Record<string, CellValue> {
  const out: Record<string, CellValue> = {};
  for (const [k, v] of Object.entries(record)) {
    if (k === "id" || k === "createdAt" || k === "updatedAt" || k === "dealerId" || k === "branchId") continue;
    if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
  }
  return out;
}
