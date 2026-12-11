"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { HHMM_RE, isoFromIST, minutesBetween, monthName } from "@/lib/attendance";
import { isValidDate, todayIST } from "@/lib/dates";
import type { SessionUser } from "@/lib/permissions";
import { ATTENDANCE_STATUSES, type AttendanceChange, type AttendanceStatus, type EmployeeAttendance } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { getOwned, guarded, RuleError } from "@/server/common";
import { getStore, type DataStore } from "@/server/store";
import { actorName, attendanceRecordId, salarySlipId, writeAttendanceAudit } from "./attendance";

/**
 * Manager side of attendance: manual entry, correction, approval, rejection.
 * Nothing is overwritten silently: a second entry for the same employee +
 * date becomes a correction of the existing record, every change keeps a
 * before / after audit entry, and months with a final salary slip are locked
 * until payroll is reopened.
 */

const TIMED: AttendanceStatus[] = ["Present", "Half Day"];

async function assertMonthOpen(store: DataStore, rec: { branchId: string; employeeId: string; date: string }): Promise<void> {
  const slip = await store.get("salarySlips", salarySlipId(rec.branchId, rec.employeeId, rec.date.slice(0, 7)));
  if (slip?.status === "Final") throw new RuleError(`Salary for ${monthName(rec.date.slice(0, 7))} is already finalised for this employee. Reopen it in Salary / Payroll (with a reason) before changing attendance.`);
}

/** An Employee Manager cannot approve or reject their own attendance: the dealer Admin does. */
function assertNotOwn(user: SessionUser, employeeId: string): void {
  if (user.managerEmployeeId && user.managerEmployeeId === employeeId) throw new RuleError("You cannot approve or reject your own attendance. Ask the dealer Admin.");
}

/** Fields of the record for a status + times (manual entry or approved correction). */
function applied(date: string, change: Pick<AttendanceChange, "status" | "punchIn" | "punchOut">) {
  const punchInAt = change.punchIn ? isoFromIST(date, change.punchIn) : null;
  const punchOutAt = change.punchOut ? isoFromIST(date, change.punchOut) : null;
  return { status: change.status, punchInAt, punchOutAt, durationMin: minutesBetween(punchInAt, punchOutAt) };
}

function readEntry(formData: FormData): { values: { employeeId: string; date: string; status: AttendanceStatus; punchIn: string; punchOut: string; reason: string; approve: boolean } } | { state: ActionState } {
  const errors: Record<string, string> = {};
  const employeeId = String(formData.get("employeeId") ?? "");
  const date = String(formData.get("date") ?? "");
  const status = String(formData.get("status") ?? "") as AttendanceStatus;
  const reason = String(formData.get("reason") ?? "").trim();
  let punchIn = String(formData.get("punchIn") ?? "").trim();
  let punchOut = String(formData.get("punchOut") ?? "").trim();
  if (!employeeId) errors.employeeId = "Select the employee.";
  if (!isValidDate(date)) errors.date = "Enter the attendance date.";
  else if (date > todayIST()) errors.date = "Attendance cannot be entered for a future date.";
  if (!ATTENDANCE_STATUSES.includes(status)) errors.status = "Select the status.";
  if (TIMED.includes(status)) {
    if (punchIn && !HHMM_RE.test(punchIn)) errors.punchIn = "Use HH:MM.";
    if (punchOut && !HHMM_RE.test(punchOut)) errors.punchOut = "Use HH:MM.";
    if (punchOut && !punchIn) errors.punchIn = "Enter the punch in time too.";
    if (punchIn && punchOut && punchOut <= punchIn) errors.punchOut = "Punch out must be after punch in.";
  } else {
    punchIn = "";
    punchOut = "";
  }
  if (reason.length < 3) errors.reason = "A reason is required for manual attendance.";
  if (reason.length > 500) errors.reason = "Keep the reason under 500 characters.";
  if (Object.keys(errors).length) return { state: { error: "Please correct the highlighted fields.", fieldErrors: errors } };
  return { values: { employeeId, date, status, punchIn, punchOut, reason, approve: formData.get("intent") === "approve" } };
}

