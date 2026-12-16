import "server-only";
import { createHash } from "node:crypto";
import { todayIST } from "@/lib/dates";
import { normalizeFrame } from "@/lib/format";
import { roleLabel, type SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import type { AlertReminderConfig, ServiceVehicle, Vehicle, VehicleAlert, VehicleAlertEvent, VehicleAlertStatus } from "@/lib/types";
import { DEFAULT_REMINDERS, dueState, noticesDue, type AlertView } from "@/lib/vehicleAlerts";
import { dateFilter, loadScoped, matches, RuleError, type SP } from "@/server/common";
import { nameMaps, userCanSee } from "@/server/scope";
import { getStore, type DataStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";
import { allBranchIds, vehiclesAnywhere } from "./vehicleChecks";

/**
 * Customer & Vehicle Alerts. Customers, vehicles, departments and employees
 * are the existing DMS records; nothing is copied into a new master.
 */

/**
 * The DMS keeps customers on the vehicle record, without a customer number. The
 * Customer ID is worked out from the dealer and the customer's mobile number, so
 * every vehicle of one customer (same mobile, same dealer) has the same ID and the
 * mobile itself is not readable from it.
 */
export function customerIdOf(dealerId: string, mobile: string, frameNo: string): string {
  const key = mobile ? `${dealerId}|m|${mobile}` : `${dealerId}|f|${frameNo}`;
  return `CUS-${createHash("sha256").update(key).digest("hex").slice(0, 10).toUpperCase()}`;
}

/** Vehicle and customer details an alert is linked to. */
export interface AlertVehicle {
  dealerId: string;
  branchId: string;
  vehicleId: string;
  vehicleSource: VehicleAlert["vehicleSource"];
  frameNo: string;
  customerId: string;
  customerName: string;
  customerMobile: string;
  registrationNo: string;
  model: string;
  engineNo: string;
}

export type AlertVehicleResult = { vehicle: AlertVehicle } | { error: string };

function fromMaster(v: Vehicle): AlertVehicle {
  const frameNo = normalizeFrame(v.chassisNo);
  return {
    dealerId: v.dealerId,
    branchId: v.branchId,
    vehicleId: v.id,
    vehicleSource: "vehicles",
    frameNo,
    customerId: customerIdOf(v.dealerId, v.mobileNo, frameNo),
    customerName: v.customerName,
    customerMobile: v.mobileNo,
    registrationNo: v.registrationNo ?? "",
    model: v.modelDescription,
    engineNo: v.engineNo,
  };
}

function fromTracker(v: ServiceVehicle): AlertVehicle {
  const frameNo = normalizeFrame(v.frameNo);
  return {
    dealerId: v.dealerId,
    branchId: v.branchId,
    vehicleId: v.id,
    vehicleSource: "serviceVehicles",
    frameNo,
    customerId: customerIdOf(v.dealerId, v.mobileNumber, frameNo),
    customerName: v.customerName,
    customerMobile: v.mobileNumber,
    registrationNo: v.registrationNo ?? "",
    model: v.partDesc,
    engineNo: v.engNo,
  };
}

/**
 * The vehicle an alert may be created for: Vehicle Master first, then the
 * Service Tracker (vehicles sold before the DMS), only inside the login's own
 * dealer / branch. Used for the live lookup and again when the alert is saved.
 */
export async function findAlertVehicle(user: SessionUser, frameInput: string): Promise<AlertVehicleResult> {
  const frameNo = normalizeFrame(String(frameInput ?? "")).slice(0, 30);
  if (!frameNo) return { error: "Enter the Frame No." };
  const store = getStore();
  const [master, tracker] = await Promise.all([
    vehiclesAnywhere(frameNo).then((l) => l.filter((v) => normalizeFrame(v.chassisNo) === frameNo)),
    allBranchIds().then(async (ids) => (await Promise.all(ids.map((branchId) => store.list("serviceVehicles", { branchId, frameNo })))).flat()),
  ]);
  if (!master.length && !tracker.length) return { error: "Vehicle Not Found. Check the Frame No.; an alert can be created only for a vehicle in the DMS." };

  const own = [...master.map(fromMaster), ...tracker.map(fromTracker)].filter((v) => userCanSee(user, v));
  if (!own.length) {
    const sameDealer = user.role === "BRANCH" && [...master, ...tracker].some((v) => v.dealerId === user.dealerId);
    return { error: `Access denied: this vehicle belongs to another ${sameDealer ? "branch" : "dealer"}. You can create alerts only for your own ${user.role === "BRANCH" ? "branch" : "dealer"}'s vehicles.` };
  }
  const withCustomer = own.filter((v) => v.customerName);
  if (!withCustomer.length) return { error: "This vehicle has no customer yet (in stock, or sold to another dealer). An alert needs the customer: save the RTO update first." };
  if (new Set(withCustomer.map((v) => v.dealerId)).size > 1) return { error: "This Frame No. is in the records of more than one dealer, so the customer is not clear. Correct the vehicle records first." };
  return { vehicle: withCustomer[0] };
}

/** Today's registration number of each alert's vehicle (it may have changed since the alert was created). */
export async function currentRegNos(alerts: VehicleAlert[]): Promise<Map<string, string>> {
  const store = getStore();
  const ids = (source: VehicleAlert["vehicleSource"]) => alerts.filter((a) => a.vehicleSource === source).map((a) => a.vehicleId);
  const [master, tracker] = await Promise.all([
    ids("vehicles").length ? store.getMany("vehicles", ids("vehicles")) : new Map<string, Vehicle>(),
    ids("serviceVehicles").length ? store.getMany("serviceVehicles", ids("serviceVehicles")) : new Map<string, ServiceVehicle>(),
  ]);
  return new Map(alerts.map((a) => [a.id, (a.vehicleSource === "vehicles" ? master : tracker).get(a.vehicleId)?.registrationNo || a.registrationNo]));
}

type EventInput = Pick<VehicleAlertEvent, "type" | "text"> & Partial<Omit<VehicleAlertEvent, "createdAt" | "updatedAt" | "dealerId" | "branchId">>;

/** Adds one entry to an alert's history (there is no update or delete of history). */
export async function addAlertEvent(tx: DataStore, a: VehicleAlert, by: SessionUser | null, e: EventInput): Promise<void> {
  const vehicle = await tx.get(a.vehicleSource, a.vehicleId);
  await tx.create("vehicleAlertEvents", {
    dealerId: a.dealerId,
    branchId: a.branchId,
    alertId: a.id,
    alertNo: a.alertNo,
    customerId: a.customerId,
    frameNo: a.frameNo,
    registrationNo: vehicle?.registrationNo || a.registrationNo,
    by: by?.username ?? "DMS",
    byRole: by ? roleLabel(by) : "Automatic",
    ...e,
  });
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

const IDENTITY: Column[] = [
  { key: "alertNo", label: "Alert no.", link: true },
  { key: "issue", label: "Pending issue", wrap: true },
  { key: "customerName", label: "Customer" },
  { key: "customerId", label: "Customer ID", type: "mono" },
  { key: "frameNo", label: "Frame no.", type: "mono" },
  { key: "registrationNo", label: "Registration no." },
  { key: "model", label: "Model" },
  { key: "assigned", label: "Assigned to" },
];
const WHERE: Column[] = [
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

export const alertColumns: Record<AlertView, Column[]> = {
  active: [
    ...IDENTITY.slice(0, 1),
    { key: "due", label: "Due", type: "badge" },
    ...IDENTITY.slice(1),
    { key: "targetDate", label: "Target date", type: "date" },
    { key: "createdAt", label: "Created", type: "timestamp" },
    { key: "createdBy", label: "Created by" },
    ...WHERE,
  ],
  resolved: [
    ...IDENTITY,
    { key: "resolutionRemarks", label: "Resolution remarks", wrap: true },
    { key: "proof", label: "Proof", type: "files", screenOnly: true },
    { key: "resolvedBy", label: "Resolved by" },
    { key: "resolvedAt", label: "Resolved on", type: "timestamp" },
    ...WHERE,
  ],
  closed: [
    ...IDENTITY,
    { key: "resolutionRemarks", label: "Resolution remarks", wrap: true },
    { key: "proof", label: "Proof", type: "files", screenOnly: true },
    { key: "resolvedBy", label: "Resolved by" },
    { key: "resolvedAt", label: "Resolved on", type: "timestamp" },
    { key: "closedBy", label: "Closed by" },
    { key: "closedAt", label: "Closed on", type: "timestamp" },
    ...WHERE,
  ],
};

const STATUS: Record<AlertView, VehicleAlertStatus> = { active: "Active", resolved: "Resolved", closed: "Closed" };

export const alertView = (sp: SP): AlertView => (sp.view === "resolved" || sp.view === "closed" ? sp.view : "active");

/** Opens a proof file after checking the user's access to the alert. */
export const proofHref = (alertId: string, fileId: string) => `/api/attachments/vehicleAlerts/${alertId}/${fileId}`;

export async function listVehicleAlerts(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const view = alertView(sp);
  const today = todayIST();
  const [active, resolved, names] = await Promise.all([loadScoped(user, "vehicleAlerts", sp, { status: "Active" }), loadScoped(user, "vehicleAlerts", sp, { status: "Resolved" }), nameMaps()]);
  const all = view === "active" ? active.rows : view === "resolved" ? resolved.rows : (await loadScoped(user, "vehicleAlerts", sp, { status: STATUS.closed })).rows;
  const reg = await currentRegNos(all);
  const when = (a: VehicleAlert) => (view === "active" ? a.createdAt : view === "resolved" ? a.resolvedAt : a.closedAt);
  const list = all
    .filter((a) => !sp.department || a.department === sp.department)
    .filter((a) => !sp.due || dueState(a, today) === sp.due)
    .filter((a) => dateFilter(sp, todayIST(new Date(when(a)))))
    .filter((a) => matches(sp.q, a.alertNo, a.issue, a.customerName, a.customerId, a.frameNo, a.registrationNo, reg.get(a.id), a.employeeName))
    .sort((a, b) => when(b).localeCompare(when(a)));
  const late = active.rows.filter((a) => dueState(a, today) === "Overdue").length;
  const dueToday = active.rows.filter((a) => dueState(a, today) === "Due today").length;
  return {
    rows: list.map((a) => ({
      id: a.id,
      href: `/vehicle-alerts/${a.id}`,
      alertNo: a.alertNo,
      due: dueState(a, today),
      issue: a.issue,
      customerName: a.customerName,
      customerId: a.customerId,
      frameNo: a.frameNo,
      registrationNo: reg.get(a.id) ?? "",
      model: a.model,
      assigned: `${a.department} / ${a.employeeName}`,
      targetDate: a.targetDate,
      createdAt: a.createdAt,
      createdBy: a.createdBy,
      resolutionRemarks: a.resolutionRemarks,
      proof: (a.attachments ?? []).map((f) => `${f.name.replace(/[|\n]/g, " ")}|${proofHref(a.id, f.id)}`).join("\n"),
      resolvedBy: a.resolvedBy,
      resolvedAt: a.resolvedAt,
      closedBy: a.closedBy,
      closedAt: a.closedAt,
      branch: names.branch.get(a.branchId) ?? "—",
      dealer: names.dealer.get(a.dealerId) ?? "—",
    })),
    stats: [
      { label: "Active alerts", value: String(active.rows.length), tone: "blue", href: "/vehicle-alerts" },
      { label: "Overdue", value: String(late), tone: "red", href: "/vehicle-alerts?due=Overdue" },
      { label: "Due today", value: String(dueToday), tone: "orange", href: "/vehicle-alerts?due=Due+today" },
      { label: "Resolved, not closed", value: String(resolved.rows.length), tone: "green", href: "/vehicle-alerts?view=resolved" },
    ],
  };
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

const byTime = (a: VehicleAlertEvent, b: VehicleAlertEvent) => a.createdAt.localeCompare(b.createdAt);

/** Full history of one alert, oldest first. */
export async function alertEvents(a: VehicleAlert): Promise<VehicleAlertEvent[]> {
  return (await getStore().list("vehicleAlertEvents", { dealerId: a.dealerId, branchId: a.branchId, alertId: a.id })).sort(byTime);
}

export interface VehicleHistory {
  frameNo: string;
  registrationNo: string;
  model: string;
  customers: { id: string; name: string }[];
  alerts: { alert: VehicleAlert; events: VehicleAlertEvent[] }[];
}

/** Every alert of a Frame No., or of a Customer ID (all vehicles, kept apart by frame), with its full history. */
export async function alertHistory(user: SessionUser, by: { frameNo: string } | { customerId: string }): Promise<VehicleHistory[]> {
  const { rows } = await loadScoped(user, "vehicleAlerts", {}, by);
  const [reg, events] = await Promise.all([currentRegNos(rows), Promise.all(rows.map(alertEvents))]);
  const groups = new Map<string, VehicleHistory>();
  rows
    .map((alert, i) => ({ alert, events: events[i] }))
    .sort((a, b) => b.alert.createdAt.localeCompare(a.alert.createdAt))
    .forEach((x) => {
      const a = x.alert;
      const g = groups.get(a.frameNo) ?? { frameNo: a.frameNo, registrationNo: reg.get(a.id) ?? "", model: a.model, customers: [], alerts: [] };
      if (!g.customers.some((c) => c.id === a.customerId)) g.customers.push({ id: a.customerId, name: a.customerName });
      g.alerts.push(x);
      groups.set(a.frameNo, g);
    });
  return [...groups.values()];
}

// ---------------------------------------------------------------------------
// Reminders & escalation (inside the DMS; no email, SMS or other service)
// ---------------------------------------------------------------------------

const remindersId = (dealerId: string) => `alertReminders_${dealerId}`;
const runId = (dealerId: string) => `alertRun_${dealerId}`;

export async function reminderConfig(dealerId: string): Promise<AlertReminderConfig> {
  return { ...DEFAULT_REMINDERS, ...(await getStore().get("settings", remindersId(dealerId)))?.alertReminders };
}

export async function saveReminderConfig(dealerId: string, cfg: AlertReminderConfig, by: string): Promise<void> {
  const store = getStore();
  const id = remindersId(dealerId);
  if (await store.get("settings", id)) await store.update("settings", id, { alertReminders: cfg, updatedBy: by });
  else await store.create("settings", { id, alertReminders: cfg, updatedBy: by });
}

/** Saves today's notices of one alert to the notification log. The same notice is never saved twice. */
export async function notifyAlert(alert: VehicleAlert, cfg: AlertReminderConfig, today = todayIST()): Promise<number> {
  const due = noticesDue(alert, cfg, today);
  if (!due.length) return 0;
  const store = getStore();
  const [names, extra] = await Promise.all([nameMaps(), cfg.escalateEmployeeIds.length && due.some((d) => d.kind === "Escalation") ? store.getMany("employees", cfg.escalateEmployeeIds) : null]);
  const notices = due.flatMap((d) => {
    const to =
      d.kind === "Reminder"
        ? [{ id: alert.employeeId, name: alert.employeeName }]
        : [
            ...(cfg.escalateBranchAdmin ? [{ id: `branch:${alert.branchId}`, name: `Branch Admin, ${names.branch.get(alert.branchId) ?? ""}` }] : []),
            ...(cfg.escalateDealerAdmin ? [{ id: `dealer:${alert.dealerId}`, name: `Dealer Admin, ${names.dealer.get(alert.dealerId) ?? ""}` }] : []),
            ...[...(extra?.values() ?? [])].filter((e) => e.active && e.dealerId === alert.dealerId).map((e) => ({ id: e.id, name: e.name })),
          ];
    return to.map((r) => ({ ...d, recipientId: r.id, recipient: r.name, id: branchRecordId(alert.branchId, "alntf", `${alert.id}|${d.kind}|${d.cycle}|${r.id}`) }));
  });
  return store.transaction(async (tx) => {
    const current = await tx.get("vehicleAlerts", alert.id);
    if (current?.status !== "Active" || current.targetDate !== alert.targetDate) return 0;
    const sent = await tx.getMany("vehicleAlertEvents", notices.map((n) => n.id));
    const fresh = notices.filter((n) => !sent.has(n.id));
    for (const n of fresh) await addAlertEvent(tx, current, null, { id: n.id, type: n.kind, text: n.text, recipientId: n.recipientId, recipient: n.recipient, delivery: "Shown in the DMS" });
    return fresh.length;
  });
}

/**
 * Works out the day's reminders of a dealer. There is no timer on the server:
 * the first page opened by any login or employee of the dealer each day starts it.
 */
export async function runAlertReminders(dealerId: string, today = todayIST()): Promise<void> {
  const store = getStore();
  const id = runId(dealerId);
  const run = await store.get("settings", id);
  if (run?.lastAlertRun === today) return;
  const [cfg, active] = await Promise.all([reminderConfig(dealerId), store.list("vehicleAlerts", { dealerId, status: "Active" })]);
  for (const a of active) if (a.targetDate) await notifyAlert(a, cfg, today);
  if (run) await store.update("settings", id, { lastAlertRun: today });
  else await store.create("settings", { id, lastAlertRun: today }).catch(() => undefined); // created by another page meanwhile
}

/** For page layouts: never lets a reminder problem reach the page. */
export async function runAlertRemindersQuietly(dealerId: string | null): Promise<void> {
  if (!dealerId) return;
  try {
    await runAlertReminders(dealerId);
  } catch (e) {
    console.error("Alert reminders", e);
  }
}

export const notificationColumns: Column[] = [
  { key: "at", label: "Time", type: "timestamp" },
  { key: "type", label: "Type" },
  { key: "alertNo", label: "Alert no.", link: true },
  { key: "text", label: "Notification", wrap: true },
  { key: "recipient", label: "Recipient" },
  { key: "frameNo", label: "Frame no.", type: "mono" },
  { key: "delivery", label: "Result" },
  { key: "branch", label: "Branch" },
];

/** The notification log (reminders and escalations) of the user's dealer / branch, newest first. */
export async function listNotifications(user: SessionUser, sp: SP): Promise<Row[]> {
  const [r, e, names] = await Promise.all([loadScoped(user, "vehicleAlertEvents", sp, { type: "Reminder" }), loadScoped(user, "vehicleAlertEvents", sp, { type: "Escalation" }), nameMaps()]);
  return [...r.rows, ...e.rows]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((x) => ({
      id: x.id,
      href: `/vehicle-alerts/${x.alertId}`,
      at: x.createdAt,
      type: x.type,
      alertNo: x.alertNo,
      text: x.text,
      recipient: x.recipient ?? "",
      frameNo: x.frameNo,
      delivery: x.delivery ?? "",
      branch: names.branch.get(x.branchId) ?? "—",
    }));
}

// ---------------------------------------------------------------------------
// Employees an alert can be assigned to
// ---------------------------------------------------------------------------

export interface AlertEmployee {
  id: string;
  name: string;
  /** "" when the employee record has no department: offered under every department */
  department: string;
}

/** Active employees of the vehicle's dealer that the login may see (a branch login: its own branch). */
export async function alertEmployees(user: SessionUser, dealerId: string): Promise<AlertEmployee[]> {
  const [list, names] = await Promise.all([getStore().list("employees", user.role === "BRANCH" ? { dealerId, branchId: user.branchId ?? "" } : { dealerId }), nameMaps()]);
  return list
    .filter((e) => e.active && userCanSee(user, e))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => ({ id: e.id, name: `${e.name} (${e.employeeCode}${user.role === "BRANCH" ? "" : `, ${names.branch.get(e.branchId) ?? ""}`})`, department: e.department ?? "" }));
}

/** The chosen employee, checked again on the server. */
export async function assignee(user: SessionUser, dealerId: string, department: string, employeeId: string) {
  const e = employeeId ? await getStore().get("employees", employeeId) : null;
  if (!e || !e.active || e.dealerId !== dealerId || !userCanSee(user, e)) throw new RuleError("Select an active employee.");
  if (e.department && e.department !== department) throw new RuleError(`${e.name} is not in the ${department} department.`);
  return e;
}
