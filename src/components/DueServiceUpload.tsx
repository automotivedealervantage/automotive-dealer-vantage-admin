"use client";

import { useState, useTransition } from "react";
import { formatDate, isValidDate } from "@/lib/dates";
import { DUE_SERVICE_COLUMNS, type DueServiceState, type DueServiceStatus } from "@/lib/dueServiceUpload";
import { count } from "@/lib/format";
import type { AlertGate } from "@/lib/action-state";
import { withAlertReason } from "@/lib/vehicleAlerts";
import { AlertGatePopup } from "./AlertGatePopup";
import type { Column, Row } from "@/lib/table";
import { DataTable } from "./DataTable";
import { Icon } from "./Icon";
import { ScopeSelects, type ScopeChoice } from "./ScopeSelects";
import { Badge, Card, Notice, Stats } from "./ui";

const columns: Column[] = [
  { key: "row", label: "Excel row", type: "number" },
  { key: "frameNo", label: "Frame no.", type: "mono" },
  { key: "jobCardDate", label: "Job card date" },
  { key: "jobType", label: "Job type" },
  { key: "service", label: "Due service" },
  { key: "status", label: "Result", type: "badge" },
  { key: "reason", label: "Reason", wrap: true },
];

const FILTERS = ["All", "Updated", "Skipped", "Failed"] as const;

