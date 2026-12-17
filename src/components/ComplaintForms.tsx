"use client";

import { useActionState, useId, useState } from "react";
import type { ActionState } from "@/lib/action-state";
import { MAX_DESCRIPTION } from "@/lib/complaints";
import { assignComplaintAction, resolveComplaintAction } from "@/server/modules/complaints.actions";

interface Choice {
  id: string;
  /** "Name (CODE, Branch)" */
  label: string;
}

/** Employee select with a search box over it (name or employee ID). */
function EmployeeSelect({ label, employees, value, onChange, error, required = true, emptyLabel = "Select…" }: { label: string; employees: Choice[]; value: string; onChange: (v: string) => void; error?: string; required?: boolean; emptyLabel?: string }) {
  const id = useId();
  const [q, setQ] = useState("");
  const s = q.trim().toLowerCase();
  // the chosen employee stays in the list while searching
  const shown = employees.filter((e) => !s || e.id === value || e.label.toLowerCase().includes(s));
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-q`}>Search employee</label>
        <input id={`${id}-q`} className="input" type="search" value={q} placeholder="Name or employee ID" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
        <span className="field-hint" role="status">
          {shown.length} of {employees.length} employees
        </span>
      </div>
      <div className={`field${error ? " field-error" : ""}`}>
        <label htmlFor={id}>
          {label}
          {required && <span className="req"> *</span>}
        </label>
        <select id={id} name="employeeId" className="select" required={required} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{employees.length ? emptyLabel : "No active employee in this department"}</option>
          {shown.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
        {error && <span className="field-msg">{error}</span>}
      </div>
    </>
  );
}

function Result({ state }: { state: ActionState }) {
  return (
    <>
      {state.error && (
        <div className="notice notice-error" role="alert">
          {state.error}
        </div>
      )}
      {state.ok && state.message && (
        <div className="notice notice-success" role="status">
          {state.message}
        </div>
      )}
    </>
  );
}

export function AssignComplaintForm({ id, employees, assignedId }: { id: string; employees: Choice[]; assignedId: string }) {
  const [state, action, pending] = useActionState(assignComplaintAction.bind(null, id), {});
  const [employeeId, setEmployeeId] = useState(employees.some((e) => e.id === assignedId) ? assignedId : "");
  return (
    <form action={action}>
      <Result state={state} />
      <div className="form-grid">
        <EmployeeSelect label="Assign to" employees={employees} value={employeeId} onChange={setEmployeeId} />
      </div>
      <div className="form-footer">
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : assignedId ? "Change assignment" : "Assign"}
        </button>
      </div>
    </form>
  );
}

export function ResolveComplaintForm({ id, employees, assignedId, central }: { id: string; employees: Choice[]; assignedId: string; central: boolean }) {
  const [state, action, pending] = useActionState(resolveComplaintAction.bind(null, id), {});
  const [employeeId, setEmployeeId] = useState(employees.some((e) => e.id === assignedId) ? assignedId : "");
  const [remarks, setRemarks] = useState("");
  return (
    <form action={action}>
      <Result state={state} />
      <div className="form-grid">
        <EmployeeSelect label="Resolved by (gets the customer's rating)" employees={employees} value={employeeId} onChange={setEmployeeId} required={!central} emptyLabel={central ? "Central Support (no employee)" : undefined} />
        <div className={`field field-wide${state.fieldErrors?.remarks ? " field-error" : ""}`}>
          <label htmlFor="cmp-remarks">
            Resolution remarks<span className="req"> *</span>
          </label>
          <textarea id="cmp-remarks" name="remarks" className="textarea" rows={4} required maxLength={MAX_DESCRIPTION} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          <span className={state.fieldErrors?.remarks ? "field-msg" : "field-hint"}>{state.fieldErrors?.remarks ?? "What was done. The customer sees this text and the employee's name."}</span>
        </div>
      </div>
      <div className="form-footer">
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Mark as Resolved"}
        </button>
      </div>
    </form>
  );
}
