"use client";

import Link from "@/components/AppLink";
import { useActionState, useEffect, useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { initialActionState, type ActionState, type AlertGate, type FormCheck, type Popup } from "@/lib/action-state";
import { todayIST } from "@/lib/dates";
import { isRegNo, money, normalizeRegNo } from "@/lib/format";
import {
  isFieldRequired,
  isFieldVisible,
  normalizeOptions,
  num,
  type FieldDef,
  type FormSection,
  type FormValues,
  type Option,
} from "@/lib/forms";
import { accidentAmounts, autoClaimStatus, claimExtraCredit, claimPending, otherClaimView } from "@/lib/rules";
import type { OtherClaim } from "@/lib/types";
import { jobCardStatus } from "@/lib/wpr";
import { lookupDealerByCode, lookupVehicleByFrame, lookupVehicleByPlate, type LookupKey, type PlateLookup } from "@/server/lookup.actions";
import { withAlertReason } from "@/lib/vehicleAlerts";
import { AlertGatePopup } from "./AlertGatePopup";
import { ClaimScan } from "./ClaimScan";
import { InfoPopup } from "./InfoPopup";
import { PlateScan } from "./PlateScan";
import { ScopeSelects, type ScopeChoice } from "./ScopeSelects";

export type CalcKind = "claim" | "otherClaim" | "accident" | "jobCard";

/**
 * Lookup on one field that fills others: a frame number (Vehicle Master /
 * Service Tracker) or a dealer code (dealer name and city).
 */
export interface AutofillConfig {
  field: string;
  map: Partial<Record<LookupKey, string>>;
  source?: "frame" | "dealerCode";
}

/**
 * Live server check while the form is filled (e.g. the vehicle already has an
 * open job card, or is in another dealer's DMS): runs shortly after one of
 * `fields` changes, can hide select options and show a pop-up.
 */
export interface FormCheckConfig {
  fields: string[];
  action: (values: Record<string, string>, branchId: string) => Promise<FormCheck>;
}

export interface FormScope {
  mode: "super" | "dealer" | "branch";
  options: ScopeChoice;
  /** BRANCH users: their own branch id (for dependent options) */
  fixedBranch?: string;
}

function Computed({ kind, v }: { kind: CalcKind; v: FormValues }) {
  let items: { label: string; value: string; tone?: string }[] = [];
  if (kind === "claim") {
    const pending = claimPending(num(v.claimValue), num(v.creditValue), num(v.rejectionValue));
    items = [
      { label: "Pending value", value: money(pending), tone: pending > 0 ? "text-orange" : "text-green" },
      { label: "Extra credit", value: money(claimExtraCredit(num(v.claimValue), num(v.creditValue), num(v.rejectionValue))) },
      { label: "Suggested status", value: autoClaimStatus(num(v.claimValue), num(v.creditValue), num(v.rejectionValue)) },
    ];
  } else if (kind === "otherClaim") {
    const view = otherClaimView({
      claimValue: num(v.claimValue),
      creditValue: num(v.creditValue),
      rejectionValue: num(v.rejectionValue),
      claimSent: (v.claimSent as "Yes" | "No") || "No",
      claimSentDate: v.claimSentDate ?? "",
      creditDate: v.creditDate ?? "",
    } as OtherClaim);
    items = [
      { label: "Pending value", value: money(view.pendingValue), tone: view.pendingValue > 0 ? "text-orange" : "text-green" },
      { label: "Extra credit", value: money(view.extraCreditValue) },
      { label: "Claim status", value: view.claimStatus },
      { label: "No. of days", value: String(view.noOfDays) },
    ];
  } else if (kind === "jobCard") {
    const closing = v.workStatus === "Closed";
    const status = jobCardStatus({ ...v, jobCompletedDate: v.workStatus, closedDate: closing ? "today" : "" });
    const next: Record<string, string> = {
      Unallocated: "Assign a technician",
      Allocated: "Set the job status to Job Complete",
      "Job Complete": "Set the job status to Closed when the vehicle is delivered",
      Closed: "Vehicle delivered",
      Cancelled: "Cancelled",
    };
    // Same rules as the server: a later step without the earlier ones is not saved.
    let blocked = "";
    if (v.workStatus && !(v.technicianId || v.technician)) blocked = "Assign a technician first";
    if (status === "Cancelled") blocked = "";
    items = [
      { label: "Status (automatic)", value: blocked ? "Not valid yet" : status },
      { label: "Next step", value: blocked || (next[status] ?? "—") },
    ];
  } else if (kind === "accident") {
    const a = accidentAmounts({
      insuranceShareAmount: num(v.insuranceShareAmount),
      customerShareAmount: num(v.customerShareAmount),
      insurancePayAmount: num(v.insurancePayAmount),
      customerPayAmount: num(v.customerPayAmount),
    });
    const shares = num(v.insuranceShareAmount) + num(v.customerShareAmount);
    const bill = num(v.finalBillAmount);
    items = [
      { label: "Insurance pending", value: money(a.insurancePending), tone: a.insurancePending > 0 ? "text-orange" : undefined },
      { label: "Customer pending", value: money(a.customerPending), tone: a.customerPending > 0 ? "text-orange" : undefined },
      { label: "Insurance extra", value: money(a.insuranceExtra) },
      { label: "Customer extra", value: money(a.customerExtra) },
      {
        label: "Shares vs final bill",
        value: bill > 0 ? `${money(shares)} / ${money(bill)}` : "Final bill not entered",
        tone: bill > 0 && Math.abs(shares - bill) > 1 ? "text-red" : undefined,
      },
    ];
  }
  return (
    <div className="computed" aria-live="polite">
      {items.map((i) => (
        <div key={i.label}>
          <small>{i.label}</small>
          <b className={i.tone}>{i.value}</b>
        </div>
      ))}
    </div>
  );
}

function FieldInput({
  f,
  value,
  onChange,
  options,
  error,
  required,
  note,
  onBlur,
  parentMissing,
}: {
  f: FieldDef;
  value: string;
  onChange: (v: string) => void;
  options: Option[];
  error?: string;
  required: boolean;
  /** live message under the field (e.g. frame number lookup result) */
  note?: string;
  onBlur?: () => void;
  /** dependent select whose parent (e.g. branch) is not chosen yet */
  parentMissing?: boolean;
}) {
  const id = `fld-${f.name}`;
  const common = {
    id,
    name: f.name,
    required,
    readOnly: f.readOnly,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-err` : f.hint ? `${id}-hint` : undefined,
  } as const;
  let control: ReactNode;
  switch (f.type) {
    case "select":
      control = (
        <select {...common} className="select" value={value} disabled={f.readOnly} onChange={(e) => onChange(e.target.value)}>
          <option value="">{options.length ? "Select…" : parentMissing ? (f.dependsOn === "branchId" ? "Select branch first…" : "Select the field above first…") : "None set up yet"}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {value && !options.some((o) => o.value === value) && <option value={value}>{value}</option>}
        </select>
      );
      break;
    case "checkbox":
      control = (
        <label className="check">
          <input {...common} type="checkbox" value="Yes" checked={value === "Yes"} disabled={f.readOnly} onChange={(e) => onChange(e.target.checked ? "Yes" : "")} /> {f.placeholder ?? f.label}
        </label>
      );
      break;
    case "textarea":
      control = <textarea {...common} className="textarea" rows={3} maxLength={f.maxLength ?? 2000} value={value} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} />;
      break;
    default: {
      const type =
        f.type === "number" || f.type === "money"
          ? "number"
          : f.type === "date"
            ? "date"
            : f.type === "datetime"
              ? "datetime-local"
              : f.type === "time"
                ? "time"
                : f.type === "email"
                ? "email"
                : f.type === "mobile"
                  ? "tel"
                  : f.type === "password"
                    ? "password"
                    : "text";
      control = (
        <input
          {...common}
          className="input"
          type={type}
          value={value}
          placeholder={f.placeholder}
          maxLength={type === "text" || type === "tel" || type === "email" || type === "password" ? f.maxLength ?? (f.type === "mobile" ? 10 : 200) : undefined}
          step={f.type === "money" ? "0.01" : f.type === "number" ? "1" : undefined}
          min={f.type === "money" || f.type === "number" ? f.min ?? 0 : undefined}
          max={f.type === "date" && f.notFuture ? todayIST() : f.max}
          inputMode={f.type === "money" ? "decimal" : f.type === "number" || f.type === "mobile" ? "numeric" : undefined}
          autoComplete={f.type === "password" ? "new-password" : f.suggest ? undefined : "off"}
          list={f.suggest ? `${id}-list` : undefined}
          onBlur={onBlur}
          onChange={(e) => onChange(f.uppercase ? e.target.value.toUpperCase() : e.target.value)}
        />
      );
    }
  }
  if (f.readOnly && f.type === "select") {
    // disabled selects are not submitted; keep the value in the form
    control = (
      <>
        {control}
        <input type="hidden" name={f.name} value={value} />
      </>
    );
  }
  return (
    <div className={`field${f.wide || f.type === "textarea" ? " field-wide" : ""}${error ? " field-error" : ""}`}>
      <label htmlFor={id}>
        {f.label}
        {required && <span className="req"> *</span>}
      </label>
      {control}
      {f.suggest && (
        <datalist id={`${id}-list`}>
          {options.map((o) => (
            <option key={o.value} value={o.value} />
          ))}
        </datalist>
      )}
      {f.hint && !error && !note && (
        <span className="field-hint" id={`${id}-hint`}>
          {f.hint}
        </span>
      )}
      {note && !error && (
        <span className="field-hint field-note" id={`${id}-hint`} role="status">
          {note}
        </span>
      )}
      {error && (
        <span className="field-msg" id={`${id}-err`}>
          {error}
        </span>
      )}
    </div>
  );
}

export function EntityForm({
  sections,
  action,
  defaults = {},
  scope,
  dynamicOptions = {},
  calc,
  submitLabel = "Save",
  cancelHref,
  hidden,
  children,
  danger,
  autofill,
  branchFields,
  check,
  clearOnSuccess,
  confirm,
  claimScan,
  plateScan,
  presets,
}: {
  sections: FormSection[];
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  defaults?: FormValues;
  /** shown on create forms: dealer/branch selection (names dealerId / branchId) */
  scope?: FormScope;
  dynamicOptions?: Record<string, Option[]>;
  calc?: CalcKind;
  submitLabel?: string;
  cancelHref?: string;
  hidden?: Record<string, string>;
  children?: ReactNode;
  danger?: boolean;
  /** fill vehicle & customer fields from the frame number */
  autofill?: AutofillConfig;
  /** per-branch field changes, e.g. { jobCardNo: { "<branchId>": { readOnly: true }, "*": {...} } } */
  branchFields?: Record<string, Record<string, Partial<FieldDef>>>;
  check?: FormCheckConfig;
  /** fields emptied after a successful save (e.g. a password) */
  clearOnSuccess?: string[];
  /** asked before saving when this field is filled with a new value */
  confirm?: { field: string; message: string };
  /** offer to fill the form from a photo / PDF of the claim paper */
  claimScan?: boolean;
  /** find the vehicle by registrationNo too, typed or from a photo of its number plate (needs `autofill` on frameNo) */
  plateScan?: boolean;
  /** choosing one of these values in `field` fills other fields; what was typed stays */
  presets?: { field: string; values: Record<string, FormValues> };
}) {
  const [state, formAction] = useActionState(action, initialActionState);
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState<FormValues>(defaults);
  const [branchId, setBranchId] = useState<string>(scope?.fixedBranch ?? defaults.branchId ?? "");
  const errors = state.fieldErrors ?? {};
  const [lookupNote, setLookupNote] = useState("");
  const presetOf = (v?: string) => presets?.values[(v ?? "").trim().replace(/\s+/g, " ").toUpperCase()] ?? {};
  const filled = useRef<Set<string>>(new Set(Object.entries(presetOf(presets && defaults[presets.field])).flatMap(([k, v]) => (v && defaults[k] === v ? [k] : []))));
  const lookupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLookup = useRef("");
  const [plateNote, setPlateNote] = useState("");
  const plateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPlate = useRef("");
  const [popup, setPopup] = useState<Popup | null>(null);
  // active alerts of the vehicle: the same form is sent again with the reason
  const [gate, setGate] = useState<AlertGate | null>(null);
  const lastSubmit = useRef<FormData | null>(null);
  const [hiddenOptions, setHiddenOptions] = useState<Record<string, string[]>>({});
  const checkKey = check ? JSON.stringify(check.fields.map((f) => values[f] ?? "")) : "";
  const initialCheckKey = useRef(checkKey);
  const lastPopupKey = useRef("");

  useEffect(() => {
    if (!state.ok || !clearOnSuccess?.length) return;
    const t = setTimeout(() => setValues((prev) => ({ ...prev, ...Object.fromEntries(clearOnSuccess.map((f) => [f, ""])) })), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only after a save
  }, [state]);

  useEffect(() => {
    if (!check || check.fields.every((f) => !(values[f] ?? "").trim())) {
      const t = setTimeout(() => setHiddenOptions({}), 0);
      return () => clearTimeout(t);
    }
    let cancelled = false;
    const key = checkKey;
    const t = setTimeout(async () => {
      const r = await check.action(Object.fromEntries(check.fields.map((f) => [f, values[f] ?? ""])), branchId).catch(() => null);
      if (cancelled || !r) return;
      const hide = r.hide ?? {};
      setHiddenOptions(hide);
      // a choice that is no longer allowed is cleared (an existing record keeps its saved value)
      setValues((prev) => {
        let next = prev;
        for (const [field, gone] of Object.entries(hide)) {
          if (prev[field] && gone.includes(prev[field]) && prev[field] !== defaults[field]) next = { ...next, [field]: "" };
        }
        return next;
      });
      // pop-up once per record found, and not for the values a record was opened with
      const found = r.popup ? JSON.stringify(r.popup) : "";
      if (r.popup && key !== initialCheckKey.current && found !== lastPopupKey.current) setPopup(r.popup);
      lastPopupKey.current = found;
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when the checked values or the branch change
  }, [checkKey, branchId]);

  async function runLookup(frame: string, branch: string) {
    if (!autofill) return;
    const key = `${frame}|${branch}`;
    const byCode = autofill.source === "dealerCode";
    if (frame.replace(/\s/g, "").length < (byCode ? 2 : 5) || key === lastLookup.current) return;
    lastLookup.current = key;
    const r = await (byCode ? lookupDealerByCode(frame, branch) : lookupVehicleByFrame(frame, branch)).catch(() => null);
    if (!r || lastLookup.current !== key) return;
    setLookupNote(r.message);
    const found = r.values ?? {};
    if (!r.found) {
      // another vehicle: values auto-filled for the earlier frame number are cleared (typed values stay).
      // Worked out outside the state updater, which may run twice.
      const stale = new Set(filled.current);
      const fills = Object.entries(autofill.map).flatMap(([k, field]) => {
        const v = found[k as LookupKey];
        return field && v && (stale.has(field) || !values[field]) ? [[field, v] as const] : [];
      });
      filled.current = new Set(fills.map(([field]) => field));
      setValues((prev) => {
        const next = { ...prev };
        for (const field of stale) next[field] = "";
        for (const [field, v] of fills) next[field] = v;
        return next;
      });
      return;
    }
    setValues((prev) => {
      const next = { ...prev };
      for (const [k, field] of Object.entries(autofill.map)) {
        const v = found[k as LookupKey];
        if (!field || !v) continue;
        // never overwrite what the user typed; replace only empty or earlier auto-filled values
        if (!prev[field] || filled.current.has(field)) {
          next[field] = v;
          filled.current.add(field);
        }
      }
      return next;
    });
  }

  /** Values read from a claim paper or a preset: what was typed stays; what an earlier paper filled goes. */
  function fillFrom(read: FormValues) {
    const earlier = new Set(filled.current);
    const fills = Object.entries(read).filter(([field]) => earlier.has(field) || !values[field]);
    filled.current = new Set(fills.map(([field]) => field));
    setValues((prev) => ({ ...prev, ...Object.fromEntries([...earlier].map((field) => [field, ""])), ...Object.fromEntries(fills) }));
  }

  /** Vehicle found from its number plate: its numbers replace what is there, other typed values stay. */
  function fillFromPlate(registrationNo: string, vehicle: PlateLookup) {
    if (plateTimer.current) clearTimeout(plateTimer.current);
    lastPlate.current = `${registrationNo}|${branchId}`;
    setPlateNote("");
    if (lookupTimer.current) clearTimeout(lookupTimer.current);
    if (!vehicle.found && values.frameNo && !filled.current.has("frameNo")) return setValues((prev) => ({ ...prev, registrationNo }));
    // no second lookup for the same frame number
    lastLookup.current = `${vehicle.frameNo}|${branchId}`;
    setLookupNote("");
    const read: FormValues = { registrationNo, ...(vehicle.frameNo ? { frameNo: vehicle.frameNo } : {}) };
    for (const field of Object.keys(read)) filled.current.add(field);
    for (const [k, field] of Object.entries(autofill?.map ?? {})) {
      const v = vehicle.values?.[k as LookupKey];
      if (field && v) read[field] = v;
    }
    fillFrom(read);
    // a number that found nothing belongs to no other vehicle: a later frame number must not clear it
    if (!vehicle.found) filled.current.delete("registrationNo");
  }

  /** Registration number typed by the user: a frame number typed by the user is never replaced. */
  function fillFromTyped(registrationNo: string, vehicle: PlateLookup) {
    const typedFrame = !filled.current.has("frameNo") && (values.frameNo ?? "").replace(/\s/g, "");
    if (typedFrame && vehicle.found && vehicle.frameNo && vehicle.frameNo !== typedFrame) return setPlateNote(`${registrationNo} is saved for frame no. ${vehicle.frameNo}. Check both numbers.`);
    fillFromPlate(registrationNo, vehicle);
    filled.current.delete("registrationNo");
    setPlateNote(vehicle.message);
  }

  // the answer takes a moment: what is typed meanwhile must count as typed
  const latestTyped = useRef(fillFromTyped);
  useEffect(() => {
    latestTyped.current = fillFromTyped;
  });

  async function runPlateLookup(input: string, branch: string) {
    const registrationNo = normalizeRegNo(input);
    const key = `${registrationNo}|${branch}`;
    if (!plateScan || !isRegNo(registrationNo) || key === lastPlate.current) return;
    lastPlate.current = key;
    setPlateNote("Finding the vehicle…");
    const r = await lookupVehicleByPlate(registrationNo, branch).catch(() => null);
    if (lastPlate.current !== key) return;
    if (r) return latestTyped.current(registrationNo, r);
    lastPlate.current = "";
    setPlateNote("The vehicle could not be looked up. Enter the details, or try again.");
  }

  function fieldDef(f: FieldDef): FieldDef {
    const per = branchFields?.[f.name];
    if (!per) return f;
    return { ...f, ...(per[branchId] ?? per["*"] ?? {}) };
  }

  const ctx = useMemo<FormValues>(() => ({ ...values, branchId }), [values, branchId]);

  // Sections as tabs: the user sees one category at a time instead of one long page.
  const panels = sections
    .map((section, i) => {
      const fields = section.fields.filter((f) => isFieldVisible(f, ctx));
      return { key: `s${i}`, title: section.title ?? "", fields, errors: fields.filter((f) => errors[f.name]).length };
    })
    .filter((p) => p.fields.length > 0);
  const tabbed = panels.length > 1 && sections.every((sec) => !!sec.title);
  const [active, setActive] = useState(0);
  const current = Math.min(active, Math.max(panels.length - 1, 0));
  // after a failed save, open the first tab that has something to correct
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (state.popup) setPopup(state.popup);
    setGate(state.alertGate ?? null);
    const firstError = panels.findIndex((p) => p.errors > 0);
    if (firstError >= 0) setActive(firstError);
  }

  function set(name: string, v: string) {
    filled.current.delete(name);
    if (autofill && name === autofill.field) {
      setLookupNote("");
      if (lookupTimer.current) clearTimeout(lookupTimer.current);
      if (v.length >= (autofill.source === "dealerCode" ? 3 : 10)) lookupTimer.current = setTimeout(() => void runLookup(v, branchId), 600);
    }
    if (plateScan && name === "registrationNo") {
      setPlateNote("");
      lastPlate.current = "";
      if (plateTimer.current) clearTimeout(plateTimer.current);
      // a shorter number may still be being typed: it is looked up when the field is left
      if (/\d{4}$|BH\d{4}[A-Z]{1,2}$/.test(normalizeRegNo(v))) plateTimer.current = setTimeout(() => void runPlateLookup(v, branchId), 600);
    }
    setValues((prev) => {
      const next = { ...prev, [name]: v };
      // a dependent select must be chosen again when its parent changes
      for (const f of sections.flatMap((s) => s.fields)) if (f.dependsOn === name && prev[name] !== v) next[f.name] = "";
      return next;
    });
    if (name === presets?.field) fillFrom(presetOf(v));
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const asked = confirm ? String(fd.get(confirm.field) ?? "") : "";
    if (confirm && asked && asked !== (defaults[confirm.field] ?? "") && !window.confirm(confirm.message)) return;
    lastSubmit.current = fd;
    startTransition(() => formAction(fd));
  }

  function continueWithReason(reason: string) {
    if (!gate || !lastSubmit.current) return;
    const fd = withAlertReason(lastSubmit.current, gate, reason);
    startTransition(() => formAction(fd));
  }

  function optionsFor(f: FieldDef): Option[] {
    const hide = hiddenOptions[f.name];
    const all = (f.dynamic ? dynamicOptions[f.name] ?? [] : normalizeOptions(f.options)).filter((o) => !hide?.includes(o.value));
    if (!f.dependsOn) return all;
    const parent = f.dependsOn === "branchId" ? ctx.branchId : ctx[f.dependsOn];
    return all.filter((o) => o.group === parent);
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      {gate && <AlertGatePopup key={gate.submitId} gate={gate} pending={pending} onCancel={() => setGate(null)} onContinue={continueWithReason} />}
      {popup && <InfoPopup popup={popup} onClose={() => setPopup(null)} />}
      {state.error && (
        <div className="notice notice-error" role="alert" style={{ marginBottom: 14 }}>
          {state.error}
        </div>
      )}
      {state.ok && state.message && (
        <div className="notice notice-success" role="status" style={{ marginBottom: 14 }}>
          {state.message}
        </div>
      )}
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}

      {scope && scope.mode !== "branch" && (
        <div className="form-section">
          <div className="form-section-title">Dealer & branch</div>
          <div className="form-grid">
            <ScopeSelects
              mode={scope.mode}
              options={scope.options}
              dealerName="dealerId"
              branchName="branchId"
              defaultDealer={defaults.dealerId ?? ""}
              defaultBranch={defaults.branchId ?? ""}
              required
              errors={errors}
              onBranchChange={(b) => {
                setBranchId(b);
                if (!values.frameNo) void runPlateLookup(values.registrationNo ?? "", b);
                // dependent selects must be re-chosen for the new branch
                setValues((prev) => {
                  const next = { ...prev };
                  for (const f of sections.flatMap((s) => s.fields)) if (f.dependsOn === "branchId") next[f.name] = "";
                  return next;
                });
              }}
            />
          </div>
        </div>
      )}

      {claimScan && <ClaimScan fields={sections.flatMap((s) => s.fields)} values={values} couriers={(dynamicOptions.courierName ?? []).map((o) => o.value)} onRead={fillFrom} onUse={set} />}

      {plateScan && <PlateScan branchId={branchId} onVehicle={fillFromPlate} />}

      {tabbed && (
        <div className="section-tabs" role="tablist" aria-label="Form sections">
          {panels.map((p, i) => (
            <button key={p.key} type="button" role="tab" id={`tab-${p.key}`} aria-selected={i === current} aria-controls={`panel-${p.key}`} className="section-tab" onClick={() => setActive(i)}>
              {p.title}
              {p.errors > 0 && (
                <span className="tab-dot" aria-label={`${p.errors} to correct`}>
                  {p.errors}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {panels.map(({ key, title, fields }, i) => {
        return (
          <div className="form-section" key={key} id={tabbed ? `panel-${key}` : undefined} role={tabbed ? "tabpanel" : undefined} aria-labelledby={tabbed ? `tab-${key}` : undefined} hidden={tabbed && i !== current}>
            {title && !tabbed && <div className="form-section-title">{title}</div>}
            <div className="form-grid">
              {fields.map(fieldDef).map((f) => (
                <FieldInput
                  key={f.name}
                  f={f}
                  value={values[f.name] ?? ""}
                  onChange={(v) => set(f.name, v)}
                  options={f.type === "select" ? optionsFor(f) : f.suggest ? dynamicOptions[f.name] ?? [] : []}
                  error={errors[f.name]}
                  required={isFieldRequired(f, ctx)}
                  note={autofill?.field === f.name ? lookupNote : plateScan && f.name === "registrationNo" ? plateNote : undefined}
                  onBlur={autofill?.field === f.name ? () => void runLookup(values[f.name] ?? "", branchId) : plateScan && f.name === "registrationNo" ? () => void runPlateLookup(values[f.name] ?? "", branchId) : undefined}
                  parentMissing={!!f.dependsOn && !(f.dependsOn === "branchId" ? ctx.branchId : ctx[f.dependsOn])}
                />
              ))}
            </div>
          </div>
        );
      })}

      {calc && (
        <div className="form-section">
          <div className="form-section-title">Calculated (updates as you type)</div>
          <Computed kind={calc} v={values} />
        </div>
      )}

      {children}

      <div className="form-footer">
        {tabbed && current > 0 && (
          <button type="button" className="btn btn-ghost" onClick={() => setActive(current - 1)}>
            ← {panels[current - 1].title}
          </button>
        )}
        {tabbed && current < panels.length - 1 && (
          <button type="button" className="btn btn-secondary" onClick={() => setActive(current + 1)}>
            Next: {panels[current + 1].title} →
          </button>
        )}
        {cancelHref && (
          <Link href={cancelHref} className="btn btn-ghost">
            Cancel
          </Link>
        )}
        <button data-busy={pending || undefined} type="submit" className={`btn ${danger ? "btn-danger" : "btn-primary"}`} disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}
