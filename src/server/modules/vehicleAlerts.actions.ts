"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { isValidDate, todayIST } from "@/lib/dates";
import { roleLabel } from "@/lib/permissions";
import { EMPLOYEE_DEPARTMENTS, type EmployeeDepartment, type VehicleAlert } from "@/lib/types";
import { canBulkCloseAlerts, canCloseAlert, canSetAlertReminders, MAX_ISSUE, parseDays } from "@/lib/vehicleAlerts";
import { audit } from "@/server/audit";
import { assertModule } from "@/server/auth/dal";
import { fail, getOwned, guarded, RuleError } from "@/server/common";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";
import { addAlertEvent, alertEmployees, assignee, findAlertVehicle, notifyAlert, reminderConfig, saveReminderConfig, type AlertEmployee, type AlertVehicle } from "./vehicleAlerts";

const ENTITY = "customer vehicle alert";
const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const isDepartment = (v: string): v is EmployeeDepartment => (EMPLOYEE_DEPARTMENTS as readonly string[]).includes(v);
const scopeOf = (a: { dealerId: string; branchId: string }) => ({ dealerId: a.dealerId, branchId: a.branchId });

/** A reminder that is due on the same day is saved at once; a problem with it never undoes the save. */
async function remindNow(alertId: string) {
  try {
    const a = await getStore().get("vehicleAlerts", alertId);
    if (a?.targetDate) await notifyAlert(a, await reminderConfig(a.dealerId));
  } catch (e) {
    console.error("Alert reminder", e);
  }
}

export type AlertLookup = { error: string } | { vehicle: Pick<AlertVehicle, "frameNo" | "customerId" | "customerName" | "customerMobile" | "registrationNo" | "model" | "engineNo">; employees: AlertEmployee[] };

/** Create Alert: Frame No. -> customer and vehicle details (only vehicles the login may use). */
export async function lookupAlertVehicleAction(frameNo: string): Promise<AlertLookup> {
  const user = await assertModule("vehicleAlerts").catch(() => null);
  if (!user) return { error: "Your session has expired, or you do not have access. Please log in again." };
  const r = await findAlertVehicle(user, frameNo);
  if ("error" in r) return r;
  const { customerId, customerName, customerMobile, registrationNo, model, engineNo } = r.vehicle;
  return { vehicle: { frameNo: r.vehicle.frameNo, customerId, customerName, customerMobile, registrationNo, model, engineNo }, employees: await alertEmployees(user, r.vehicle.dealerId) };
}

/** Only the Frame No., issue, assignment and target date are read from the form: dealer, branch and creator come from the session. */
export async function createVehicleAlertAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("vehicleAlerts");
    const issue = text(formData, "issue");
    const department = text(formData, "department");
    const employeeId = text(formData, "employeeId");
    const targetDate = text(formData, "targetDate");
    const requestId = text(formData, "requestId");
    const errors: Record<string, string> = {};
    if (!issue) errors.issue = "Enter the pending issue.";
    else if (issue.length > MAX_ISSUE) errors.issue = `At most ${MAX_ISSUE} characters.`;
    if (!isDepartment(department)) errors.department = "Select the department.";
    if (!employeeId) errors.employeeId = "Select the employee.";
    if (targetDate && !isValidDate(targetDate)) errors.targetDate = "Enter a valid date.";
    else if (targetDate && targetDate < todayIST()) errors.targetDate = "Target date cannot be in the past.";
    if (!/^[A-Za-z0-9-]{20,60}$/.test(requestId)) return { error: "Reload the page and try again." };

    const found = await findAlertVehicle(user, text(formData, "frameNo"));
    if ("error" in found) return { ...fail({ ...errors, frameNo: found.error }), error: found.error };
    if (Object.keys(errors).length || !isDepartment(department)) return fail(errors);
    const v = found.vehicle;
    const employee = await assignee(user, v.dealerId, department, employeeId);
    const branch = await getStore().get("branches", v.branchId);

    const alertId = branchRecordId(v.branchId, "valert", requestId);
    const seriesId = `alertSeries_${v.branchId}`;
    await getStore().transaction(async (tx) => {
      id = "";
      if (await tx.get("vehicleAlerts", alertId)) {
        id = alertId; // the same form sent twice
        return;
      }
      const series = await tx.get("settings", seriesId);
      const serial = (series?.lastAlertSerial ?? 0) + 1;
      if (series) await tx.update("settings", seriesId, { lastAlertSerial: serial });
      else await tx.create("settings", { id: seriesId, lastAlertSerial: serial });
      const alert = await tx.create("vehicleAlerts", {
        id: alertId,
        ...v,
        alertNo: `ALT/${branch?.code ?? "BR"}/${String(serial).padStart(4, "0")}`,
        status: "Active",
        issue,
        department,
        employeeId: employee.id,
        employeeName: employee.name,
        targetDate,
        createdBy: user.username,
        createdByRole: roleLabel(user),
        loginDealerId: user.dealerId ?? "",
        loginDealerName: user.role === "SUPER_ADMIN" ? "Super Admin" : (user.dealerName ?? ""),
        loginBranchId: user.branchId ?? "",
        loginBranchName: user.branchName ?? "",
        resolutionRemarks: "",
        resolvedBy: "",
        resolvedAt: "",
        closedBy: "",
        closedAt: "",
        attachments: [],
      });
      await addAlertEvent(tx, alert, user, { type: "Created", text: issue, after: `${department} / ${employee.name}; target date ${targetDate || "not set"}` });
      await audit(user, "create", ENTITY, alert.id, `${alert.alertNo} for frame ${v.frameNo}: ${issue}`, scopeOf(v), tx);
      id = alert.id;
    });
    if (targetDate) await remindNow(id);
    return { ok: true };
  });
  if (result.ok && id) redirect(`/vehicle-alerts/${id}?saved=1`);
  return result;
}

