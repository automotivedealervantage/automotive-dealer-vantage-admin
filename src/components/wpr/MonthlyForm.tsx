"use client";

import Link from "@/components/AppLink";
import { useActionState } from "react";
import type { ActionState } from "@/lib/action-state";
import type { WprSourceKey } from "@/lib/types";
import { Icon } from "../Icon";

const FIELDS = [
  { name: "warrantyPartsLabour", label: "Warranty parts labour", hint: "Labour on warranty parts replacement" },
  { name: "otherLabour", label: "Other labour", hint: "Labour not in job card invoices or FSC" },
  { name: "incentive", label: "Incentive", hint: "Manufacturer incentive for the month" },
] as const;

const NIL: { key: WprSourceKey; label: string }[] = [
  { key: "jobCards", label: "No job cards" },
  { key: "workshopInvoices", label: "No job card invoices" },
  { key: "counterInvoices", label: "No counter invoices" },
  { key: "fscClaims", label: "No FSC claims" },
  { key: "warrantyClaims", label: "No warranty claims" },
];

/**
 * Manual monthly values of one branch-month. Blank = Not entered (shown as
 * Pending, never zero). Changing an entered value needs a reason.
 */
export function MonthlyForm({
  action,
  fy,
  month,
  monthName,
  dealerId,
  branchId,
  values,
  nil,
  hasData,
  note,
  updatedAt,
  closeHref,
}: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  fy: string;
  month: string;
  monthName: string;
  dealerId: string;
  branchId: string;
  values: Record<string, number | null>;
  nil: Partial<Record<WprSourceKey, boolean>>;
  hasData: Partial<Record<WprSourceKey, boolean>>;
  note: string;
  updatedAt: string;
  closeHref: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const entered = Object.values(values).some((v) => v !== null);
  const err = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="stack" style={{ gap: 18 }}>
      <input type="hidden" name="fy" value={fy} />
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="dealerId" value={dealerId} />
      <input type="hidden" name="branchId" value={branchId} />
      <input type="hidden" name="updatedAt" value={updatedAt} />
      <div className="form-grid">
        {FIELDS.map((f) => (
          <div className="field" key={f.name}>
            <label htmlFor={`m-${f.name}`}>{f.label}</label>
            <div className="input-affix">
              <span>₹</span>
              <input
                id={`m-${f.name}`}
                name={f.name}
                className="input"
                inputMode="decimal"
                placeholder="Not entered"
                defaultValue={values[f.name] === null || values[f.name] === undefined ? "" : String(values[f.name])}
                aria-invalid={err[f.name] ? true : undefined}
              />
            </div>
            {err[f.name] ? <span className="field-error">{err[f.name]}</span> : <span className="field-hint">{f.hint}. Enter 0 if there was none.</span>}
          </div>
        ))}
      </div>
      <fieldset className="nil-set">
        <legend>Confirm sources with nothing this month</legend>
        <p className="field-hint">A source with no records shows as Pending. Tick it when the branch really had none, so the month can be complete.</p>
        <div className="nil-grid">
          {NIL.map((n) => (
            <label key={n.key} className={`check ${hasData[n.key] ? "is-disabled" : ""}`}>
              <input type="checkbox" name={`nil_${n.key}`} defaultChecked={!!nil[n.key]} disabled={hasData[n.key] && !nil[n.key]} />
              <span>
                {n.label}
                {hasData[n.key] && <small> (records exist)</small>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="m-reason">Reason for change{entered ? "" : " (optional)"}</label>
          <input id="m-reason" name="reason" className="input" maxLength={300} placeholder={entered ? "Required when changing an entered value" : "e.g. First entry"} aria-invalid={err.reason ? true : undefined} />
          {err.reason && <span className="field-error">{err.reason}</span>}
        </div>
        <div className="field">
          <label htmlFor="m-note">Note</label>
          <input id="m-note" name="note" className="input" maxLength={500} defaultValue={note} />
        </div>
      </div>
      {state.error && (
        <div className="notice notice-error" role="alert">
          <Icon name="alert" size={17} />
          <div>{state.error}</div>
        </div>
      )}
      {state.ok && state.message && (
        <div className="notice notice-success" role="status">
          <Icon name="check" size={17} />
          <div>{state.message}</div>
        </div>
      )}
      <div className="form-footer">
        <Link href={closeHref} className="btn btn-ghost">
          Close
        </Link>
        <button data-busy={pending || undefined} className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? "Saving…" : `Save ${monthName}`}
        </button>
      </div>
    </form>
  );
}
