"use client";

import { useActionState, useEffect, useState } from "react";
import { initialActionState } from "@/lib/action-state";
import { setBranchLocationAction } from "@/server/modules/attendanceSettings.actions";
import { LocationFields } from "./LocationFields";

/** Dashboard notice: branches without a location, with a pop-up to set it. */
export function BranchLocationNotice({ branches }: { branches: { id: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState("");
  const [state, formAction, pending] = useActionState(async (prev: typeof initialActionState, formData: FormData) => {
    const res = await setBranchLocationAction(prev, formData);
    if (res.ok) {
      setOpen(false);
      setPicked("");
    }
    return res;
  }, initialActionState);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pending]);

  const branchId = branches.length === 1 ? branches[0].id : picked;
  const names = branches.slice(0, 3).map((b) => b.label);
  return (
    <>
      {state.ok && state.message && (
        <div className="notice notice-success" role="status" style={{ marginBottom: 14 }}>
          {state.message}
        </div>
      )}
      {branches.length > 0 && (
        <div className="notice notice-warn" role="status" style={{ marginBottom: 18, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 260px" }}>
            <b>{branches.length === 1 ? "Branch location is not set" : `Location is not set for ${branches.length} branches`}</b>
            <div>
              {names.join(", ")}
              {branches.length > names.length ? ` and ${branches.length - names.length} more` : ""}. Until it is set, punches from outside the branch are not checked.
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
            Set location
          </button>
        </div>
      )}
      {open && branches.length > 0 && (
        <div className="modal-backdrop">
          <form action={formAction} className="modal info-popup" role="dialog" aria-modal="true" aria-labelledby="bl-title">
            <div className="info-popup-head">
              <h2 id="bl-title">Set branch location</h2>
            </div>
            <p>Punches within 100 m of this point are accepted. Punches from outside go to the manager for review.</p>
            <div className="form-grid">
              <div className="field field-wide">
                <label htmlFor="bl-branch">Branch</label>
                {branches.length === 1 ? (
                  <b>{branches[0].label}</b>
                ) : (
                  <select id="bl-branch" className="select" value={picked} onChange={(e) => setPicked(e.target.value)} required>
                    <option value="">Select branch…</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                )}
                <input type="hidden" name="branchId" value={branchId} />
              </div>
              {/* another branch starts empty again */}
              <LocationFields key={branchId} />
            </div>
            {state.error && (
              <div className="notice notice-error" role="alert" style={{ marginTop: 12 }}>
                {state.error}
              </div>
            )}
            <div className="info-popup-actions" style={{ marginTop: 16 }}>
              <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" data-busy={pending || undefined} disabled={pending}>
                {pending ? "Saving…" : "Save location"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
