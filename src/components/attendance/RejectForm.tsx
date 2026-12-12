"use client";

import { useActionState } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";

/** Reject with a mandatory reason. */
export function RejectForm({
  action,
  label = "Reject",
  reasonLabel = "Reason for rejecting (required)",
}: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  label?: string;
  reasonLabel?: string;
}) {
  const [state, formAction, pending] = useActionState(action, initialActionState);
  if (state.ok) return <div className="notice notice-success">{state.message}</div>;
  return (
    <form action={formAction} style={{ display: "grid", gap: 8, maxWidth: 560 }}>
      <div className={`field${state.fieldErrors?.reason ? " field-error" : ""}`}>
        <label htmlFor="rj-reason">{reasonLabel}</label>
        <textarea id="rj-reason" name="reason" className="textarea" rows={2} maxLength={500} required />
      </div>
      {state.error && <div className="notice notice-error">{state.error}</div>}
      <div>
        <button data-busy={pending || undefined} type="submit" className="btn btn-danger btn-sm" disabled={pending}>
          {pending ? "Saving…" : label}
        </button>
      </div>
    </form>
  );
}
