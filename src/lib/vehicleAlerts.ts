/**
 * Customer & Vehicle Alert module: pure rules shared by the pages, the pop-up
 * and the server. An alert is a pending issue of one customer and one vehicle
 * (Frame No. is the vehicle key): Active -> Resolved -> Closed.
 */

import type { AlertGate } from "./action-state";
import { addDays, daysBetween, todayIST } from "./dates";
import type { SessionUser } from "./permissions";
import type { AlertReminderConfig, VehicleAlert } from "./types";

export const ALERT_VIEWS = ["active", "resolved", "closed"] as const;
export type AlertView = (typeof ALERT_VIEWS)[number];

export const MAX_ISSUE = 200;
export const MAX_REASON = 500;

export type DueState = "Overdue" | "Due today" | "Upcoming" | "No target date";

/** Overdue only after the target date has passed (IST) and only while Active. No target date = never overdue. */
export function dueState(a: Pick<VehicleAlert, "status" | "targetDate">, today = todayIST()): DueState | "" {
  if (a.status !== "Active") return "";
  if (!a.targetDate) return "No target date";
  return a.targetDate < today ? "Overdue" : a.targetDate === today ? "Due today" : "Upcoming";
}

/** Close: the Admin login of the branch (ADMIN) or of the dealer (DEALER_ADMIN). Never Super Admin. */
export const canCloseAlert = (u: SessionUser | null) => !!u && (u.role === "BRANCH" || u.role === "DEALER") && u.department === "ADMIN";

/** Bulk close: the dealer's Admin login only. */
export const canBulkCloseAlerts = (u: SessionUser | null) => !!u && u.role === "DEALER" && u.department === "ADMIN";

/** Reminder schedule and escalation recipients. */
export const canSetAlertReminders = (u: SessionUser | null) => !!u && (u.role === "SUPER_ADMIN" || (u.role === "DEALER" && u.department === "ADMIN"));

// ---------------------------------------------------------------------------
// Reminders & escalation
// ---------------------------------------------------------------------------

export const DEFAULT_REMINDERS: AlertReminderConfig = {
  enabled: true,
  daysBefore: [3, 1, 0],
  escalateAfterDays: 1,
  repeatEveryDays: 3,
  escalateBranchAdmin: true,
  escalateDealerAdmin: true,
  escalateEmployeeIds: [],
};

/** "3, 1, 0" -> [3, 1, 0]; null when it is not a list of whole days. */
export function parseDays(value: string): number[] | null {
  const parts = value.split(/[,\s]+/).filter(Boolean);
  if (parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 365)) return null;
  return [...new Set(parts.map(Number))].sort((a, b) => b - a).slice(0, 10);
}

export interface DueNotice {
  /** one notice per alert, cycle and recipient; the target date is part of it, so a new date starts again */
  cycle: string;
  kind: "Reminder" | "Escalation";
  text: string;
}

/** The notices an alert needs today. Nothing without a target date, or once it is Resolved / Closed. */
export function noticesDue(a: Pick<VehicleAlert, "status" | "targetDate">, cfg: AlertReminderConfig, today = todayIST()): DueNotice[] {
  if (!cfg.enabled || a.status !== "Active" || !a.targetDate) return [];
  const left = daysBetween(today, a.targetDate);
  if (left >= 0) {
    // the reminder whose day has come (also when nobody opened the DMS on that exact day)
    const reached = cfg.daysBefore.filter((d) => today >= addDays(a.targetDate, -d));
    if (!reached.length) return [];
    const d = Math.min(...reached);
    return [{ cycle: `${a.targetDate}|before${d}`, kind: "Reminder", text: left === 0 ? "Target date is today" : `Target date is in ${left} day${left === 1 ? "" : "s"}` }];
  }
  const late = -left;
  if (late < cfg.escalateAfterDays) return [];
  const n = cfg.repeatEveryDays > 0 ? Math.floor((late - cfg.escalateAfterDays) / cfg.repeatEveryDays) : 0;
  const text = `Overdue by ${late} day${late === 1 ? "" : "s"}`;
  return [
    { cycle: `${a.targetDate}|late${n}`, kind: "Reminder", text },
    { cycle: `${a.targetDate}|late${n}`, kind: "Escalation", text },
  ];
}

// ---------------------------------------------------------------------------
// Pop-up: the same form is sent again with the reason
// ---------------------------------------------------------------------------

export const GATE_FIELDS = { reason: "alertReason", submitId: "alertSubmitId", shown: "alertShown" } as const;

/** Copy of the submitted form with the reason entered in the alert pop-up. */
export function withAlertReason(form: FormData, gate: AlertGate, reason: string): FormData {
  const fd = new FormData();
  for (const [k, v] of form.entries()) fd.append(k, v);
  fd.set(GATE_FIELDS.reason, reason);
  fd.set(GATE_FIELDS.submitId, gate.submitId);
  fd.set(GATE_FIELDS.shown, gate.vehicles.flatMap((v) => v.alerts.map((a) => a.id)).join(","));
  return fd;
}
