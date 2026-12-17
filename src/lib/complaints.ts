/**
 * Customer Complaint & Escalation: rules shared by the public portal, the
 * dealer / branch DMS and the Super Admin panel. Pure (no server code).
 *
 * Groups, types and departments are GLOBAL (one list for every dealer and
 * branch, kept by Super Admin). A complaint keeps the names it was created with.
 */

import type { SessionUser } from "./permissions";
import type { Complaint, ComplaintEvent, ComplaintGroup, ComplaintStatus, WorkClock } from "./types";

export const COMPLAINT_STATUSES: readonly ComplaintStatus[] = ["Open", "In Process", "Resolved", "Closed"];

/** Handled by Super Admin only, never by a dealer or branch (Manpower Issue). */
export const CENTRAL = "Central Super Admin";

export const COMPLAINT_DEPARTMENTS = ["Service", "Warranty", "Parts", "Accounts", "Sales / RTO", "Admin", "Sales", "Finance"] as const;
export const COMPLAINT_HANDLERS: readonly string[] = [...COMPLAINT_DEPARTMENTS, CENTRAL];

/**
 * The Employee Master has three departments (Sales, Service, Finance). This is
 * where the employees of each complaint department are found; [] = every department.
 */
const EMPLOYEE_SOURCE: Record<string, readonly string[]> = {
  Service: ["Service"],
  Warranty: ["Service"],
  Parts: ["Service"],
  Accounts: ["Finance"],
  Finance: ["Finance"],
  "Sales / RTO": ["Sales"],
  Sales: ["Sales"],
  Admin: [],
};

/** An employee without a department in the Employee Master is offered in every department (as in vehicle alerts). */
export function employeeFits(complaintDepartment: string, employeeDepartment: string | undefined): boolean {
  const source = EMPLOYEE_SOURCE[complaintDepartment] ?? [];
  return !source.length || !employeeDepartment || source.includes(employeeDepartment);
}

const group = (id: string, name: string, department: string, types: string[] = []): ComplaintGroup => ({
  id,
  name,
  department,
  active: true,
  types: types.map((t) => ({ id: `${id}-${t.toLowerCase().replace(/[^a-z]+/g, "-")}`, name: t, department, active: true })),
});

/** The approved starting list, used until Super Admin saves a change. */
export const DEFAULT_COMPLAINT_GROUPS: ComplaintGroup[] = [
  group("vehicle", "Vehicle", "Service", ["Charging", "Battery", "Motor"]),
  group("service", "Service", "Service", ["Repair Delay", "Service Quality"]),
  group("warranty", "Warranty", "Warranty", ["Warranty Claim", "Claim Delay"]),
  group("parts", "Parts", "Parts", ["Parts Availability", "Parts Quality"]),
  group("billing", "Billing", "Accounts", ["Invoice", "Payment Issue"]),
  group("rto", "RTO", "Sales / RTO", ["Registration", "Documents"]),
  group("other", "Other", "Admin", ["Other Customer Issue"]),
  group("sales", "Sales", "Sales"),
  group("finance", "Finance", "Finance"),
  group("manpower", "Manpower Issue", CENTRAL),
];

/** What a customer may choose: active types of active groups (a group without one is not shown). */
export function openGroups(groups: ComplaintGroup[]): ComplaintGroup[] {
  return groups
    .filter((g) => g.active)
    .map((g) => ({ ...g, types: g.types.filter((t) => t.active) }))
    .filter((g) => g.types.length > 0);
}

export const SATISFACTION = ["", "Very Dissatisfied", "Dissatisfied", "Neutral", "Satisfied", "Very Satisfied"] as const;

export const stars = (rating: number) => (rating ? `${"★".repeat(rating)}${"☆".repeat(5 - rating)}` : "");

// ---------------------------------------------------------------------------
// Working time: In Process -> Resolved
// ---------------------------------------------------------------------------

export const workedMs = (w: WorkClock, now: string) => w.ms + (w.since ? Math.max(0, Date.parse(now) - Date.parse(w.since)) : 0);
export const startClock = (w: WorkClock, now: string): WorkClock => ({ since: now, ms: workedMs(w, now) });
export const stopClock = (w: WorkClock, now: string): WorkClock => ({ since: "", ms: workedMs(w, now) });

/** The same clock worked out from the history (oldest first). */
export function clockFromEvents(events: Pick<ComplaintEvent, "type" | "createdAt">[]): WorkClock {
  let w: WorkClock = { since: "", ms: 0 };
  for (const e of events) {
    if (e.type === "In Process" || e.type === "Reopened") w = startClock(w, e.createdAt);
    else if (e.type === "Resolved") w = stopClock(w, e.createdAt);
  }
  return w;
}

/** "2 days 5 hours". Always both parts, so a list sorts by time. */
export function workedLabel(w: WorkClock, now: string): string {
  const hours = Math.floor(workedMs(w, now) / 3_600_000);
  const [d, h] = [Math.floor(hours / 24), hours % 24];
  return `${d} day${d === 1 ? "" : "s"} ${h} hour${h === 1 ? "" : "s"}`;
}

export const MAX_SUBJECT = 120;
export const MAX_DESCRIPTION = 2000;
export const MAX_MESSAGE = 1000;
export const MAX_COMPLAINT_FILES = 5;

/** A central complaint is for Super Admin only, on every screen, export, file and count. */
export const canSeeComplaint = (user: SessionUser, c: Pick<Complaint, "central">) => user.role === "SUPER_ADMIN" || !c.central;

/** Manpower Issue always goes to Super Admin (the id stays the same if the group is renamed). */
export const CENTRAL_GROUP_ID = "manpower";

/** Wrong lookups on the public page before it is blocked for a while. */
export const COMPLAINT_GUARD = { perSubject: 6, perNetwork: 40, minutes: 15 } as const;

// ---------------------------------------------------------------------------
// What the public page receives (nothing else is ever sent to a customer)
// ---------------------------------------------------------------------------

export interface PortalVehicle {
  customerName: string;
  mobile: string;
  registrationNo: string;
  frameNo: string;
  model: string;
}

export interface PortalOptions {
  dealers: { id: string; name: string; branches: { id: string; name: string }[] }[];
  groups: { id: string; name: string; types: { id: string; name: string; department: string }[] }[];
}

export interface PortalTicket {
  ticketNo: string;
  status: ComplaintStatus;
  createdAt: string;
  customerName: string;
  registrationNo: string;
  frameNo: string;
  model: string;
  dealerName: string;
  branchName: string;
  groupName: string;
  typeName: string;
  subject: string;
  description: string;
  files: string[];
  resolvedByName: string;
  resolution: string;
  rating: number;
  satisfaction: string;
  feedback: string;
  events: { type: string; text: string; at: string }[];
}
