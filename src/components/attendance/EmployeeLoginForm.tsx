"use client";

import { useActionState } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";

/** Admin sets / resets an employee's attendance-app password (temporary by default). */
export function EmployeeLoginForm({ action, hasPassword }: { action: (prev: ActionState, formData: FormData) => Promise<ActionState>; hasPassword: boolean }) {
  const [state, formAction, pending] = useActionState(action, initialActionState);
  const errors = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="form-section" autoComplete="off">
      <div className="form-grid">
        <div className={`field${errors.password ? " field-error" : ""}`}>
          <label htmlFor="emp-pw">{hasPassword ? "New password" : "Temporary password"}</label>
          <input id="emp-pw" name="password" type="password" className="input" required maxLength={128} autoComplete="new-password" />
          <span className="field-hint">At least 8 characters with letters and numbers. Give it to the employee personally.</span>
          {errors.password && <span className="field-msg">{errors.password}</span>}
        </div>
        <div className={`field${errors.confirm ? " field-error" : ""}`}>
          <label htmlFor="emp-pw2">Confirm password</label>
          <input id="emp-pw2" name="confirm" type="password" className="input" required maxLength={128} autoComplete="new-password" />
          {errors.confirm && <span className="field-msg">{errors.confirm}</span>}
        </div>
        <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <input type="checkbox" name="mustChange" defaultChecked /> Employee must change it at first login
        </label>
      </div>
      {state.error && !Object.keys(errors).length && <div className="notice notice-error">{state.error}</div>}
      {state.ok && state.message && <div className="notice notice-success">{state.message}</div>}
      <div className="form-footer">
        <button data-busy={pending || undefined} type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : hasPassword ? "Reset password" : "Set password"}
        </button>
      </div>
    </form>
  );
}