async function activeAlert(user: Parameters<typeof getOwned>[0], id: string, tx: ReturnType<typeof getStore>): Promise<VehicleAlert> {
  const a = await getOwned(user, "vehicleAlerts", id, tx);
  if (a.status !== "Active") throw new RuleError(`This alert is already ${a.status}. It can no longer be changed.`);
  return a;
}

/** Assignment and target date; the earlier values stay in the history. */
export async function updateVehicleAlertAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("vehicleAlerts");
    const department = text(formData, "department");
    const employeeId = text(formData, "employeeId");
    const targetDate = text(formData, "targetDate");
    if (!isDepartment(department)) return fail({ department: "Select the department." });
    if (targetDate && !isValidDate(targetDate)) return fail({ targetDate: "Enter a valid date." });
    const before = await getOwned(user, "vehicleAlerts", id);
    const reassigned = employeeId !== before.employeeId || department !== before.department;
    // the current employee may have become inactive or moved: needed only when the assignment changes
    const employee = reassigned ? await assignee(user, before.dealerId, department, employeeId) : { id: before.employeeId, name: before.employeeName };
    if (targetDate && targetDate !== before.targetDate && targetDate < todayIST()) return fail({ targetDate: "Target date cannot be in the past." });
    let changed = false;
    await getStore().transaction(async (tx) => {
      const a = await activeAlert(user, id, tx);
      const from = `${a.department} / ${a.employeeName}`;
      const to = `${department} / ${employee.name}`;
      const moved = a.employeeId !== employee.id || a.department !== department;
      const dated = a.targetDate !== targetDate;
      changed = moved || dated;
      if (!changed) return;
      const now = await tx.update("vehicleAlerts", id, { department, employeeId: employee.id, employeeName: employee.name, targetDate });
      if (moved) await addAlertEvent(tx, now, user, { type: "Assignment changed", text: "", before: from, after: to });
      if (dated) await addAlertEvent(tx, now, user, { type: "Target date changed", text: "", before: a.targetDate, after: targetDate });
      await audit(user, "update", ENTITY, id, `${a.alertNo}: ${[moved && `assigned ${from} → ${to}`, dated && `target date ${a.targetDate || "—"} → ${targetDate || "—"}`].filter(Boolean).join("; ")}`, scopeOf(a), tx);
    });
    if (changed) await remindNow(id);
    return { ok: true, message: changed ? "Alert updated. The earlier values are kept in the history." : "No changes to save." };
  });
  return result;
}

/** A manual follow-up note in the history (the alert stays Active). */
export async function addAlertNoteAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("vehicleAlerts");
    const note = text(formData, "note").slice(0, 1000);
    if (!note) return fail({ note: "Enter the follow-up note." });
    await getStore().transaction(async (tx) => {
      const a = await activeAlert(user, id, tx);
      await addAlertEvent(tx, a, user, { type: "Follow-up note", text: note });
    });
    return { ok: true, message: "Follow-up note added." };
  });
}

