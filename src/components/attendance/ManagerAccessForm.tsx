"use client";

import { useActionState, useState } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";

/** Dealer Admin / Super Admin: EMPLOYEE MANAGER role of an employee (branches + payroll permission). */
export function ManagerAccessForm({
  action,
  branches,
  current,
}: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  branches: { id: string; label: string }[];
  current: { branchIds: string[]; payroll: boolean } | null;
}) {
  const [state, formAction, pending] = useActionState(action, initialActionState);
  const [enabled, setEnabled] = useState(!!current);
  const errors = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="form-section">
      <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <input type="checkbox" name="enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Employee Manager (dashboard, employees, team attendance, corrections and approvals)
      </label>
      {enabled && (
        <div className="form-grid">
          <fieldset className={`field${errors.branchIds ? " field-error" : ""}`} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600, marginBottom: 6 }}>Branches managed</legend>
            {branches.map((b) => (
              <label key={b.id} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <input type="checkbox" name="branchIds" value={b.id} defaultChecked={current ? current.branchIds.includes(b.id) : branches.length === 1} /> {b.label}
              </label>
            ))}
            {errors.branchIds && <span className="field-msg">{errors.branchIds}</span>}
          </fieldset>
          <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <input type="checkbox" name="payroll" defaultChecked={current?.payroll ?? false} /> Payroll (salary master, salary processing, slips, payment status)
          </label>
        </div>
      )}
      {state.error && !Object.keys(errors).length && <div className="notice notice-error">{state.error}</div>}
      {state.ok && state.message && <div className="notice notice-success">{state.message}</div>}
      <div className="form-footer">
        <button data-busy={pending || undefined} type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save manager access"}
        </button>
      </div>
    </form>
  );
}
