"use client";

import Link from "@/components/AppLink";
import { useEffect, useRef } from "react";
import type { Popup } from "@/lib/action-state";

/** Pop-up with a message and a few details (e.g. the vehicle is already in another dealer's DMS). */
export function InfoPopup({ popup, onClose }: { popup: Popup; onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ok.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal info-popup" role="alertdialog" aria-modal="true" aria-labelledby="info-popup-title" aria-describedby="info-popup-msg" onClick={(e) => e.stopPropagation()}>
        <div className="info-popup-head">
          <span className="info-popup-icon" aria-hidden="true">
            !
          </span>
          <h2 id="info-popup-title">{popup.title}</h2>
        </div>
        <p id="info-popup-msg">{popup.message}</p>
        {popup.rows.length > 0 && (
          <dl className="info-popup-rows">
            {popup.rows.map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd>{r.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="info-popup-actions">
          {popup.href && (
            <Link href={popup.href} className="btn btn-secondary">
              {popup.hrefLabel ?? "Open"}
            </Link>
          )}
          <button ref={ok} type="button" className="btn btn-primary" onClick={onClose}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
