"use client";

import Link from "@/components/AppLink";
import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { initialActionState } from "@/lib/action-state";
import { todayIST } from "@/lib/dates";
import { normalizeFrame } from "@/lib/format";
import { EMPLOYEE_DEPARTMENTS } from "@/lib/types";
import { MAX_ISSUE } from "@/lib/vehicleAlerts";
import type { AlertEmployee } from "@/server/modules/vehicleAlerts";
import { createVehicleAlertAction, lookupAlertVehicleAction, updateVehicleAlertAction, type AlertLookup } from "@/server/modules/vehicleAlerts.actions";
import { Card, Notice } from "./ui";

/** Department -> employees of that department (an employee without a department is offered in each). */
function AssignmentFields({ employees, department, employeeId, onChange, errors, disabled }: { employees: AlertEmployee[]; department: string; employeeId: string; onChange: (department: string, employeeId: string) => void; errors: Record<string, string>; disabled?: boolean }) {
  const list = employees.filter((e) => !e.department || e.department === department);
  return (
    <>
      <div className={`field${errors.department ? " field-error" : ""}`}>
        <label htmlFor="al-dept">
          Assigned department<span className="req"> *</span>
        </label>
        <select id="al-dept" name="department" className="select" value={department} disabled={disabled} onChange={(e) => onChange(e.target.value, "")}>
          <option value="">Select…</option>
          {EMPLOYEE_DEPARTMENTS.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        {errors.department && <span className="field-msg">{errors.department}</span>}
      </div>
      <div className={`field${errors.employeeId ? " field-error" : ""}`}>
        <label htmlFor="al-emp">
          Assigned employee<span className="req"> *</span>
        </label>
        <select id="al-emp" name="employeeId" className="select" value={employeeId} disabled={disabled || !department} onChange={(e) => onChange(department, e.target.value)}>
          <option value="">{!department ? "Select the department first…" : list.length ? "Select…" : "No active employee in this department"}</option>
          {list.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        {errors.employeeId && <span className="field-msg">{errors.employeeId}</span>}
      </div>
    </>
  );
}

function TargetDate({ value, min, onChange, error, disabled }: { value: string; min: string; onChange: (v: string) => void; error?: string; disabled?: boolean }) {
  return (
    <div className={`field${error ? " field-error" : ""}`}>
      <label htmlFor="al-date">Target date (optional)</label>
      <input id="al-date" name="targetDate" type="date" className="input" min={min} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      {error ? <span className="field-msg">{error}</span> : <span className="field-hint">Leave empty when there is no fixed date: the alert is then never overdue and has no reminders.</span>}
    </div>
  );
}

/** Frame No. -> read-only customer and vehicle details -> issue and assignment. */
export function CreateAlertForm({ requestId, dealerName, branchName, initialFrame }: { requestId: string; dealerName: string; branchName: string; initialFrame: string }) {
  const [state, formAction] = useActionState(createVehicleAlertAction, initialActionState);
  const [pending, start] = useTransition();
  const [frame, setFrame] = useState(initialFrame);
  const [lookup, setLookup] = useState<AlertLookup | null>(null);
  const [searching, setSearching] = useState(initialFrame.length >= 5);
  const [issue, setIssue] = useState("");
  const [department, setDepartment] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const wanted = useRef(normalizeFrame(initialFrame));
  const errors = state.fieldErrors ?? {};

  // search shortly after typing / pasting; an answer for an earlier number is ignored
  useEffect(() => {
    const key = normalizeFrame(frame);
    if (key.length < 5) return;
    const t = setTimeout(async () => {
      const r = await lookupAlertVehicleAction(key).catch((): AlertLookup => ({ error: "The vehicle could not be searched. Check the connection and try again." }));
      if (wanted.current !== key) return;
      setLookup(r);
      setSearching(false);
    }, 500);
    return () => clearTimeout(t);
  }, [frame]);

  function changeFrame(value: string) {
    const v = value.toUpperCase();
    setFrame(v);
    const key = normalizeFrame(v);
    if (key === wanted.current) return;
    // another vehicle: the earlier details are cleared at once
    wanted.current = key;
    setLookup(null);
    setEmployeeId("");
    setSearching(key.length >= 5);
  }

  const found = lookup && "vehicle" in lookup ? lookup : null;
  const problem = lookup && "error" in lookup ? lookup.error : "";
  const v = found?.vehicle;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!found) return;
    const fd = new FormData(e.currentTarget);
    start(() => formAction(fd));
  }

  return (
    <form onSubmit={submit} noValidate className="stack">
      <input type="hidden" name="requestId" value={requestId} />
      {state.error && <Notice kind="error">{state.error}</Notice>}
      <Card title="1. Vehicle" description="Enter or paste the Frame No. Customer and vehicle details come from the DMS and cannot be changed here.">
        <div className="form-grid">
          <div className={`field${problem ? " field-error" : ""}`}>
            <label htmlFor="al-frame">
              Frame No.<span className="req"> *</span>
            </label>
            <input id="al-frame" name="frameNo" className="input" autoComplete="off" maxLength={40} value={frame} onChange={(e) => changeFrame(e.target.value)} />
            {problem ? (
              <span className="field-msg" role="alert">
                {problem}
              </span>
            ) : (
              <span className="field-hint" role="status">
                {searching ? "Searching the vehicle…" : v ? "Vehicle found." : "At least 5 characters."}
              </span>
            )}
          </div>
          {(
            [
              ["Customer ID", v?.customerId],
              ["Customer name", v?.customerName],
              ["Customer mobile no.", v?.customerMobile],
              ["Registration no.", v?.registrationNo],
              ["Vehicle model", v?.model],
              ["Engine no.", v?.engineNo],
              ["Dealer name", dealerName],
              ["Branch name", branchName],
            ] as const
          ).map(([label, value]) => (
            <div className="field" key={label}>
              <label>
                {label}
                <input className="input" readOnly tabIndex={-1} value={value || (v ? "Not available" : "")} style={{ marginTop: 6 }} />
              </label>
            </div>
          ))}
        </div>
      </Card>
      <Card title="2. Pending issue and responsibility">
        <div className="form-grid">
          <div className={`field field-wide${errors.issue ? " field-error" : ""}`}>
            <label htmlFor="al-issue">
              Pending issue<span className="req"> *</span>
            </label>
            <input id="al-issue" name="issue" className="input" maxLength={MAX_ISSUE} placeholder="e.g. Fund Pending, Documents Pending" value={issue} onChange={(e) => setIssue(e.target.value)} />
            {errors.issue && <span className="field-msg">{errors.issue}</span>}
          </div>
          <AssignmentFields
            employees={found?.employees ?? []}
            department={department}
            employeeId={employeeId}
            disabled={!found}
            errors={errors}
            onChange={(d, e) => {
              setDepartment(d);
              setEmployeeId(e);
            }}
          />
          <TargetDate value={targetDate} min={todayIST()} onChange={setTargetDate} error={errors.targetDate} />
        </div>
        <div className="form-footer">
          <Link href="/vehicle-alerts" className="btn btn-ghost">
            Cancel
          </Link>
          <button type="submit" className="btn btn-primary" data-busy={pending || undefined} disabled={pending || !found}>
            {pending ? "Saving…" : "Create alert"}
          </button>
        </div>
      </Card>
    </form>
  );
}

/** Change the assignment or the target date of an Active alert. */
export function EditAlertForm({ id, employees, department: dept, employeeId: emp, targetDate: date }: { id: string; employees: AlertEmployee[]; department: string; employeeId: string; targetDate: string }) {
  const [state, formAction] = useActionState(updateVehicleAlertAction.bind(null, id), initialActionState);
  const [pending, start] = useTransition();
  const [department, setDepartment] = useState(dept);
  const [employeeId, setEmployeeId] = useState(emp);
  const [targetDate, setTargetDate] = useState(date);
  const errors = state.fieldErrors ?? {};
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        start(() => formAction(fd));
      }}
    >
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {state.ok && state.message && <Notice kind="success">{state.message}</Notice>}
      <div className="form-grid">
        <AssignmentFields
          employees={employees}
          department={department}
          employeeId={employeeId}
          errors={errors}
          onChange={(d, e) => {
            setDepartment(d);
            setEmployeeId(e);
          }}
        />
        <TargetDate value={targetDate} min={date && date < todayIST() ? date : todayIST()} onChange={setTargetDate} error={errors.targetDate} />
      </div>
      <div className="form-footer">
        <button type="submit" className="btn btn-primary" data-busy={pending || undefined} disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