/**
 * Manual attendance (missed punch, leave, absent ...). A new date creates a
 * MANUAL record; a date that already has attendance gets a correction that
 * changes the record only once approved. "Save & approve" records the
 * approver straight away.
 */
export async function saveManualAttendanceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let target = "";
  const result = await guarded(async (): Promise<ActionState> => {
    const user = await assertModule("attendanceManage");
    const parsed = readEntry(formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const e = await getOwned(user, "employees", v.employeeId);
    if (e.joiningDate && v.date < e.joiningDate) return { error: `${e.name} joined on ${e.joiningDate}; attendance cannot be entered before that.`, fieldErrors: { date: "Before the date of joining." } };
    if (v.approve) assertNotOwn(user, e.id);
    const actor = actorName(user);
    const now = new Date().toISOString();
    const id = attendanceRecordId(e.branchId, e.id, v.date);
    target = id;
    return getStore().transaction(async (tx): Promise<ActionState> => {
      await assertMonthOpen(tx, { branchId: e.branchId, employeeId: e.id, date: v.date });
      const existing = await tx.get("attendance", id);
      if (!existing) {
        if (!e.active) throw new RuleError(`${e.name} is inactive. Activate the employee first if attendance must be entered.`);
        const rec = await tx.create("attendance", {
          id,
          dealerId: e.dealerId,
          branchId: e.branchId,
          employeeId: e.id,
          employeeCode: e.employeeCode,
          employeeName: e.name,
          department: e.department ?? "",
          date: v.date,
          month: v.date.slice(0, 7),
          ...applied(v.date, v),
          gpsIn: null,
          gpsOut: null,
          qrIn: null,
          qrOut: null,
          source: "MANUAL",
          approval: v.approve ? "Approved" : "Pending",
          reviewNote: "",
          reason: v.reason,
          enteredBy: actor,
          enteredAt: now,
          approvedBy: v.approve ? actor : "",
          approvedAt: v.approve ? now : "",
          rejectReason: "",
          pendingChange: null,
        });
        await writeAttendanceAudit(tx, rec, { action: "manual_create", before: null, after: rec, reason: v.reason, actor, approver: v.approve ? actor : "" });
        return { ok: true, message: v.approve ? "Manual attendance saved and approved." : "Manual attendance saved; it waits for approval." };
      }
      if (existing.pendingChange) throw new RuleError("A correction for this employee and date is already waiting for approval. Approve or reject it first.");
      const change: AttendanceChange = { status: v.status, punchIn: v.punchIn, punchOut: v.punchOut, reason: v.reason, requestedBy: actor, requestedAt: now };
      if (v.approve) {
        const after = await tx.update("attendance", id, approvedChange(existing, change, actor, now));
        await writeAttendanceAudit(tx, after, { action: "approve", before: existing, after, reason: `Correction: ${v.reason}`, actor, approver: actor });
        return { ok: true, message: "Correction saved and approved. The earlier values are kept in the history." };
      }
      const after = await tx.update("attendance", id, { pendingChange: change });
      await writeAttendanceAudit(tx, after, { action: "correction_request", before: existing, after, reason: v.reason, actor });
      return { ok: true, message: "This date already had attendance, so your entry was saved as a correction. It changes the record once approved." };
    });
  });
  if (result.ok && target) {
    revalidatePath("/attendance", "layout");
    redirect(`/attendance/${target}?saved=${encodeURIComponent(result.message ?? "Saved.")}`);
  }
  return result;
}

