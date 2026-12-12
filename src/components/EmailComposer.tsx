"use client";

import { useActionState, useMemo, useState, useTransition, type FormEvent } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";
import { formatDate } from "@/lib/dates";
import { money } from "@/lib/format";

export interface ComposerClaim {
  key: string;
  module: string;
  number: string;
  date: string;
  branch: string;
  detail: string;
  claimValue: number;
  creditValue: number;
  pendingValue: number;
  deliveryStatus: string;
  remark: string;
  preSettlement: boolean;
}

export function EmailComposer({
  claims,
  dealerId,
  defaultSubject,
  recipients,
  action,
}: {
  claims: ComposerClaim[];
  dealerId: string;
  defaultSubject: string;
  recipients: { to: string; cc: string } | null;
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
}) {
  const [state, formAction] = useActionState(action, initialActionState);
  const [pending, start] = useTransition();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [subject, setSubject] = useState(defaultSubject);
  const [note, setNote] = useState("");
  const totals = useMemo(() => {
    const chosen = claims.filter((c) => selected.has(c.key));
    return {
      value: chosen.reduce((s, c) => s + c.claimValue, 0),
      pending: chosen.reduce((s, c) => s + c.pendingValue, 0),
      preSettlement: chosen.reduce((s, c) => s + (c.preSettlement ? c.pendingValue : 0), 0),
    };
  }, [claims, selected]);
  const all = claims.length > 0 && claims.every((c) => selected.has(c.key));

  function toggle(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    start(() => formAction(fd));
  }

  return (
    <form onSubmit={submit}>
      <input type="hidden" name="dealerId" value={dealerId} />
      {state.error && (
        <div className="notice notice-error" role="alert" style={{ margin: 16 }}>
          {state.error}
        </div>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input type="checkbox" aria-label="Select all claims" checked={all} onChange={() => setSelected(all ? new Set() : new Set(claims.map((c) => c.key)))} />
              </th>
              <th>Module</th>
              <th>Claim</th>
              <th>Date</th>
              <th>Details</th>
              <th>Branch</th>
              <th className="num">Claim</th>
              <th className="num">Credited</th>
              <th className="num">Pending</th>
              <th>Remark in email</th>
            </tr>
          </thead>
          <tbody>
            {claims.length === 0 && (
              <tr>
                <td colSpan={10}>
                  <div className="empty">
                    <strong>No pending claims</strong>All claims for this selection are credited or rejected.
                  </div>
                </td>
              </tr>
            )}
            {claims.map((c) => (
              <tr key={c.key} className={selected.has(c.key) ? "is-selected" : undefined}>
                <td>
                  <input type="checkbox" name="claim" value={c.key} aria-label={`Select ${c.number}`} checked={selected.has(c.key)} onChange={() => toggle(c.key)} />
                </td>
                <td>{c.module}</td>
                <td className="fw-bold">{c.number}</td>
                <td>{formatDate(c.date)}</td>
                <td>{c.detail}</td>
                <td>{c.branch}</td>
                <td className="num">{money(c.claimValue)}</td>
                <td className="num">{money(c.creditValue)}</td>
                <td className="num text-orange fw-bold">{money(c.pendingValue)}</td>
                <td>{c.preSettlement ? <span className="badge tone-blue">{c.remark}</span> : c.remark}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card-body">
        <div className="form-grid">
          <div className={`field field-wide${state.fieldErrors?.subject ? " field-error" : ""}`}>
            <label htmlFor="subject">Subject</label>
            <input id="subject" name="subject" className="input" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
            {state.fieldErrors?.subject && <span className="field-msg">{state.fieldErrors.subject}</span>}
          </div>
          <div className="field field-wide">
            <label htmlFor="note">Additional note (optional)</label>
            <textarea id="note" name="note" className="textarea" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <div className="computed" style={{ marginTop: 14 }}>
          <div>
            <small>Selected claims</small>
            <b>{selected.size}</b>
          </div>
          <div>
            <small>Total value</small>
            <b>{money(totals.value)}</b>
          </div>
          <div>
            <small>Pending value</small>
            <b className="text-orange">{money(totals.pending)}</b>
          </div>
          <div>
            <small>Pre-settlement value</small>
            <b>{money(totals.preSettlement)}</b>
          </div>
          <div>
            <small>To</small>
            <b style={{ fontSize: 13 }}>{recipients?.to || "Not set"}</b>
          </div>
          <div>
            <small>CC</small>
            <b style={{ fontSize: 13 }}>{recipients?.cc || "—"}</b>
          </div>
        </div>
        <div className="form-footer">
          <button data-busy={pending || undefined} type="submit" className="btn btn-primary" disabled={pending || selected.size === 0 || !recipients?.to}>
            {pending ? "Preparing…" : `Prepare follow-up email (${selected.size})`}
          </button>
        </div>
      </div>
    </form>
  );
}
