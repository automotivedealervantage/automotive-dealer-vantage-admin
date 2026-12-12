"use client";

import { useActionState } from "react";
import type { ActionState } from "@/lib/action-state";
import { Icon } from "../Icon";

export function SettingsForm({ action, statuses, counted }: { action: (prev: ActionState, fd: FormData) => Promise<ActionState>; statuses: string[]; counted: string[] }) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  return (
    <form action={formAction} className="stack" style={{ gap: 16 }}>
      <fieldset className="nil-set">
        <legend>Job card statuses counted in vehicle inflow</legend>
        <div className="nil-grid">
          {statuses.map((s) => (
            <label key={s} className="check">
              <input type="checkbox" name="status" value={s} defaultChecked={counted.includes(s)} />
              <span>{s}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {state.error && (
        <div className="notice notice-error" role="alert">
          <Icon name="alert" size={17} />
          <div>{state.error}</div>
        </div>
      )}
      {state.ok && (
        <div className="notice notice-success" role="status">
          <Icon name="check" size={17} />
          <div>{state.message}</div>
        </div>
      )}
      <div className="form-footer">
        <button data-busy={pending || undefined} className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save rule"}
        </button>
      </div>
    </form>
  );
}