function approvedChange(rec: EmployeeAttendance, c: AttendanceChange, actor: string, now: string): Partial<EmployeeAttendance> {
  return {
    ...applied(rec.date, c),
    source: "MANUAL",
    originalSource: rec.originalSource ?? rec.source,
    approval: "Approved",
    reason: c.reason,
    enteredBy: c.requestedBy,
    enteredAt: c.requestedAt,
    approvedBy: actor,
    approvedAt: now,
    rejectReason: "",
    pendingChange: null,
  };
}

async function approveOne(user: SessionUser, id: string): Promise<string> {
  const actor = actorName(user);
  const now = new Date().toISOString();
  assertNotOwn(user, (await getOwned(user, "attendance", id)).employeeId);
  return getStore().transaction(async (tx) => {
    const rec = await tx.get("attendance", id);
    if (!rec) throw new RuleError("Record not found.");
    await assertMonthOpen(tx, rec);
    if (rec.pendingChange) {
      const after = await tx.update("attendance", id, approvedChange(rec, rec.pendingChange, actor, now));
      await writeAttendanceAudit(tx, after, { action: "approve", before: rec, after, reason: `Correction: ${rec.pendingChange.reason}`, actor, approver: actor });
      return `${rec.employeeName} ${rec.date}: correction approved`;
    }
    if (rec.approval !== "Pending") throw new RuleError(`${rec.employeeName} ${rec.date}: nothing is waiting for approval.`);
    const after = await tx.update("attendance", id, { approval: "Approved", approvedBy: actor, approvedAt: now });
    await writeAttendanceAudit(tx, after, { action: "approve", before: rec, after, actor, approver: actor });
    return `${rec.employeeName} ${rec.date}: approved`;
  });
}

export async function approveAttendanceAction(id: string): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("attendanceManage");
    return { ok: true, message: `${await approveOne(user, id)}.` };
  });
}

/** Approvals list: approve the selected requests (each checked on its own). */
export async function approveManyAttendanceAction(ids: string[]): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("attendanceManage");
    const list = Array.isArray(ids) ? ids.slice(0, 200) : [];
    let done = 0;
    const failed: string[] = [];
    for (const id of list) {
      try {
        await approveOne(user, String(id));
        done++;
      } catch (e) {
        failed.push(e instanceof RuleError ? e.message : "could not be approved");
      }
    }
    if (!done) return { error: failed[0] ?? "Nothing was approved." };
    return { ok: true, message: `${done} approved.${failed.length ? ` ${failed.length} not approved: ${failed.slice(0, 3).join("; ")}` : ""}` };
  });
}

/** Reject a waiting punch / manual entry, or a correction (the record then stays as it was). */
export async function rejectAttendanceAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("attendanceManage");
    const reason = String(formData.get("reason") ?? "").trim();
    if (reason.length < 3) return { error: "Give the reason for rejecting.", fieldErrors: { reason: "Required." } };
    if (reason.length > 500) return { error: "Keep the reason under 500 characters.", fieldErrors: { reason: "Too long." } };
    const actor = actorName(user);
    const now = new Date().toISOString();
    assertNotOwn(user, (await getOwned(user, "attendance", id)).employeeId);
    const message = await getStore().transaction(async (tx) => {
      const rec = await tx.get("attendance", id);
      if (!rec) throw new RuleError("Record not found.");
      await assertMonthOpen(tx, rec);
      if (rec.pendingChange) {
        const after = await tx.update("attendance", id, { pendingChange: null });
        await writeAttendanceAudit(tx, after, { action: "reject", before: rec, after, reason: `Correction rejected: ${reason}`, actor, approver: actor });
        return "Correction rejected; the attendance stays as it was.";
      }
      if (rec.approval !== "Pending") throw new RuleError("Nothing is waiting for approval on this record.");
      const after = await tx.update("attendance", id, { approval: "Rejected", rejectReason: reason, approvedBy: actor, approvedAt: now });
      await writeAttendanceAudit(tx, after, { action: "reject", before: rec, after, reason, actor, approver: actor });
      return "Rejected. Enter the correct attendance for this date with a manual entry.";
    });
    return { ok: true, message };
  });
}
