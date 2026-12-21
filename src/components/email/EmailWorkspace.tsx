"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "@/components/AppLink";
import { EmailHtml } from "@/components/email/EmailHtml";
import { Card, Notice } from "@/components/ui";
import { formatDate, todayIST } from "@/lib/dates";
import type { ComposeInput, ComposeResult, DraftEdit, EmailDraft, SendOutcome, SendResult } from "@/lib/email-draft";

export interface PickerModule {
  key: string;
  label: string;
  rule: string;
  /** configured To for this module ("" = entered when sending) */
  to: string;
}

export interface PickerRecord {
  key: string;
  module: string;
  reference: string;
  date: string;
  branch: string;
  status: string;
  summary: string;
}

const SHOW_MAX = 300;

function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The one common Email Follow-up workspace: pick modules, pick records from each,
 * review the emails (grouped by recipient), edit, preview and send.
 */
export function EmailWorkspace({
  dealerId,
  branch,
  modules,
  selectedModules,
  records,
  picked,
  sender,
  prepare,
  send,
}: {
  dealerId: string;
  branch: string;
  modules: PickerModule[];
  selectedModules: string[];
  records: PickerRecord[];
  /** record opened from its own screen: selected and prepared at once */
  picked?: string;
  sender: { usable: boolean; message: string };
  prepare: (input: ComposeInput) => Promise<ComposeResult>;
  send: (input: ComposeInput & { requestId: string }) => Promise<SendResult>;
}) {
  const router = useRouter();
  const [moduleChoice, setModuleChoice] = useState<Set<string>>(new Set(selectedModules));
  const [selected, setSelected] = useState<Set<string>>(new Set(picked ? [picked] : []));
  const [drafts, setDrafts] = useState<EmailDraft[] | null>(null);
  const [edits, setEdits] = useState<Record<string, DraftEdit>>({});
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [results, setResults] = useState<{ list: SendOutcome[]; repeated: boolean } | null>(null);
  const [busy, setBusy] = useState<"" | "load" | "prepare" | "send">("");
  const [pending, start] = useTransition();
  const working = pending || busy !== "";

  const loaded = useMemo(() => modules.filter((m) => selectedModules.includes(m.key)), [modules, selectedModules]);
  const byModule = useMemo(() => {
    const map = new Map<string, PickerRecord[]>();
    for (const r of records) map.set(r.module, [...(map.get(r.module) ?? []), r]);
    return map;
  }, [records]);
  const counts = loaded.map((m) => ({ ...m, count: (byModule.get(m.key) ?? []).filter((r) => selected.has(r.key)).length })).filter((m) => m.count);
  const moduleChanged = moduleChoice.size !== selectedModules.length || selectedModules.some((m) => !moduleChoice.has(m));

  function loadModules() {
    const params = new URLSearchParams(window.location.search);
    if (moduleChoice.size) params.set("modules", [...moduleChoice].join(","));
    else params.delete("modules");
    params.delete("pick");
    setSelected(new Set());
    setDrafts(null);
    setResults(null);
    setBusy("load");
    start(() => {
      router.push(`/email-followups?${params.toString()}`);
      setBusy("");
    });
  }

  function input(withEdits: boolean): ComposeInput {
    return { dealerId, branch, keys: [...selected], edits: withEdits && drafts ? drafts.map((d) => edits[d.key] ?? d) : null };
  }

  function runPrepare(withEdits: boolean) {
    setError("");
    setBusy("prepare");
    start(async () => {
      const res = await prepare(input(withEdits));
      setBusy("");
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDrafts(res.drafts);
      setEdits(Object.fromEntries(res.drafts.map((d) => [d.key, { key: d.key, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, intro: d.intro, closing: d.closing, nextFollowUpDate: d.nextFollowUpDate, followUpNote: d.followUpNote }])));
      setDirty(false);
      setConfirm(false);
      setResults(null);
      if (!withEdits) setRequestId(newRequestId());
    });
  }

  useEffect(() => {
    if (!picked) return;
    const t = setTimeout(() => runPrepare(false), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when opened for one record
  }, []);

  function runSend() {
    if (!drafts) return;
    setError("");
    setBusy("send");
    start(async () => {
      const res = await send({ ...input(true), requestId });
      setBusy("");
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setResults({ list: res.results, repeated: res.repeated });
      router.refresh();
    });
  }

  function edit(key: string, field: keyof DraftEdit, value: string) {
    setEdits((prev) => ({ ...prev, [key]: { ...prev[key], [field]: value } }));
    setDirty(true);
    setConfirm(false);
  }

  function changeSelection(next: Set<string>) {
    setSelected(next);
    if (drafts) {
      // the selection changed: the emails must be prepared again
      setDrafts(null);
      setResults(null);
    }
  }

  const missingTo = drafts?.filter((d) => !(edits[d.key]?.to ?? d.to).trim()) ?? [];
  const manual = drafts?.filter((d) => !d.configured || (edits[d.key]?.to ?? d.to) !== d.to) ?? [];

  return (
    <div className="stack">
      {/* ---------- 1. modules ---------- */}
      <Card title="1. Modules" description="Tick one or more modules, then load their records. Each module lists only the records its own rule allows.">
        {modules.length === 0 ? (
          <Notice kind="info">Your login has no module that can be followed up by email.</Notice>
        ) : (
          <div className="email-modules">
            {modules.map((m) => (
              <label key={m.key} className={`email-module${moduleChoice.has(m.key) ? " is-on" : ""}`}>
                <input
                  type="checkbox"
                  checked={moduleChoice.has(m.key)}
                  onChange={() =>
                    setModuleChoice((prev) => {
                      const next = new Set(prev);
                      if (next.has(m.key)) next.delete(m.key);
                      else next.add(m.key);
                      return next;
                    })
                  }
                />
                <span>
                  <b>{m.label}</b>
                  <small>{m.rule}</small>
                  <small className={m.to || m.key === "courier" ? "text-green" : "text-orange"}>{m.to ? `To: ${m.to}` : m.key === "courier" ? "To: the email of each courier company" : "No recipient set: enter it when sending"}</small>
                </span>
              </label>
            ))}
          </div>
        )}
        <div className="form-footer">
          <button type="button" className="btn btn-primary" data-busy={busy === "load" || undefined} disabled={working || !moduleChoice.size || !dealerId} onClick={loadModules}>
            {busy === "load" ? "Loading…" : moduleChanged || !selectedModules.length ? `Load records (${moduleChoice.size} module${moduleChoice.size === 1 ? "" : "s"})` : "Reload records"}
          </button>
        </div>
      </Card>

      {/* ---------- 2. records ---------- */}
      {loaded.length > 0 && (
        <>
          {loaded.map((m) => (
            <ModulePicker key={m.key} module={m} records={byModule.get(m.key) ?? []} selected={selected} onChange={changeSelection} />
          ))}
          <div className="email-selbar">
            <div>
              <b>{selected.size}</b> record{selected.size === 1 ? "" : "s"} selected
              {counts.length > 0 && <span className="text-mute"> · {counts.map((c) => `${c.label} ${c.count}`).join(" · ")}</span>}
            </div>
            <button type="button" className="btn btn-primary" data-busy={busy === "prepare" && !drafts ? true : undefined} disabled={working || !selected.size} onClick={() => runPrepare(false)}>
              {busy === "prepare" && !drafts ? "Preparing…" : drafts ? "Prepare again" : "Prepare emails"}
            </button>
          </div>
        </>
      )}

      {error && (
        <div className="notice notice-error" role="alert">
          {error}
        </div>
      )}

      {/* ---------- 3. emails ---------- */}
      {drafts && (
        <>
          <Notice kind="info">
            {drafts.length === 1
              ? "All selected records go to the same recipient, so they are sent as one email with a section per module."
              : `The selected records go to ${drafts.length} different recipients, so ${drafts.length} separate emails are sent. Each email holds only its own module's records.`}
          </Notice>
          {drafts.map((d, i) => {
            const e = edits[d.key] ?? d;
            return (
              <Card key={d.key} title={`Email ${i + 1} of ${drafts.length}: ${d.modules.map((m) => `${m.label} (${m.count})`).join(", ")}`} description={d.configured ? `To is taken from the ${d.key.startsWith("courier:") ? "list of courier companies or the" : "dealer's"} email recipients for this module.` : "No recipient is set for this module: enter the To address."}>
                <div className="form-grid">
                  <EmailField label="To" value={e.to} onChange={(v) => edit(d.key, "to", v)} required />
                  <EmailField label="CC" value={e.cc} onChange={(v) => edit(d.key, "cc", v)} />
                  <EmailField label="BCC" value={e.bcc} onChange={(v) => edit(d.key, "bcc", v)} />
                  <div className="field field-wide">
                    <label>Subject</label>
                    <input className="input" maxLength={200} value={e.subject} onChange={(ev) => edit(d.key, "subject", ev.target.value)} />
                  </div>
                  <div className="field field-wide">
                    <label>Opening</label>
                    <textarea className="textarea" rows={4} maxLength={4000} value={e.intro} onChange={(ev) => edit(d.key, "intro", ev.target.value)} />
                  </div>
                  <div className="field field-wide">
                    <label>Closing</label>
                    <textarea className="textarea" rows={4} maxLength={2000} value={e.closing} onChange={(ev) => edit(d.key, "closing", ev.target.value)} />
                    <span className="field-hint">The record tables come from the DMS records and cannot be edited here; change the record itself if a value is wrong.</span>
                  </div>
                  {d.modules.some((m) => m.key === "courier") && (
                    <>
                      <div className="field">
                        <label htmlFor={`next-${i}`}>Next follow-up date</label>
                        <input id={`next-${i}`} className="input" type="date" min={todayIST()} value={e.nextFollowUpDate} onChange={(ev) => edit(d.key, "nextFollowUpDate", ev.target.value)} />
                        <span className="field-hint">Optional. Your own reminder; not part of the email.</span>
                      </div>
                      <div className="field field-wide">
                        <label htmlFor={`note-${i}`}>Remarks (not sent)</label>
                        <input id={`note-${i}`} className="input" maxLength={500} value={e.followUpNote} onChange={(ev) => edit(d.key, "followUpNote", ev.target.value)} />
                      </div>
                    </>
                  )}
                </div>
                <div className="email-preview-head">
                  <b>Preview</b>
                  {dirty ? <span className="text-orange">Changed: update the preview to see the email as it will be sent.</span> : <span className="text-mute">Exactly as it will be sent.</span>}
                </div>
                <EmailHtml html={d.html} />
              </Card>
            );
          })}

          {/* ---------- 4. send ---------- */}
          <Card title="Send" description="Check who receives what before sending.">
            {!results && (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Email</th>
                        <th>To</th>
                        <th>Modules</th>
                        <th className="num">Records</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drafts.map((d, i) => (
                        <tr key={d.key}>
                          <td>{i + 1}</td>
                          <td>{(edits[d.key]?.to ?? d.to) || <span className="text-red">Not entered</span>}</td>
                          <td>{d.modules.map((m) => `${m.label} (${m.count})`).join(", ")}</td>
                          <td className="num">{d.records}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!sender.usable && (
                  <div style={{ marginTop: 12 }}>
                    <Notice kind="error">{sender.message}</Notice>
                  </div>
                )}
                {manual.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <Notice kind="warn">Some To addresses were entered or changed by hand. Each of those recipients will receive every record listed in their email.</Notice>
                  </div>
                )}
                <label className="check" style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <input type="checkbox" checked={confirm} onChange={(ev) => setConfirm(ev.target.checked)} disabled={dirty} />
                  <span>
                    I have checked the recipients and the {drafts.length === 1 ? "email" : `${drafts.length} emails`} above ({drafts.reduce((s, d) => s + d.records, 0)} records).
                  </span>
                </label>
                <div className="form-footer">
                  {dirty && (
                    <button type="button" className="btn btn-secondary" data-busy={busy === "prepare" || undefined} disabled={working} onClick={() => runPrepare(true)}>
                      {busy === "prepare" ? "Updating…" : "Update preview"}
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost" disabled={working} onClick={() => changeSelection(new Set())}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-busy={busy === "send" || undefined}
                    disabled={working || dirty || !confirm || missingTo.length > 0 || !sender.usable}
                    onClick={runSend}
                    title={dirty ? "Update the preview first" : missingTo.length ? "Enter every To address" : undefined}
                  >
                    {busy === "send" ? "Sending… keep this page open" : `Send ${drafts.length === 1 ? "email" : `${drafts.length} emails`}`}
                  </button>
                </div>
              </>
            )}
            {results && (
              <>
                {results.repeated && <Notice kind="info">These emails were already sent by an earlier click; nothing was sent again.</Notice>}
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Subject</th>
                        <th>To</th>
                        <th>Result</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {results.list.map((r) => (
                        <tr key={r.logId}>
                          <td>{r.subject}</td>
                          <td>{r.to}</td>
                          <td>
                            <span className={`badge ${r.status === "Sent" ? "tone-green" : "tone-red"}`}>{r.status}</span> {r.error && <span className="text-red">{r.error}</span>}
                          </td>
                          <td>
                            <Link href={`/email-followups/history/${r.logId}`}>Open</Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="form-footer">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setSelected(new Set());
                      setDrafts(null);
                      setResults(null);
                    }}
                  >
                    Start a new follow-up
                  </button>
                </div>
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function EmailField({ label, value, onChange, required }: { label: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  return (
    <div className={`field${required && !value.trim() ? " field-error" : ""}`}>
      <label>
        {label}
        {required && <span className="req"> *</span>}
      </label>
      <input className="input" type="text" inputMode="email" maxLength={1000} value={value} placeholder="name@example.com, …" onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function ModulePicker({ module, records, selected, onChange }: { module: PickerModule; records: PickerRecord[]; selected: Set<string>; onChange: (next: Set<string>) => void }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const statuses = useMemo(() => [...new Set(records.map((r) => r.status).filter(Boolean))].sort(), [records]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return records.filter((r) => (!status || r.status === status) && (!s || `${r.reference} ${r.summary} ${r.branch}`.toLowerCase().includes(s)));
  }, [records, q, status]);
  const visible = shown.slice(0, SHOW_MAX);
  const chosen = records.filter((r) => selected.has(r.key)).length;
  const allShown = visible.length > 0 && visible.every((r) => selected.has(r.key));

  function toggleAll() {
    const next = new Set(selected);
    for (const r of visible) {
      if (allShown) next.delete(r.key);
      else next.add(r.key);
    }
    onChange(next);
  }

  return (
    <Card title={`${module.label}: ${chosen} of ${records.length} selected`} description={module.rule} flush>
      <div className="email-picker-filters">
        <input className="input" type="search" placeholder={`Search ${module.label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Search ${module.label}`} />
        {statuses.length > 1 && (
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={`${module.label} status`}>
            <option value="">All statuses</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="table-wrap email-picker">
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input type="checkbox" aria-label={`Select all shown ${module.label}`} checked={allShown} onChange={toggleAll} disabled={!visible.length} />
              </th>
              <th>Reference</th>
              <th>Date</th>
              <th>Status</th>
              <th>Details</th>
              <th>Branch</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <div className="empty">
                    <strong>No records</strong>
                    {records.length ? "Nothing matches the search." : "No records of this module need a follow-up for this selection."}
                  </div>
                </td>
              </tr>
            )}
            {visible.map((r) => (
              <tr key={r.key} className={selected.has(r.key) ? "is-selected" : undefined}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Select ${r.reference}`}
                    checked={selected.has(r.key)}
                    onChange={() => {
                      const next = new Set(selected);
                      if (next.has(r.key)) next.delete(r.key);
                      else next.add(r.key);
                      onChange(next);
                    }}
                  />
                </td>
                <td className="fw-bold">{r.reference || "—"}</td>
                <td>{r.date ? formatDate(r.date) : "—"}</td>
                <td>{r.status}</td>
                <td>{r.summary}</td>
                <td>{r.branch}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > SHOW_MAX && <p className="field-hint" style={{ padding: "8px 16px" }}>Showing the first {SHOW_MAX} of {shown.length}. Use the search or the date filter above to narrow the list.</p>}
    </Card>
  );
}
