"use client";

import { useActionState, useState } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";
import { WEEKDAYS } from "@/lib/attendance";

export interface SettingsDefaults {
  weeklyOff: number[];
  effectiveFrom: string;
  geofenceEnabled: boolean;
  latitude: string;
  longitude: string;
  radiusM: string;
  maxAccuracyM: string;
  outsidePolicy: "review" | "reject";
  qrEnabled: boolean;
  branchCanManage: boolean;
  branchCanSeeSalary: boolean;
  shiftStart: string;
  shiftEnd: string;
  graceMin: string;
}

function Check({ name, label, defaultChecked, hint }: { name: string; label: string; defaultChecked: boolean; hint?: string }) {
  return (
    <div className="field">
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 500 }}>
        <input type="checkbox" name={name} defaultChecked={defaultChecked} /> {label}
      </label>
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

/** Weekly off, GPS radius, branch QR and branch permissions of one branch. */
export function AttendanceSettingsForm({ action, defaults }: { action: (prev: ActionState, formData: FormData) => Promise<ActionState>; defaults: SettingsDefaults }) {
  const [state, formAction, pending] = useActionState(action, initialActionState);
  const [lat, setLat] = useState(defaults.latitude);
  const [lng, setLng] = useState(defaults.longitude);
  const [geoNote, setGeoNote] = useState("");
  const errors = state.fieldErrors ?? {};
  const err = (k: string) => (errors[k] ? <span className="field-msg">{errors[k]}</span> : null);

  function useHere() {
    if (!navigator.geolocation) return setGeoNote("This browser cannot read the location.");
    setGeoNote("Reading location…");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLat(p.coords.latitude.toFixed(6));
        setLng(p.coords.longitude.toFixed(6));
        setGeoNote(`Location filled (accuracy about ${Math.round(p.coords.accuracy)} m). Save to keep it.`);
      },
      () => setGeoNote("Location permission was refused or the location is not available."),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  return (
    <form action={formAction}>
      <div className="form-section">
        <div className="form-section-title">Weekly off (paid; not counted in actual working days)</div>
        <div className="form-grid">
          <div className={`field field-wide${errors.weeklyOff ? " field-error" : ""}`}>
            <label>Weekly-off day(s)</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
              {WEEKDAYS.map((d, i) => (
                <label key={d} style={{ display: "flex", gap: 6, alignItems: "center", fontWeight: 500 }}>
                  <input type="checkbox" name="weeklyOff" value={i} defaultChecked={defaults.weeklyOff.includes(i)} /> {d}
                </label>
              ))}
            </div>
            {err("weeklyOff")}
          </div>
          <div className={`field${errors.effectiveFrom ? " field-error" : ""}`}>
            <label htmlFor="as-eff">Effective from</label>
            <input id="as-eff" name="effectiveFrom" type="date" className="input" defaultValue={defaults.effectiveFrom} />
            <span className="field-hint">A change applies from this date; earlier dates keep the old weekly off. Final salary slips are never changed.</span>
            {err("effectiveFrom")}
          </div>
        </div>
      </div>
      <div className="form-section">
        <div className="form-section-title">Shift timing (only to show Late punch in / Early punch out; no salary deduction)</div>
        <div className="form-grid">
          <div className={`field${errors.shiftStart ? " field-error" : ""}`}>
            <label htmlFor="as-ss">Shift start</label>
            <input id="as-ss" name="shiftStart" type="time" className="input" defaultValue={defaults.shiftStart} />
            {err("shiftStart")}
          </div>
          <div className={`field${errors.shiftEnd ? " field-error" : ""}`}>
            <label htmlFor="as-se">Shift end</label>
            <input id="as-se" name="shiftEnd" type="time" className="input" defaultValue={defaults.shiftEnd} />
            {err("shiftEnd")}
          </div>
          <div className={`field${errors.graceMin ? " field-error" : ""}`}>
            <label htmlFor="as-gr">Grace (minutes)</label>
            <input id="as-gr" name="graceMin" className="input" inputMode="numeric" defaultValue={defaults.graceMin} />
            <span className="field-hint">Leave the times empty to turn the flags off.</span>
            {err("graceMin")}
          </div>
        </div>
      </div>
      <div className="form-section">
        <div className="form-section-title">Location at punch in / out</div>
        <div className="form-grid">
          <Check
            name="geofenceEnabled"
            label="Check that the employee is at the branch when punching"
            defaultChecked={defaults.geofenceEnabled}
            hint="The location is saved at every punch, with or without this check. It is read only at that moment, never tracked during the day."
          />
          <div className={`field${errors.latitude ? " field-error" : ""}`}>
            <label htmlFor="as-lat">Branch latitude</label>
            <input id="as-lat" name="latitude" className="input" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="e.g. 28.613939" />
            {err("latitude")}
          </div>
          <div className={`field${errors.longitude ? " field-error" : ""}`}>
            <label htmlFor="as-lng">Branch longitude</label>
            <input id="as-lng" name="longitude" className="input" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="e.g. 77.209023" />
            {err("longitude")}
          </div>
          <div className="field">
            <label>&nbsp;</label>
            <button type="button" className="btn btn-secondary" onClick={useHere}>
              Use my current location
            </button>
            {Number(lat) !== 0 && Number(lng) !== 0 && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && (
              <a className="field-hint" href={`https://www.google.com/maps?q=${Number(lat)},${Number(lng)}`} target="_blank" rel="noopener noreferrer">
                Check this point in Google Maps
              </a>
            )}
            {geoNote && <span className="field-hint">{geoNote}</span>}
          </div>
          <div className={`field${errors.radiusM ? " field-error" : ""}`}>
            <label htmlFor="as-rad">Allowed radius (metres)</label>
            <input id="as-rad" name="radiusM" className="input" inputMode="numeric" defaultValue={defaults.radiusM} />
            <span className="field-hint">150 m is a starting suggestion; set what suits the branch.</span>
            {err("radiusM")}
          </div>
          <div className={`field${errors.maxAccuracyM ? " field-error" : ""}`}>
            <label htmlFor="as-acc">Accept GPS readings accurate to (metres)</label>
            <input id="as-acc" name="maxAccuracyM" className="input" inputMode="numeric" defaultValue={defaults.maxAccuracyM} />
            <span className="field-hint">Less accurate readings are not marked verified.</span>
            {err("maxAccuracyM")}
          </div>
          <div className="field">
            <label htmlFor="as-pol">Outside the radius, low accuracy or location refused</label>
            <select id="as-pol" name="outsidePolicy" className="select" defaultValue={defaults.outsidePolicy}>
              <option value="review">Save the punch for manager review</option>
              <option value="reject">Reject the punch (use manual attendance)</option>
            </select>
          </div>
        </div>
      </div>
      <div className="form-section">
        <div className="form-section-title">Branch QR (optional second check)</div>
        <div className="form-grid">
          <Check
            name="qrEnabled"
            label="Employees must scan the branch QR to punch"
            defaultChecked={defaults.qrEnabled}
            hint="Open “Branch QR Screen” on a screen at the branch. The code changes every 30 seconds and expires in about two minutes, so a photo of it cannot be reused later."
          />
        </div>
      </div>
      <div className="form-section">
        <div className="form-section-title">Branch login permissions (Admin department)</div>
        <div className="form-grid">
          <Check name="branchCanManage" label="Branch may enter and approve manual attendance" defaultChecked={defaults.branchCanManage} />
          <Check name="branchCanSeeSalary" label="Branch may see salaries and run payroll" defaultChecked={defaults.branchCanSeeSalary} />
        </div>
      </div>
      {state.error && <div className="notice notice-error">{state.error}</div>}
      {state.ok && state.message && <div className="notice notice-success">{state.message}</div>}
      <div className="form-footer">
        <button data-busy={pending || undefined} type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save settings"}
        </button>
      </div>
    </form>
  );
}
