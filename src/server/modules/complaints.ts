import "server-only";
import { canSeeComplaint, clockFromEvents, COMPLAINT_STATUSES, DEFAULT_COMPLAINT_GROUPS, employeeFits, SATISFACTION, stars, workedLabel } from "@/lib/complaints";
import { todayIST } from "@/lib/dates";
import { roleLabel, type SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import type { Complaint, ComplaintEvent, ComplaintGroup, WorkClock } from "@/lib/types";
import { dateFilter, getOwned, loadScoped, matches, RuleError, type SP } from "@/server/common";
import { nameMaps, userCanSee } from "@/server/scope";
import { getStore, type DataStore } from "@/server/store";

/**
 * Customer complaints. The customer, vehicle, dealer, branch and employee are
 * the existing DMS records; only the complaint and its history are new.
 */

export const MASTERS_ID = "complaintMasters";

/** The global groups and types (one list for the whole DMS). */
export async function complaintMasters(store: DataStore = getStore()): Promise<ComplaintGroup[]> {
  return (await store.get("settings", MASTERS_ID))?.complaintGroups ?? DEFAULT_COMPLAINT_GROUPS;
}

/** Audit entity: a central complaint must not show up in a dealer's activity feed. */
export const complaintEntity = (c: Pick<Complaint, "central">) => (c.central ? "central complaint" : "customer complaint");

type EventInput = Pick<ComplaintEvent, "type" | "visibility" | "text"> & Partial<Pick<ComplaintEvent, "before" | "after" | "employeeId" | "rating">>;

/** Adds one history entry (entries are never changed or deleted). `by` null = the customer. */
export async function addComplaintEvent(tx: DataStore, c: Complaint, by: SessionUser | null, e: EventInput): Promise<void> {
  await tx.create("complaintEvents", {
    dealerId: c.dealerId,
    branchId: c.branchId,
    ticketId: c.id,
    ticketNo: c.ticketNo,
    by: by?.username ?? "Customer",
    byName: by?.displayName ?? c.customerName,
    byRole: by ? roleLabel(by) : "Customer",
    ...e,
  });
}

/** Working time of a complaint; null = not started. */
export async function workClock(c: Complaint, store: DataStore = getStore()): Promise<WorkClock | null> {
  if (c.status === "Open") return null;
  return c.work ?? clockFromEvents(await complaintEvents(c, store));
}

export async function complaintEvents(c: Complaint, store: DataStore = getStore()): Promise<ComplaintEvent[]> {
  return (await store.list("complaintEvents", { ticketId: c.id })).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** A complaint the login may change: inside its dealer / branch, and never a central one for a dealer. */
export async function ownedComplaint(user: SessionUser, id: string, tx: DataStore = getStore()): Promise<Complaint> {
  const c = await getOwned(user, "complaints", id, tx);
  if (!canSeeComplaint(user, c)) throw new RuleError("Record not found, or you do not have access to it.");
  return c;
}

export async function visibleComplaints(user: SessionUser, sp: SP): Promise<Complaint[]> {
  return (await loadScoped(user, "complaints", sp)).rows.filter((c) => canSeeComplaint(user, c));
}

const isPending = (c: Complaint) => c.status === "Open" || c.status === "In Process";

/** Complaints still waiting for the dealer (dashboard, follow-ups). */
export async function pendingComplaints(user: SessionUser, sp: SP): Promise<Complaint[]> {
  return (await visibleComplaints(user, sp)).filter(isPending);
}

function filtered(list: Complaint[], sp: SP): Complaint[] {
  return list
    .filter((c) => !sp.group || c.groupId === sp.group)
    .filter((c) => !sp.type || c.typeId === sp.type)
    .filter((c) => !sp.department || c.department === sp.department)
    .filter((c) => !sp.employee || c.assignedId === sp.employee || c.resolvedById === sp.employee)
    .filter((c) => dateFilter(sp, todayIST(new Date(c.createdAt))));
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

export const complaintColumns: Column[] = [
  { key: "ticketNo", label: "Complaint no.", link: true },
  { key: "createdAt", label: "Created", type: "timestamp" },
  { key: "status", label: "Status", type: "badge" },
  { key: "customerName", label: "Customer" },
  { key: "customerMobile", label: "Mobile" },
  { key: "registrationNo", label: "Registration no." },
  { key: "frameNo", label: "Frame no.", type: "mono" },
  { key: "category", label: "Group / type" },
  { key: "subject", label: "Subject", wrap: true },
  { key: "worked", label: "Time taken" },
  { key: "department", label: "Department" },
  { key: "assignedName", label: "Assigned to" },
  { key: "repeat", label: "Repeat" },
  { key: "rating", label: "Rating" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "customerId", label: "Customer ID", exportOnly: true },
  { key: "model", label: "Model", exportOnly: true },
  { key: "description", label: "Description", exportOnly: true },
  { key: "resolvedByName", label: "Resolved by", exportOnly: true },
  { key: "resolvedAt", label: "Resolved on", type: "timestamp", exportOnly: true },
  { key: "resolutionRemarks", label: "Resolution remarks", exportOnly: true },
  { key: "reopenCount", label: "Times reopened", type: "number", exportOnly: true },
  { key: "satisfaction", label: "Satisfaction", exportOnly: true },
  { key: "feedback", label: "Feedback", exportOnly: true },
  { key: "closedAt", label: "Closed on", type: "timestamp", exportOnly: true },
];

type Names = Awaited<ReturnType<typeof nameMaps>>;

function toRow(c: Complaint, names: Names): Row {
  return {
    id: c.id,
    href: `/complaints/${c.id}`,
    ticketNo: c.ticketNo,
    createdAt: c.createdAt,
    status: c.status,
    customerName: c.customerName,
    customerMobile: c.customerMobile,
    customerId: c.customerId,
    registrationNo: c.registrationNo,
    frameNo: c.frameNo,
    model: c.model,
    category: `${c.groupName} / ${c.typeName}`,
    subject: c.subject,
    description: c.description,
    department: c.department,
    assignedName: c.assignedName,
    repeat: c.repeatOf.length ? `Yes (${c.repeatOf.map((r) => r.ticketNo).join(", ")})` : "No",
    rating: c.rating ? `${c.rating} ${stars(c.rating)}` : "",
    resolvedByName: c.resolvedByName,
    resolvedAt: c.resolvedAt,
    resolutionRemarks: c.resolutionRemarks,
    reopenCount: c.reopenCount,
    satisfaction: c.satisfaction,
    feedback: c.feedback,
    closedAt: c.closedAt,
    branch: names.branch.get(c.branchId) ?? c.branchName,
    dealer: names.dealer.get(c.dealerId) ?? c.dealerName,
  };
}

export async function listComplaints(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [all, names] = await Promise.all([visibleComplaints(user, sp), nameMaps()]);
  const list = filtered(all, sp)
    .filter((c) => !sp.status || c.status === sp.status)
    .filter((c) => !sp.repeat || (sp.repeat === "Yes") === c.repeatOf.length > 0)
    .filter((c) => matches(sp.q, c.ticketNo, c.customerName, c.customerMobile, c.customerId, c.registrationNo, c.frameNo, c.subject, c.assignedName))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const now = new Date().toISOString();
  const worked = await Promise.all(
    list.map(async (c) => {
      const w = await workClock(c);
      return w ? workedLabel(w, now) : "";
    }),
  );
  const tone = { Open: "red", "In Process": "orange", Resolved: "green", Closed: "gray" } as const;
  return {
    rows: list.map((c, i) => ({ ...toRow(c, names), worked: worked[i] })),
    stats: [
      ...COMPLAINT_STATUSES.map(
        (s): Stat => ({ label: s === "Resolved" ? "Resolved, customer to confirm" : s, value: String(all.filter((c) => c.status === s).length), tone: tone[s], href: `/complaints?status=${encodeURIComponent(s)}` }),
      ),
      { label: "Repeat complaints", value: String(all.filter((c) => c.repeatOf.length).length), tone: "purple", href: "/complaints?repeat=Yes" },
    ],
  };
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

export interface PreviousComplaint {
  ticketNo: string;
  createdAt: string;
  status: string;
  /** "" when the earlier complaint is outside the login's dealer / branch */
  href: string;
}

/** Earlier complaints of the same frame, group and type, with their status today. */
export async function previousComplaints(user: SessionUser, c: Complaint): Promise<PreviousComplaint[]> {
  if (!c.repeatOf.length) return [];
  const found = await getStore().getMany("complaints", c.repeatOf.map((r) => r.id));
  return c.repeatOf.map((r) => {
    const p = found.get(r.id);
    return { ticketNo: r.ticketNo, createdAt: r.createdAt, status: p?.status ?? "", href: p && userCanSee(user, p) && canSeeComplaint(user, p) ? `/complaints/${p.id}` : "" };
  });
}

export interface ComplaintEmployee {
  id: string;
  /** "Name (CODE, Branch)" */
  label: string;
}

/**
 * Employees a complaint may be given to: active Employee Master records of the
 * complaint's dealer that the login may see, of the complaint's department.
 */
export async function complaintEmployees(user: SessionUser, c: Complaint): Promise<ComplaintEmployee[]> {
  const [list, names] = await Promise.all([getStore().list("employees", user.role === "BRANCH" ? { dealerId: c.dealerId, branchId: c.branchId } : { dealerId: c.dealerId }), nameMaps()]);
  return list
    .filter((e) => e.active && userCanSee(user, e) && employeeFits(c.department, e.department))
    .sort((a, b) => Number(b.branchId === c.branchId) - Number(a.branchId === c.branchId) || a.name.localeCompare(b.name))
    .map((e) => ({ id: e.id, label: `${e.name} (${e.employeeCode}${user.role === "BRANCH" ? "" : `, ${names.branch.get(e.branchId) ?? ""}`})` }));
}

/** The chosen employee, checked again on the server. */
export async function complaintEmployee(user: SessionUser, c: Complaint, employeeId: string) {
  const e = employeeId ? await getStore().get("employees", employeeId) : null;
  if (!e || !e.active || e.dealerId !== c.dealerId || !userCanSee(user, e)) throw new RuleError("Select an active employee from the Employee Master.");
  if (!employeeFits(c.department, e.department)) throw new RuleError(`${e.name} is not in the ${c.department} department.`);
  return e;
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

const RATING_COLUMNS: Column[] = [
  { key: "ratings", label: "Ratings", type: "number" },
  { key: "average", label: "Average", type: "number" },
  ...[5, 4, 3, 2, 1].map((n): Column => ({ key: `r${n}`, label: `${n}★ ${SATISFACTION[n]}`, type: "number" })),
];

export const complaintEmployeeColumns: Column[] = [
  { key: "name", label: "Employee" },
  { key: "assigned", label: "Assigned", type: "number" },
  { key: "workload", label: "Open workload", type: "number" },
  { key: "resolved", label: "Resolved", type: "number" },
  ...RATING_COLUMNS,
];

export const complaintSummaryColumns = (label: string): Column[] => [
  { key: "name", label },
  { key: "total", label: "Total", type: "number", total: true },
  ...COMPLAINT_STATUSES.map((s): Column => ({ key: s, label: s, type: "number", total: true })),
  { key: "repeats", label: "Repeat", type: "number", total: true },
  { key: "reopened", label: "Reopened", type: "number", total: true },
  RATING_COLUMNS[0],
  RATING_COLUMNS[1],
];

export const complaintRatingColumns: Column[] = [
  { key: "ticketNo", label: "Complaint no.", link: true },
  { key: "closedAt", label: "Closed on", type: "timestamp" },
  { key: "resolvedByName", label: "Resolved by" },
  { key: "department", label: "Department" },
  { key: "category", label: "Group / type" },
  { key: "rating", label: "Rating" },
  { key: "satisfaction", label: "Satisfaction" },
  { key: "feedback", label: "Feedback", wrap: true },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer" },
];

/** Count, average and 1-5 split; complaints without a rating are never part of an average. */
function ratingStats(list: Complaint[]): Record<string, number | null> {
  const rated = list.filter((c) => c.rating > 0);
  return {
    ratings: rated.length,
    average: rated.length ? Math.round((rated.reduce((s, c) => s + c.rating, 0) / rated.length) * 100) / 100 : null,
    ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`r${n}`, rated.filter((c) => c.rating === n).length])),
  };
}

function summary(list: Complaint[], keyOf: (c: Complaint) => [string, string]): Row[] {
  const groups = new Map<string, { name: string; list: Complaint[] }>();
  for (const c of list) {
    const [id, name] = keyOf(c);
    const g = groups.get(id) ?? { name, list: [] };
    g.list.push(c);
    groups.set(id, g);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].list.length - a[1].list.length || a[1].name.localeCompare(b[1].name))
    .map(([id, g]) => ({
      id,
      name: g.name,
      total: g.list.length,
      ...Object.fromEntries(COMPLAINT_STATUSES.map((s) => [s, g.list.filter((c) => c.status === s).length])),
      repeats: g.list.filter((c) => c.repeatOf.length).length,
      reopened: g.list.filter((c) => c.reopenCount > 0).length,
      ...ratingStats(g.list),
    }));
}

export async function complaintReport(user: SessionUser, sp: SP) {
  const [all, names] = await Promise.all([visibleComplaints(user, sp), nameMaps()]);
  const list = filtered(all, sp);
  const people = new Map<string, string>();
  for (const c of all) {
    if (c.assignedId) people.set(c.assignedId, c.assignedName);
    if (c.resolvedById) people.set(c.resolvedById, c.resolvedByName);
  }
  const employees: Row[] = [...people.entries()]
    .filter(([id]) => !sp.employee || id === sp.employee)
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, name]) => {
      const assigned = list.filter((c) => c.assignedId === id);
      const resolved = list.filter((c) => c.resolvedById === id);
      return { id, name, assigned: assigned.length, workload: assigned.filter(isPending).length, resolved: resolved.length, ...ratingStats(resolved) };
    })
    .filter((r) => r.assigned || r.resolved);
  return {
    employeeOptions: [...people.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    employees,
    groups: summary(list, (c) => [`${c.groupId}|${c.typeId}`, `${c.groupName} / ${c.typeName}`]),
    departments: summary(list, (c) => [c.department, c.department]),
    branches: summary(list, (c) => [c.branchId, `${names.dealer.get(c.dealerId) ?? c.dealerName} / ${names.branch.get(c.branchId) ?? c.branchName}`]),
    rated: list
      .filter((c) => c.rating > 0)
      .sort((a, b) => b.closedAt.localeCompare(a.closedAt))
      .map((c) => toRow(c, names)),
    total: list.length,
    pending: list.filter(isPending).length,
    rating: ratingStats(list),
  };
}