function saveReport(report: { name: string; data: string }) {
  const bytes = Uint8Array.from(atob(report.data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = report.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Select file -> preview (nothing saved) -> confirm -> result. */
export function DueServiceUpload({ action, scopeMode, scope }: { action: (formData: FormData) => Promise<DueServiceState>; scopeMode: "super" | "dealer" | "branch"; scope: ScopeChoice }) {
  const [state, setState] = useState<DueServiceState>({});
  const [pending, start] = useTransition();
  const [step, setStep] = useState<"preview" | "confirm">("preview");
  const [file, setFile] = useState<File | null>(null);
  const [dealerId, setDealerId] = useState("");
  const [filter, setFilter] = useState<"All" | DueServiceStatus>("All");

  // active alerts of vehicles in the file: the same confirmation is sent again with the reason
  const [gate, setGate] = useState<AlertGate | null>(null);

  function run(next: "preview" | "confirm", reason = "") {
    if (!file) return;
    let fd = new FormData();
    fd.set("file", file);
    fd.set("dealerId", dealerId);
    fd.set("step", next);
    if (next === "confirm") fd.set("fileHash", state.fileHash ?? "");
    if (gate && reason) fd = withAlertReason(fd, gate, reason);
    setStep(next);
    start(async () => {
      let result: DueServiceState;
      try {
        result = await action(fd);
      } catch {
        result = {
          error: next === "confirm" ? "The connection was lost. Check the file again: services already updated will show as completed." : "The file could not be sent. Select it again and retry.",
          fileName: file.name,
        };
      }
      setGate(result.alertGate ?? null);
      if (result.alertGate) return; // the preview stays on screen
      setState(result);
      setFilter("All");
    });
  }

  const s = state.summary;
  const preview = state.phase === "preview";
  const label = (status: string) => (preview && status === "Updated" ? "Will update" : status);
  const rows: Row[] = (state.rows ?? [])
    .filter((r) => filter === "All" || r.status === filter)
    .map((r) => ({
      id: String(r.row),
      row: r.row,
      frameNo: r.frameNo,
      jobCardDate: isValidDate(r.jobCardDate) ? formatDate(r.jobCardDate) : r.jobCardDate,
      jobType: r.jobType,
      service: r.service,
      status: label(r.status),
      reason: r.reason,
    }));

  return (
    <div className="stack">
      {gate && <AlertGatePopup key={gate.submitId} gate={gate} pending={pending} onCancel={() => setGate(null)} onContinue={(reason) => run("confirm", reason)} />}
      <Card title="1. Select file" description="Only Frame No, Job Card Date and Job Type are read. Every other column is ignored.">
        <form
          className="stack"
          style={{ gap: 14 }}
          onChange={(e) => {
            const t = e.target as unknown as HTMLInputElement;
            if (t.name === "dealerId") setDealerId(t.value);
            if (t.name === "file") setFile(t.files?.[0] ?? null);
            setState({}); // an earlier preview is never confirmed for another file or dealer
          }}
          onSubmit={(e) => {
            e.preventDefault();
            run("preview");
          }}
        >
          <fieldset className="form-grid" disabled={pending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            {scopeMode === "super" && <ScopeSelects mode={scopeMode} options={scope} dealerName="dealerId" required hideBranch />}
            <div className="field">
              <label htmlFor="file">Excel file (.xlsx, max 4 MB, 2,000 rows)</label>
              <input id="file" name="file" type="file" className="input" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
            </div>
          </fieldset>
          <div>
            <button className="btn btn-primary" type="submit" data-busy={(pending && step === "preview") || undefined} disabled={pending || !file}>
              {pending && step === "preview" ? "Checking…" : "Check file & preview"}
            </button>
          </div>
          {!pending && (state.phase || state.missing) && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <b>{state.fileName}</b>
              {DUE_SERVICE_COLUMNS.map((c) => {
                const missing = state.missing?.includes(c.label);
                return <Badge key={c.key} tone={missing ? "red" : "green"} value={`${c.label}: ${missing ? "missing" : "found"}`} />;
              })}
            </div>
          )}
        </form>
      </Card>

      {!pending && state.error && <Notice kind="error">{state.error}</Notice>}
      {!pending && state.phase === "done" && s && (
        <Notice kind={s.updated ? "success" : "warn"}>
          {s.updated ? `${count(s.updated)} due service(s) marked Completed.` : "No due service was updated."} {count(s.skipped)} skipped, {count(s.failed)} failed. Batch {state.batchId}.
        </Notice>
      )}

      {(!pending || step === "confirm") && s && (
        <>
          <Stats
            items={[
              { label: "Total rows", value: count(s.total), tone: "blue" },
              ...(preview ? [{ label: "Valid rows", value: count(s.valid), tone: "teal" as const, sub: "complete, Free / Paid Service" }] : []),
              { label: label("Updated"), value: count(s.updated), tone: "green" },
              { label: "Skipped", value: count(s.skipped), tone: "orange", sub: `${count(s.duplicates)} duplicate, ${count(s.review)} need review` },
              { label: "Failed", value: count(s.failed), tone: "red" },
            ]}
          />
          {preview && (
            <Card title="2. Confirm" description="Nothing is saved yet. Check the rows below first.">
              <button
                type="button"
                className="btn btn-success"
                data-busy={pending || undefined}
                disabled={pending || !s.updated}
                onClick={() => {
                  if (window.confirm(`Mark ${s.updated} due service(s) as Completed with the Job Card Date as service date?`)) run("confirm");
                }}
              >
                {pending ? "Updating… please wait" : s.updated ? `Confirm and update ${count(s.updated)} service(s)` : "No row can be updated"}
              </button>
            </Card>
          )}
          <Card
            flush
            title={preview ? "Preview" : "Result"}
            actions={
              state.report && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => saveReport(state.report!)}>
                  <Icon name="download" size={15} /> Download report
                </button>
              )
            }
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "12px 16px" }}>
              {FILTERS.map((f) => (
                <button key={f} type="button" className={`btn btn-sm ${filter === f ? "btn-primary" : "btn-secondary"}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {label(f)} ({count({ All: s.total, Updated: s.updated, Skipped: s.skipped, Failed: s.failed }[f])})
                </button>
              ))}
            </div>
            <DataTable key={`${state.phase}-${filter}`} columns={columns} rows={rows} emptyText="No rows." initialPageSize={50} />
          </Card>
        </>
      )}
    </div>
  );
}
