"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import type { Column, Row } from "@/lib/table";
import { monthLabel } from "@/lib/wpr";
import type { ImportState } from "@/lib/wpr-import";
import { withAlertReason } from "@/lib/vehicleAlerts";
import { AlertGatePopup } from "../AlertGatePopup";
import { DataTable } from "../DataTable";
import { Icon } from "../Icon";
import { ScopeSelects, type ScopeChoice } from "../ScopeSelects";

const issueColumns: Column[] = [
  { key: "row", label: "Row", type: "number" },
  { key: "ref", label: "Reference", type: "mono" },
  { key: "level", label: "Type", type: "badge" },
  { key: "message", label: "Details", wrap: true },
];

/**
 * Two-step import: 1) Check file - validated and compared with what is
 * already saved, nothing written; 2) Import - the same file, saved in
 * transactions. Changing the file hides the Import button until it is
 * checked again.
 */
export function ImportForm({
  action,
  needsBranch,
  scopeMode,
  scope,
  referenceLabel,
  recordLabel,
}: {
  action: (prev: ImportState, formData: FormData) => Promise<ImportState>;
  needsBranch: boolean;
  scopeMode: "super" | "dealer" | "branch";
  scope: ScopeChoice;
  referenceLabel: string;
  recordLabel: string;
}) {
  const [state, run] = useActionState(action, {} as ImportState);
  const [pending, start] = useTransition();
  const [file, setFile] = useState<{ name: string; size: number; modified: number } | null>(null);
  const [checked, setChecked] = useState<{ name: string; size: number; modified: number; branch: string } | null>(null);
  const [branch, setBranch] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<"check" | "import" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // active alerts of vehicles in the file: the same import is sent again with the reason
  const lastSubmit = useRef<FormData | null>(null);
  const [dismissed, setDismissed] = useState(false);

  function submit(intent: "check" | "import") {
    const form = formRef.current;
    if (!form || !form.reportValidity()) return;
    const fd = new FormData(form);
    fd.set("intent", intent);
    if (intent === "import") {
      fd.set("checkedHash", state.fileHash ?? "");
      fd.set("confirmReplace", confirm ? "yes" : "");
    }
    setBusy(intent);
    lastSubmit.current = fd;
    setDismissed(false);
    if (intent === "check" && file) setChecked({ ...file, branch });
    start(() => run(fd));
  }

  const sameFile = !!file && !!checked && file.name === checked.name && file.size === checked.size && file.modified === checked.modified && checked.branch === branch;
  const c = state.counts;
  const canImport = !pending && sameFile && state.stage === "preview" && !!c && c.records > 0 && !state.error?.startsWith("This file is different");
  const needsConfirm = !!c && (c.update > 0 || !!state.previousImport);
  const done = state.stage === "done" && state.ok;
  const showResult = !pending && (state.error || state.stage);

  const lineColumns: Column[] = [
    { key: "ref", label: referenceLabel, type: "mono" },
    { key: "date", label: "Date", type: "date" },
    ...(scopeMode !== "branch" ? [{ key: "branch", label: "Branch" } as Column] : []),
    { key: "action", label: "Action", type: "badge" },
    ...(state.amountLabels?.[0]
      ? ([
          { key: "lines", label: "Rows", type: "number" },
          { key: "a", label: state.amountLabels[0], type: "money" },
          { key: "b", label: state.amountLabels[1], type: "money" },
          { key: "c", label: state.amountLabels[2], type: "money" },
        ] as Column[])
      : []),
    { key: "flags", label: "Review", wrap: true },
  ];
  const lineRows: Row[] = (state.lines ?? []).map((l, i) => ({ id: String(i), ...l }));
  const issueRows: Row[] = (state.issues ?? []).map((x, i) => ({ id: String(i), row: x.row || null, ref: x.ref, level: x.level === "error" ? "Rejected" : "Warning", message: x.message }));

  return (
    <div className="stack">
      {state.alertGate && !dismissed && (
        <AlertGatePopup
          key={state.alertGate.submitId}
          gate={state.alertGate}
          pending={pending}
          onCancel={() => setDismissed(true)}
          onContinue={(reason) => start(() => run(withAlertReason(lastSubmit.current!, state.alertGate!, reason)))}
        />
      )}
      <form ref={formRef} className="import-form" onSubmit={(e) => e.preventDefault()}>
        {needsBranch && scopeMode !== "branch" && (
          <div className="form-grid">
            <ScopeSelects mode={scopeMode} options={scope} dealerName="dealerId" branchName="branchId" required onBranchChange={setBranch} />
          </div>
        )}
        <label className={`dropzone ${file ? "has-file" : ""}`}>
          <input
            name="file"
            type="file"
            required
            accept=".xls,.xlsx,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              setFile(f ? { name: f.name, size: f.size, modified: f.lastModified } : null);
              setConfirm(false);
            }}
          />
          <Icon name="upload" size={22} />
          {file ? (
            <span>
              <strong>{file.name}</strong>
              <small>{file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1048576).toFixed(1)} MB`} · click to choose another file</small>
            </span>
          ) : (
            <span>
              <strong>Choose the export file</strong>
              <small>.xls, .xlsx or .csv, up to 4 MB and 10,000 rows</small>
            </span>
          )}
        </label>
        <div className="import-actions">
          <button data-busy={(pending && busy === "check") || undefined} type="button" className="btn btn-secondary" disabled={pending || !file} onClick={() => submit("check")}>
            <Icon name="check" size={15} /> {pending && busy === "check" ? "Checking…" : "1. Check file"}
          </button>
          {needsConfirm && canImport && (
            <label className="check confirm-check">
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
              <span>
                {c!.update > 0 ? `Update ${c!.update} existing ${recordLabel} with the values in this file` : "Import again"}
                {state.previousImport ? " (this exact file was imported before)" : ""}
              </span>
            </label>
          )}
          <button data-busy={(pending && busy === "import") || undefined} type="button" className="btn btn-primary" disabled={!canImport || (needsConfirm && !confirm)} onClick={() => submit("import")}>
            <Icon name="upload" size={15} />{" "}
            {pending && busy === "import" ? "Importing… keep this page open" : `2. Import${c ? ` ${c.insert + c.update} ${recordLabel}` : ""}`}
          </button>
        </div>
        {!sameFile && state.stage === "preview" && !pending && <p className="field-hint">The file or branch changed after the check. Check the file again before importing.</p>}
      </form>

      {showResult && state.error && (
        <div className="notice notice-error" role="alert">
          <Icon name="alert" size={17} />
          <div>
            {state.error}
            {state.missing && state.missing.length > 0 && (
              <ul className="plain-list">
                {state.missing.map((m) => (
                  <li key={m}>
                    Missing heading: <code>{m}</code>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {showResult && state.message && (
        <div className={`notice ${done ? "notice-success" : "notice-info"}`} role="status">
          <Icon name={done ? "check" : "info"} size={17} />
          <div>{state.message}</div>
        </div>
      )}
      {showResult && state.previousImport && state.stage === "preview" && (
        <div className="notice notice-warn">
          <Icon name="alert" size={17} />
          <div>
            This exact file was already imported on {new Date(state.previousImport.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} by {state.previousImport.by}. Importing it again does not
            double count: existing {recordLabel} are matched by {referenceLabel}.
          </div>
        </div>
      )}
      {showResult && c && (
        <>
          <div className="recon">
            <div>
              <small>Rows in file</small>
              <strong>{c.sourceRows.toLocaleString("en-IN")}</strong>
              <span>headings on row {state.headerRow}</span>
            </div>
            <div>
              <small>Section rows skipped</small>
              <strong>{c.sectionRows}</strong>
              <span>Invoiced, Cash, totals</span>
            </div>
            <div>
              <small>{recordLabel[0].toUpperCase() + recordLabel.slice(1)}</small>
              <strong>{c.records.toLocaleString("en-IN")}</strong>
              <span>
                {c.insert} new · {c.update} changed · {c.unchanged} same
              </span>
            </div>
            <div className={c.rejectedRows ? "is-bad" : ""}>
              <small>Rejected rows</small>
              <strong>{c.rejectedRows}</strong>
              <span>not imported</span>
            </div>
            <div className={c.warnings ? "is-warn" : ""}>
              <small>Warnings</small>
              <strong>{c.warnings}</strong>
              <span>imported, flagged</span>
            </div>
            <div>
              <small>Months</small>
              <strong>{state.months?.length ?? 0}</strong>
              <span>{(state.months ?? []).map((m) => monthLabel(m)).join(", ") || "—"}</span>
            </div>
          </div>
          {state.unknown && state.unknown.length > 0 && <p className="field-hint">Columns kept but not used: {state.unknown.join(", ")}.</p>}
          {issueRows.length > 0 && (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>Rejected rows and warnings</h2>
                  <p>Rejected rows are not imported; fix them in the file and import it again.</p>
                </div>
              </div>
              <DataTable columns={issueColumns} rows={issueRows} emptyText="No issues." initialPageSize={25} />
            </section>
          )}
          {lineRows.length > 0 && (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>{state.stage === "done" ? "Imported" : "Will be imported"}</h2>
                  <p>One line per {referenceLabel}; detail rows are added together.</p>
                </div>
              </div>
              <DataTable columns={lineColumns} rows={lineRows} emptyText="Nothing to import." initialPageSize={25} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