export async function resolveVehicleAlertAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("vehicleAlerts");
    const remarks = text(formData, "remarks").slice(0, 2000);
    if (!remarks) return fail({ remarks: "Enter the resolution remarks." });
    await getStore().transaction(async (tx) => {
      const a = await activeAlert(user, id, tx);
      const files = a.attachments ?? [];
      if (!files.length) throw new RuleError("Attach at least one proof file before resolving the alert.");
      await tx.update("vehicleAlerts", id, { status: "Resolved", resolutionRemarks: remarks, resolvedBy: user.username, resolvedAt: new Date().toISOString() });
      await addAlertEvent(tx, a, user, { type: "Resolved", text: remarks, proof: files.map((f) => ({ id: f.id, name: f.name })) });
      await audit(user, "status", ENTITY, id, `${a.alertNo}: Active → Resolved (${files.length} proof file(s))`, scopeOf(a), tx);
    });
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicle-alerts/${id}?saved=resolved`);
  return result;
}

/** Closes Resolved alerts; nothing is closed when one of them cannot be. */
async function closeAlerts(ids: string[], bulk: boolean): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("vehicleAlerts");
    // checked here as well as in the page: a direct request is refused too
    if (!(bulk ? canBulkCloseAlerts(user) : canCloseAlert(user))) {
      throw new RuleError(user.role === "SUPER_ADMIN" ? "Super Admin cannot close alerts." : bulk ? "Only the dealer's Admin login can close alerts together." : "Only the Admin login of the branch or dealer can close alerts.");
    }
    const unique = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === "string" && x))];
    if (!unique.length) return { error: "Select at least one alert." };
    if (unique.length > 100) return { error: "Select at most 100 alerts at a time." };
    await getStore().transaction(async (tx) => {
      const found = await tx.getMany("vehicleAlerts", unique);
      const visible = unique.map((x) => found.get(x)).filter((a): a is VehicleAlert => !!a && userCanSee(user, a));
      const wrong = visible.filter((a) => a.status !== "Resolved").map((a) => `${a.alertNo} is ${a.status}`);
      const hidden = unique.length - visible.length;
      if (hidden) wrong.push(`${hidden} selected record(s) not found or outside your access`);
      if (wrong.length) throw new RuleError(`Nothing was closed. Only Resolved alerts can be closed: ${wrong.join("; ")}.`);
      const closedAt = new Date().toISOString();
      for (const a of visible) {
        await tx.update("vehicleAlerts", a.id, { status: "Closed", closedBy: user.username, closedAt });
        await addAlertEvent(tx, a, user, { type: "Closed", text: bulk ? "Closed with Bulk Close" : "" });
        await audit(user, "status", ENTITY, a.id, `${a.alertNo}: Resolved → Closed${bulk ? " (bulk close)" : ""}`, scopeOf(a), tx);
      }
    });
    return { ok: true, message: unique.length === 1 ? "Alert closed. It is now in Closed Alert History." : `${unique.length} alerts closed. They are now in Closed Alert History.` };
  });
}

export async function closeVehicleAlertAction(id: string): Promise<ActionState> {
  return closeAlerts([id], false);
}

export async function bulkCloseVehicleAlertsAction(ids: string[]): Promise<ActionState> {
  return closeAlerts(ids, true);
}

/** Reminder schedule, escalation interval and recipients of one dealer. */
export async function saveAlertRemindersAction(dealerInput: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("vehicleAlerts");
    if (!canSetAlertReminders(user)) throw new RuleError("Only the dealer's Admin login or Super Admin can change the reminder settings.");
    const dealerId = user.role === "SUPER_ADMIN" ? dealerInput : (user.dealerId ?? "");
    const store = getStore();
    if (!dealerId || !(await store.get("dealers", dealerId))) return { error: "Select a dealer." };
    const daysBefore = parseDays(text(formData, "daysBefore"));
    const whole = (k: string, min: number) => {
      const v = text(formData, k);
      return /^\d{1,3}$/.test(v) && Number(v) >= min ? Number(v) : null;
    };
    const escalateAfterDays = whole("escalateAfterDays", 1);
    const repeatEveryDays = whole("repeatEveryDays", 0);
    const errors: Record<string, string> = {};
    if (!daysBefore) errors.daysBefore = "Whole days separated by commas, e.g. 3, 1, 0.";
    if (escalateAfterDays === null) errors.escalateAfterDays = "Enter 1 or more days.";
    if (repeatEveryDays === null) errors.repeatEveryDays = "Enter 0 (only once) or more days.";
    if (!daysBefore || escalateAfterDays === null || repeatEveryDays === null) return fail(errors);
    const employees = new Map((await store.list("employees", { dealerId })).filter((e) => e.active).map((e) => [e.id, e.name]));
    const escalateEmployeeIds = [...new Set(["escalateEmployee1", "escalateEmployee2", "escalateEmployee3"].map((k) => text(formData, k)).filter((x) => employees.has(x)))];
    const cfg = {
      enabled: text(formData, "enabled") !== "No",
      daysBefore,
      escalateAfterDays,
      repeatEveryDays,
      escalateBranchAdmin: text(formData, "escalateBranchAdmin") === "Yes",
      escalateDealerAdmin: text(formData, "escalateDealerAdmin") === "Yes",
      escalateEmployeeIds,
    };
    if (cfg.enabled && !cfg.escalateBranchAdmin && !cfg.escalateDealerAdmin && !escalateEmployeeIds.length) return { error: "Choose at least one recipient for overdue alerts." };
    await saveReminderConfig(dealerId, cfg, user.username);
    await audit(
      user,
      "update",
      ENTITY,
      dealerId,
      `Reminder settings: ${cfg.enabled ? "on" : "off"}, ${daysBefore.join(", ") || "no"} day(s) before, escalation after ${escalateAfterDays} day(s), repeat every ${repeatEveryDays}; to ${[cfg.escalateBranchAdmin && "Branch Admin", cfg.escalateDealerAdmin && "Dealer Admin", ...escalateEmployeeIds.map((x) => employees.get(x))].filter(Boolean).join(", ")}`,
      { dealerId, branchId: "" },
    );
    return { ok: true, message: "Reminder settings saved. They apply from the next daily reminder." };
  });
}
