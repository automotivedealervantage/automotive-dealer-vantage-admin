"use client";

import { useActionState, useRef, useState, useTransition, type FormEvent } from "react";
import type { Column, Row } from "@/lib/table";
import type { UploadState } from "@/lib/uploads";
import { withAlertReason } from "@/lib/vehicleAlerts";
import { AlertGatePopup } from "./AlertGatePopup";
import { DataTable } from "./DataTable";
import { ScopeSelects, type ScopeChoice } from "./ScopeSelects";
import { Card, Stats } from "./ui";

const resultColumns: Column[] = [
  { key: "row", label: "Excel row", type: "number" },
  { key: "ref", label: "Reference", type: "mono" },
  { key: "status", label: "Result", type: "badge" },
  { key: "message", label: "Details", wrap: true },
];

export function UploadForm({
  action,
  scopeMode,
  scope,
  dealerOnly,
}: {
  action: (prev: UploadState, formData: FormData) => Promise<UploadState>;
  scopeMode: "super" | "dealer" | "branch";
  scope: ScopeChoice;
  /** RTO: only the dealer is chosen */
  dealerOnly?: boolean;
}) {
  const [state, formAction] = useActionState(action, {} as UploadState);
  const [pending, start] = useTransition();
  const [fileName, setFileName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  // active alerts of vehicles in the file: the same upload is sent again with the reason
  const lastSubmit = useRef<FormData | null>(null);
  const [dismissed, setDismissed] = useState(false);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    lastSubmit.current = fd;
    setDismissed(false);
    start(() => formAction(fd));
  }

  const rows: Row[] = (state.results ?? []).map((r, i) => ({ id: String(i), row: r.row, ref: r.ref, status: r.status, message: r.message }));
  const s = state.summary;
  const showScope = scopeMode !== "branch" && !(scopeMode === "dealer" && dealerOnly);

  return (
    <div className="stack">
      {state.alertGate && !dismissed && (
        <AlertGatePopup
          key={state.alertGate.submitId}
          gate={state.alertGate}
          pending={pending}
          onCancel={() => setDismissed(true)}
          onContinue={(reason) => start(() => formAction(withAlertReason(lastSubmit.current!, state.alertGate!, reason)))}
        />
      )}
      <Card title="Upload file">
        <form onSubmit={submit} className="stack" style={{ gap: 14 }} encType="multipart/form-data">
          {showScope && (
            <div className="form-grid">
              <ScopeSelects mode={scopeMode} options={scope} dealerName="dealerId" branchName="branchId" required hideBranch={dealerOnly} />
            </div>
          )}
          <div className="field">
            <label htmlFor="file">Excel file (.xlsx, max 4 MB, 2,000 rows)</label>
            <input
              ref={fileRef}
              id="file"
              name="file"
              type="file"
              className="input"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              required
              onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")}
            />
          </div>
          <div>
            <button data-busy={pending || undefined} className="btn btn-primary" type="submit" disabled={pending || !fileName}>
              {pending ? "Uploading… please wait" : "Upload and process"}
            </button>
          </div>
        </form>
      </Card>

      {!pending && state.error && (
        <div className="notice notice-error" role="alert">
          {state.error}
        </div>
      )}
      {!pending && state.message && (
        <div className={`notice ${s && s.failed ? "notice-info" : "notice-success"}`} role="status">
          {state.message}
        </div>
      )}
      {!pending && s && (
        <>
          <Stats
            items={[
              { label: "Rows in file", value: String(s.total), tone: "blue", sub: state.fileName },
              { label: "Added", value: String(s.added), tone: "green" },
              { label: "Updated", value: String(s.updated), tone: "teal" },
              { label: "Skipped", value: String(s.skipped), tone: "orange" },
              { label: "Failed", value: String(s.failed), tone: "red" },
            ]}
          />
          <Card flush title="Row results">
            <DataTable columns={resultColumns} rows={rows} emptyText="No rows." initialPageSize={50} />
          </Card>
        </>
      )}
    </div>
  );
}
