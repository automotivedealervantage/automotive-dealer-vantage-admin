"use client";

import { useId, useState } from "react";

/** A reading worse than this (a PC without GPS can be kilometres off) is not used as the branch location. */
const MAX_CAPTURE_ACCURACY_M = 100;

/** Latitude / longitude of a branch: captured on the spot, or typed / pasted from Google Maps. Form names: latitude, longitude. */
export function LocationFields({ latitude = "", longitude = "", errors = {} }: { latitude?: string; longitude?: string; errors?: Record<string, string> }) {
  const id = useId();
  const [lat, setLat] = useState(latitude);
  const [lng, setLng] = useState(longitude);
  const [note, setNote] = useState<{ text: string; bad?: boolean }>({ text: "" });
  const [reading, setReading] = useState(false);

  function capture() {
    if (!navigator.geolocation) return setNote({ text: "This browser cannot read the location. Enter the latitude and longitude.", bad: true });
    setReading(true);
    setNote({ text: "Reading location… Select Allow if the browser asks." });
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setReading(false);
        const acc = Math.round(p.coords.accuracy);
        if (acc > MAX_CAPTURE_ACCURACY_M) return setNote({ text: `The location is not exact enough (about ${acc} m off), so it was not used. Open this page on a phone at the branch with GPS on, or enter the latitude and longitude.`, bad: true });
        setLat(p.coords.latitude.toFixed(6));
        setLng(p.coords.longitude.toFixed(6));
        setNote({ text: `Location captured (accuracy about ${acc} m). Save to keep it.` });
      },
      () => {
        setReading(false);
        setNote({ text: "The location was refused or is not available. Allow it in the browser, or enter the latitude and longitude.", bad: true });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  /** Google Maps copies "28.613939, 77.209023" in one go */
  function type(v: string, set: (v: string) => void) {
    const pair = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v);
    if (pair) {
      setLat(pair[1]);
      setLng(pair[2]);
    } else set(v);
  }

  const point = lat.trim() && lng.trim() && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  const field = (name: "latitude" | "longitude", label: string, value: string, set: (v: string) => void, example: string) => (
    <div className={`field${errors[name] ? " field-error" : ""}`}>
      <label htmlFor={`${id}-${name}`}>{label}</label>
      <input id={`${id}-${name}`} name={name} className="input" autoComplete="off" value={value} onChange={(e) => type(e.target.value, set)} placeholder={`e.g. ${example}`} />
      {errors[name] && <span className="field-msg">{errors[name]}</span>}
    </div>
  );
  return (
    <>
      <div className="field field-wide">
        <button type="button" className="btn btn-secondary" style={{ justifySelf: "start" }} data-busy={reading || undefined} disabled={reading} onClick={capture}>
          {reading ? "Reading location…" : "Capture current location"}
        </button>
        <span className="field-hint">Press it only while you are at the branch. Or enter the latitude and longitude from Google Maps below.</span>
        {note.text && (
          <span className={note.bad ? "text-red" : "field-hint"} role="status">
            {note.text}
          </span>
        )}
      </div>
      {field("latitude", "Branch latitude", lat, setLat, "28.613939")}
      {field("longitude", "Branch longitude", lng, setLng, "77.209023")}
      {point && (
        <div className="field field-wide">
          <a href={`https://www.google.com/maps?q=${Number(lat)},${Number(lng)}`} target="_blank" rel="noopener noreferrer">
            Check this point in Google Maps
          </a>
        </div>
      )}
    </>
  );
}
