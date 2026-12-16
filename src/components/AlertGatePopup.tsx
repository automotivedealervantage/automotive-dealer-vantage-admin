"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AlertGate } from "@/lib/action-state";
import { formatDate, formatTimestamp } from "@/lib/dates";
import { MAX_REASON } from "@/lib/vehicleAlerts";
import { Badge } from "./ui";

/**
 * Shown before an entry or edit is saved for a vehicle with active alerts.
 * Nothing is saved until a reason is entered; the server checks it again.
 */
export function AlertGatePopup({ gate, pending, onContinue, onCancel }: { gate: AlertGate; pending: boolean; onContinue: (reason: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const total = gate.vehicles.reduce((n, v) => n + v.alerts.length, 0);

  useEffect(() => {
    box.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, pending]);

  function submit() {
    if (!reason.trim()) {
      setMissing(true);
      box.current?.focus();
      return;
    }
    onContinue(reason.trim());
  }

  const error = missing ? "Enter the reason to continue." : gate.error;
  return createPortal(
    <div className="modal-backdrop">
      <div className="modal info-popup alert-gate" role="alertdialog" aria-modal="true" aria-labelledby="alert-gate-title" aria-describedby="alert-gate-msg">
        <div className="info-popup-head">
          <span className="info-popup-icon" aria-hidden="true">
            !
          </span>
          <h2 id="alert-gate-title">
            {total} active alert{total === 1 ? "" : "s"} for {gate.vehicles.length === 1 ? "this vehicle" : `${gate.vehicles.length} vehicles`}
          </h2>
        </div>
        <p id="alert-gate-msg">Your entry is not saved yet. Enter the reason to continue. The alert stays Active until it is resolved.</p>
        {gate.vehicles.map((v) => (
          <section key={v.frameNo} className="alert-gate-vehicle">
            <dl className="info-popup-rows">
              {[
                ["Customer", v.customerName],
                ["Customer ID", v.customerId],
                ["Frame no.", v.frameNo],
                ["Registration no.", v.registrationNo],
                ["Model", v.model],
                ["Engine no.", v.engineNo],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value || "—"}</dd>
                </div>
              ))}
            </dl>
            <ul>
              {v.alerts.map((a) => (
                <li key={a.id}>
                  <b>{a.issue}</b> {a.overdue && <Badge value="Overdue" />}
                  <small>
                    {a.alertNo} · {a.department} / {a.employee}
                    {a.targetDate ? ` · target ${formatDate(a.targetDate)}` : ""} · since {formatTimestamp(a.createdAt)}
                  </small>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div className={`field${error ? " field-error" : ""}`}>
          <label htmlFor="alert-gate-reason">
            Reason for continuing<span className="req"> *</span>
          </label>
          <textarea
            id="alert-gate-reason"
            ref={box}
            className="textarea"
            rows={3}
            maxLength={MAX_REASON}
            value={reason}
            disabled={pending}
            aria-invalid={error ? true : undefined}
            onChange={(e) => {
              setReason(e.target.value);
              setMissing(false);
            }}
          />
          {error && (
            <span className="field-msg" role="alert">
              {error}
            </span>
          )}
        </div>
        <div className="info-popup-actions">
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={onCancel}>
            Cancel (do not save)
          </button>
          <button type="button" className="btn btn-primary" data-busy={pending || undefined} disabled={pending} onClick={submit}>
            {pending ? "Saving…" : "Save reason & continue"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
