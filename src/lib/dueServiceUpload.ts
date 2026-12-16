/**
 * Bulk Due Service Update (Service Tracker): an Excel of Frame No, Job Card Date
 * and Job Type completes the matching existing due service of each vehicle.
 * Only Free Service and Paid Service rows may update; nothing else is read from
 * the file and no job card is touched.
 *
 * This file is pure (shared by the page, the template and the server).
 */

import type { AlertGate } from "./action-state";
import { serviceLabel } from "./rules";
import type { UploadColumn, UploadSpec } from "./uploads";
import { normalizeJobType } from "./wpr";

export const DUE_SERVICE_COLUMNS: UploadColumn[] = [
  { key: "frameNo", label: "Frame No", aliases: ["Frame Number"], required: true, format: "Frame number of a vehicle already in Service Tracker" },
  { key: "jobCardDate", label: "Job Card Date", required: true, format: "Date (DD-MM-YYYY, DD-MMM-YYYY or an Excel date); saved as the service date" },
  { key: "jobType", label: "Job Type", required: true, format: "Free or Paid Service, e.g. 1st Free Service, 4th Paid Service. PDI, Accident, Running Repair and others are marked Failed" },
];

export const DUE_SERVICE_SPEC: Omit<UploadSpec, "key"> & { key: "due-service" } = {
  key: "due-service",
  title: "Bulk Due Service Update",
  description:
    "Marks existing due services as Completed from an Excel file. The Job Card Date becomes the service date. Only Free Service and Paid Service rows are updated; job cards, vehicle details and due dates are never changed.",
  module: "serviceTracker",
  scope: "dealer",
  allOrNothing: false,
  sheetName: "Due Service Update",
  backHref: "/service-tracker",
  backLabel: "Service Tracker",
  columns: DUE_SERVICE_COLUMNS,
};

export const UNSUPPORTED_TYPE = "Unsupported Service Type - only Free Service and Paid Service are allowed.";

export interface DueServiceType {
  /** "1st Free Service", or "Paid Service" / "Free Service" when the file gives no number */
  label: string;
  category: "Free" | "Paid";
  /** null: no service number given */
  serviceNo: number | null;
}

/** Highest service number a tracker can have (see "Add next service"). */
const LAST_SERVICE = 20;

/** Free / Paid Service of the DMS's own service names; null for every other job type (never guessed). */
export function dueServiceType(value: string): DueServiceType | null {
  const t = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (t === "free service") return { label: "Free Service", category: "Free", serviceNo: null };
  if (t === "paid service") return { label: "Paid Service", category: "Paid", serviceNo: null };
  const name = (normalizeJobType(t) ?? t).toLowerCase();
  const m = /^(\d{1,2})(?:st|nd|rd|th) (free|paid) service$/.exec(name);
  if (!m) return null;
  const serviceNo = Number(m[1]);
  if (serviceNo < 1 || serviceNo > LAST_SERVICE) return null;
  const label = serviceLabel(serviceNo);
  // "4th Free Service" or "1st Paid Service" do not exist in the DMS schedule
  return label.toLowerCase() === name ? { label, category: m[2] === "free" ? "Free" : "Paid", serviceNo } : null;
}

export type DueServiceStatus = "Updated" | "Skipped" | "Failed";

export interface DueServiceRow {
  /** Excel row number (the header is row 1) */
  row: number;
  frameNo: string;
  /** YYYY-MM-DD, or the text of the file when it is not a date */
  jobCardDate: string;
  jobType: string;
  /** the due service found, e.g. "2nd Free Service" */
  service: string;
  status: DueServiceStatus;
  reason: string;
  /** needs a person to look at it (several vehicles or services match) */
  review?: boolean;
  duplicate?: boolean;
  /** required fields are valid and the type is Free / Paid Service */
  valid?: boolean;
}

export interface DueServiceSummary {
  total: number;
  valid: number;
  updated: number;
  duplicates: number;
  review: number;
  /** includes duplicates and rows that need review */
  skipped: number;
  failed: number;
}

export interface DueServiceState {
  /** vehicles in the file have active alerts: nothing was saved, a reason is needed first */
  alertGate?: AlertGate;
  phase?: "preview" | "done";
  error?: string;
  fileName?: string;
  /** required headings that the file does not have */
  missing?: string[];
  /** the checked file; the confirmation must be for exactly this file */
  fileHash?: string;
  batchId?: string;
  rows?: DueServiceRow[];
  summary?: DueServiceSummary;
  /** row-wise report (.xlsx) as base64 */
  report?: { name: string; data: string };
}

export function summarize(rows: DueServiceRow[]): DueServiceSummary {
  const n = (f: (r: DueServiceRow) => unknown) => rows.filter(f).length;
  return {
    total: rows.length,
    valid: n((r) => r.valid),
    updated: n((r) => r.status === "Updated"),
    duplicates: n((r) => r.duplicate),
    review: n((r) => r.review),
    skipped: n((r) => r.status === "Skipped"),
    failed: n((r) => r.status === "Failed"),
  };
}
