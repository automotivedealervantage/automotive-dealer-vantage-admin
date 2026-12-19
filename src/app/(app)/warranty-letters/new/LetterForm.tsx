"use client";

import Link from "@/components/AppLink";
import { useState, useTransition } from "react";
import { WarrantyLetter } from "@/components/WarrantyLetter";
import type { ActionState } from "@/lib/action-state";
import type { WarrantyLetter as Letter } from "@/lib/types";
import { WARRANTY_LETTER_TYPES } from "@/lib/warrantyLetter";
import { createWarrantyLetterAction, lookupLetterVehicleAction } from "@/server/modules/warrantyLetters.actions";

type Recipient = { id: string; name: string; address: string };
type Details = { customerName: string; mobile: string; registrationNo: string; model: string };
const EMPTY: Details = { customerName: "", mobile: "", registrationNo: "", model: "" };
const DETAIL_FIELDS: { key: keyof Details; label: string; max: number; mode?: "numeric" }[] = [
  { key: "customerName", label: "Customer name", max: 120 },
  { key: "mobile", label: "Mobile", max: 10, mode: "numeric" },
  { key: "registrationNo", label: "Registration no.", max: 15 },
  { key: "model", label: "Vehicle model", max: 120 },
];

export function LetterForm(props: {
  dealerId: string;
  recipients: Recipient[];
  recipientsHref: string;
  branches: { value: string; label: string }[];
  fixedBranch: string;
  sender: Letter["sender"];
  today: string;
}) {
  const { dealerId, recipients, branches } = props;
  const [type, setType] = useState(WARRANTY_LETTER_TYPES[0].type as string);
  const [recipientId, setRecipientId] = useState(recipients.length === 1 ? recipients[0].id : "");
  const [branchId, setBranchId] = useState(props.fixedBranch || (branches.length === 1 ? branches[0].value : ""));
  const [frame, setFrame] = useState("");
  // the frame number the details below belong to ("" = not searched yet)
  const [searched, setSearched] = useState("");
  const [source, setSource] = useState("");
  const [found, setFound] = useState<Details>(EMPTY);
  const [typed, setTyped] = useState<Details>(EMPTY);
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();

  const recipient = recipients.find((r) => r.id === recipientId);
  const kind = WARRANTY_LETTER_TYPES.find((t) => t.type === type)!;
  const value = (k: keyof Details) => found[k] || typed[k];
  const stale = searched !== "" && frame.replace(/\s+/g, "").toUpperCase() !== searched;

  function search() {
    start(async () => {
      const r = await lookupLetterVehicleAction(dealerId, frame);
      setState(r.error || r.fieldErrors ? r : {});
      if (!r.data) return;
      const d = r.data;
      setSearched(d.frameNo);
      setFrame(d.frameNo);
      setSource(d.source);
      setFound(d.source ? { customerName: d.customerName, mobile: d.mobile, registrationNo: d.registrationNo, model: d.model } : EMPTY);
      setTyped(EMPTY);
    });
  }

  function generate() {
    start(async () => {
      const r = await createWarrantyLetterAction(dealerId, { type, recipientId, branchId, frameNo: searched, ...typed });
      // success navigates to the letter; only errors come back
      setState(r);
    });
  }

  const err = (k: string) => state.fieldErrors?.[k] && <span className="field-msg">{state.fieldErrors[k]}</span>;
  const ready = !!recipient && !!branchId && !!searched && !stale && !!value("customerName") && !!value("model");

  return (
    <div className="stack">
      {state.error && (
        <div className="notice notice-error" role="alert">
          {state.error}
        </div>
      )}
      <section className="card">
        <div className="card-body">
          <div className="form-section">
            <div className="form-section-title">1. Letter</div>
            <div className="form-grid">
              <div className="field">
                <span className="label">Type</span>
                <div className="wl-types" role="radiogroup" aria-label="Letter type">
                  {WARRANTY_LETTER_TYPES.map((t) => (
                    <label key={t.type} className="check">
                      <input type="radio" name="type" checked={type === t.type} onChange={() => setType(t.type)} /> {t.label}
                    </label>
                  ))}
                </div>
                {err("type")}
              </div>
              <div className="field">
                <label htmlFor="recipientId">To (vendor / recipient)</label>
                <select id="recipientId" className="select" value={recipientId} onChange={(e) => setRecipientId(e.target.value)}>
                  <option value="">Select…</option>
                  {recipients.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <span className="field-hint">
                  {recipients.length ? "Missing one? " : "No recipients yet. "}
                  <Link href={props.recipientsHref}>Add recipient</Link>
                </span>
                {err("recipientId")}
              </div>
              {!props.fixedBranch && (
                <div className="field">
                  <label htmlFor="branchId">Branch</label>
                  <select id="branchId" className="select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                    <option value="">Select…</option>
                    {branches.map((b) => (
                      <option key={b.value} value={b.value}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
          <div className="form-section">
            <div className="form-section-title">2. Vehicle</div>
            <form
              className="wl-search"
              onSubmit={(e) => {
                e.preventDefault();
                search();
              }}
            >
              <div className="field">
                <label htmlFor="frameNo">Frame / chassis no.</label>
                <input id="frameNo" className="input" value={frame} maxLength={30} style={{ textTransform: "uppercase" }} onChange={(e) => setFrame(e.target.value)} placeholder="Full frame number" />
                {err("frameNo")}
              </div>
              <button type="submit" className="btn btn-secondary" disabled={pending || !frame.trim()}>
                Search
              </button>
            </form>
            {searched && !stale && (
              <>
                <p className={`notice ${source ? "notice-success" : "notice-warn"}`} role="status">
                  {source ? `Found in ${source}. Fill only what is missing.` : "Not found in Vehicle Master. Enter the details below (Vehicle Master is not changed)."}
                </p>
                <div className="form-grid">
                  {DETAIL_FIELDS.map((f) => (
                    <div className="field" key={f.key}>
                      <label htmlFor={f.key}>
                        {f.label}
                        {(f.key === "customerName" || f.key === "model") && <span className="req"> *</span>}
                      </label>
                      <input
                        id={f.key}
                        className="input"
                        value={value(f.key)}
                        readOnly={!!found[f.key]}
                        maxLength={f.max}
                        inputMode={f.mode}
                        style={{ textTransform: f.key === "mobile" ? undefined : "uppercase" }}
                        onChange={(e) => setTyped({ ...typed, [f.key]: f.key === "mobile" ? e.target.value.replace(/\D/g, "") : e.target.value })}
                      />
                      {err(f.key)}
                    </div>
                  ))}
                </div>
              </>
            )}
            {stale && <p className="field-hint">Frame number changed: press Search again.</p>}
          </div>
          <div className="form-footer">
            <button type="button" className="btn btn-primary" data-busy={pending || undefined} disabled={pending || !ready} onClick={generate}>
              Generate letter
            </button>
            <span className="field-hint">Saves the letter with the next number, then opens it to print or save as PDF.</span>
          </div>
        </div>
      </section>
      <section className="card">
        <div className="card-body">
          <div className="form-section-title">Preview</div>
          <div className="wl-paper">
            <WarrantyLetter
              l={{
                letterNo: `${kind.prefix}/…`,
                letterDate: props.today,
                subject: kind.subject,
                recipientName: recipient?.name ?? "(choose the recipient)",
                recipientAddress: recipient?.address ?? "",
                sender: props.sender,
                customerName: value("customerName").toUpperCase(),
                mobile: value("mobile"),
                registrationNo: value("registrationNo").toUpperCase(),
                frameNo: searched,
                model: value("model").toUpperCase(),
              }}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
