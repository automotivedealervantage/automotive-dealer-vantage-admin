"use client";

import { useActionState, useState } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";
import { ATTENDANCE_STATUSES } from "@/lib/types";

export interface EmployeeChoice {
  id: string;
  code: string;
  name: string;
  dealer: string;
  branch: string;
  designation: string;
  department: string;
  joiningDate: string;
}

export interface ManualDefaults {
  employeeId: string;
  date: string;
  status: string;
  punchIn: string;
  punchOut: string;
}

/**
 * Manual attendance entry / correction. Choosing the employee fills in the
 * name, dealer and branch; times only for Present / Half Day; a reason is
 * always required.
 */
export function ManualAttendanceForm({
  action,
  employees,
  defaults,
  today,
  lockEmployee,
  existingNote,
}: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  employees: EmployeeChoice[];
  defaults: ManualDefaults;
  today: string;
  lockEmployee?: boolean;
  existingNote?: string;
}) {
  const [state, formAction, pending] = useActionState(action, initialActionState);
  const [clicked, setClicked] = useState("");
  const [employeeId, setEmployeeId] = useState(defaults.employeeId);
  const [status, setStatus] = useState(defaults.status);
  const e = employees.find((x) => x.id === employeeId);
  const errors = state.fieldErrors ?? {};
  const timed = status === "Present" || status === "Half Day";
  const cls = (k: string, extra = "") => `field${extra}${errors[k] ? " field-error" : ""}`;
  const msg = (k: string) => (errors[k] ? <span className="field-msg">{errors[k]}</span> : null);
  return (
    <form action={formAction}>
      {existingNote && <div className="notice notice-info">{existingNote}</div>}
      <div className="form-section">
        <div className="form-section-title">Employee</div>
        <div className="form-grid">
          <div className={cls("employeeId", " field-wide")}>
            <label htmlFor="ma-emp">Employee ID / name</label>
            {lockEmployee ? <input type="hidden" name="employeeId" value={employeeId} /> : null}
            <select id="ma-emp" name={lockEmployee ? undefined : "employeeId"} className="select" value={employeeId} disabled={lockEmployee} onChange={(ev) => setEmployeeId(ev.target.value)} required>
              <option value="">Select employee…</option>
              {employees.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.code} – {x.name} ({x.branch})
                </option>
              ))}
            </select>
            {msg("employeeId")}
          </div>
          <div className="field">
            <label>Employee name</label>
            <input className="input" value={e?.name ?? ""} readOnly tabIndex={-1} />
          </div>
          <div className="field">
            <label>Dealer</label>
            <input className="input" value={e?.dealer ?? ""} readOnly tabIndex={-1} />
          </div>
          <div className="field">
            <label>Branch</label>
            <input className="input" value={e?.branch ?? ""} readOnly tabIndex={-1} />
          </div>
          <div className="field">
            <label>Designation / department</label>
            <input className="input" value={e ? [e.designation, e.department].filter(Boolean).join(" · ") : ""} readOnly tabIndex={-1} />
          </div>
        </div>
      </div>
      <div className="form-section">
        <div className="form-section-title">Attendance</div>
        <div className="form-grid">
          <div className={cls("date")}>
            <label htmlFor="ma-date">Attendance date</label>
            {lockEmployee ? <input type="hidden" name="date" value={defaults.date} /> : null}
            <input id="ma-date" name={lockEmployee ? undefined : "date"} type="date" className="input" defaultValue={defaults.date} max={today} min={e?.joiningDate || undefined} disabled={lockEmployee} required />
            {msg("date")}
          </div>
          <div className={cls("status")}>
            <label htmlFor="ma-status">Attendance status</label>
            <select id="ma-status" name="status" className="select" value={status} onChange={(ev) => setStatus(ev.target.value)} required>
              <option value="">Select…</option>
              {ATTENDANCE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {msg("status")}
          </div>
          <div className={cls("punchIn")}>
            <label htmlFor="ma-in">Punch in time</label>
            <input id="ma-in" name="punchIn" type="time" className="input" defaultValue={defaults.punchIn} disabled={!timed} />
            <span className="field-hint">{timed ? "Optional (IST)." : "Only for Present / Half Day."}</span>
            {msg("punchIn")}
          </div>
          <div className={cls("punchOut")}>
            <label htmlFor="ma-out">Punch out time</label>
            <input id="ma-out" name="punchOut" type="time" className="input" defaultValue={defaults.punchOut} disabled={!timed} />
            {msg("punchOut")}
          </div>
          <div className={cls("reason", " field-wide")}>
            <label htmlFor="ma-reason">Reason (required)</label>
            <textarea id="ma-reason" name="reason" className="textarea" rows={3} maxLength={500} required placeholder="e.g. Forgot to punch out; phone not working; approved leave" />
            {msg("reason")}
          </div>
        </div>
      </div>
      {state.error && <div className="notice notice-error">{state.error}</div>}
      <div className="form-footer">
        <button data-busy={(pending && clicked === "request") || undefined} type="submit" name="intent" value="request" className="btn btn-secondary" disabled={pending} onClick={() => setClicked("request")}>
          {pending && clicked === "request" ? "Saving…" : "Save for approval"}
        </button>
        <button data-busy={(pending && clicked !== "request") || undefined} type="submit" name="intent" value="approve" className="btn btn-primary" disabled={pending} onClick={() => setClicked("approve")}>
          {pending && clicked !== "request" ? "Saving…" : "Save & approve"}
        </button>
      </div>
    </form>
  );
}
