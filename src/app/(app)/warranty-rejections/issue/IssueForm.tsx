"use client";

import { useState } from "react";
import { issueNoticeAction } from "@/server/modules/warrantyRejections.actions";

interface Item {
  vehicleId: string;
  reviewed: string;
  customerName: string;
  vehicleNo: string;
  overdue: number;
  /** number of the notice already issued for this vehicle */
  existing: string;
  problem: string;
}
type Result = { id?: string; letterNo?: string; error?: string };

const API = "/api/warranty-rejections";

/** Issues the reviewed notices one by one and shows the result of each; failed ones can be tried again. */
export function IssueForm({ items }: { items: Item[] }) {
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [running, setRunning] = useState("");

  const todo = items.filter((i) => !results[i.vehicleId]?.id && !i.problem);
  const issued = items.map((i) => results[i.vehicleId]?.id).filter((id): id is string => !!id);
  const failed = todo.filter((i) => results[i.vehicleId]?.error).length;
  const needsReason = todo.some((i) => i.existing);

  async function run() {
    for (const i of todo) {
      setRunning(i.vehicleId);
      let r: Result;
      try {
        const res = await issueNoticeAction(i.vehicleId, i.reviewed, confirmed, i.existing ? reason : "");
        r = res.data?.id ? { id: res.data.id, letterNo: res.data.letterNo } : { error: res.error ?? "Not issued." };
      } catch {
        r = { error: "No answer from the server. Check Letter history before trying again." };
      }
      setResults((prev) => ({ ...prev, [i.vehicleId]: r }));
    }
    setRunning("");
  }

  const ids = issued.join(",");
  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>
            {items.length} selected{issued.length > 0 && ` · ${issued.length} issued`}
            {failed > 0 && ` · ${failed} failed`}
          </h2>
        </div>
        {issued.length > 0 && !running && (
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a className="btn btn-secondary btn-sm" href={`${API}/print?ids=${ids}`} target="_blank" rel="noopener">
              Print {issued.length > 1 ? "all" : ""}
            </a>
            <a className="btn btn-secondary btn-sm" href={issued.length > 1 ? `${API}/zip?ids=${ids}` : `${API}/pdf?ids=${ids}&download=1`} download>
              Download {issued.length > 1 ? "ZIP" : "PDF"}
            </a>
          </span>
        )}
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Customer</th>
              <th>Vehicle</th>
              <th className="num">Overdue</th>
              <th>Result</th>
              <th>Letter</th>
            </tr>
          </thead>
          <tbody aria-live="polite">
            {items.map((i) => {
              const r = results[i.vehicleId];
              return (
                <tr key={i.vehicleId}>
                  <td>{i.customerName}</td>
                  <td className="mono">{i.vehicleNo}</td>
                  <td className="num">{i.overdue}</td>
                  <td className="wrap">
                    {running === i.vehicleId ? (
                      "Issuing…"
                    ) : r?.id ? (
                      <span className="text-green">Issued: {r.letterNo}</span>
                    ) : r?.error || i.problem ? (
                      <span className="text-red">
                        {r?.error || i.problem}{" "}
                        {r?.error && (
                          <a href={`/warranty-rejections/issue?ids=${i.vehicleId}`} target="_blank" rel="noopener">
                            Check this vehicle again
                          </a>
                        )}
                      </span>
                    ) : i.existing ? (
                      `${i.existing} already issued; will be replaced`
                    ) : (
                      "Ready"
                    )}
                  </td>
                  <td>
                    {r?.id ? (
                      <a href={`${API}/pdf?ids=${r.id}&download=1`} download>
                        Download PDF
                      </a>
                    ) : (
                      <a href={`${API}/preview?ids=${i.vehicleId}`} target="_blank" rel="noopener">
                        Preview PDF
                      </a>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {todo.length > 0 && (
        <div className="card-body stack">
          {needsReason && (
            <div className="field">
              <label htmlFor="reissue">
                Reason for issuing again<span className="req"> *</span>
              </label>
              <input id="reissue" className="input" maxLength={300} value={reason} disabled={!!running} onChange={(e) => setReason(e.target.value)} />
              <span className="field-hint">The earlier letter of the vehicle is marked Replaced and stays in the history.</span>
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={confirmed} disabled={!!running} onChange={(e) => setConfirmed(e.target.checked)} /> I have checked the customer, vehicle, complete service history and the policy basis of {todo.length === 1 ? "this letter" : `these ${todo.length} letters`}.
          </label>
          <div>
            <button type="button" className="btn btn-primary" data-busy={!!running || undefined} disabled={!confirmed || !!running || (needsReason && !reason.trim())} onClick={run}>
              {running ? "Issuing…" : failed ? `Try ${todo.length} again` : todo.length === 1 ? "Issue letter" : `Issue ${todo.length} letters`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
