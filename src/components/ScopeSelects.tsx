"use client";

import { useState } from "react";

export interface ScopeChoice {
  dealers: { id: string; code: string; name: string }[];
  branches: { id: string; dealerId: string; code: string; name: string }[];
}

/**
 * Dealer -> branch dependent selects.
 *  - mode "super": dealer + branch (both optional for filters, required for forms)
 *  - mode "dealer": branch of own dealer only
 *  - mode "branch": nothing to choose (own branch is enforced on the server)
 */
export function ScopeSelects({
  mode,
  options,
  dealerName = "dealer",
  branchName = "branch",
  defaultDealer = "",
  defaultBranch = "",
  required = false,
  errors,
  onBranchChange,
  hideBranch = false,
}: {
  mode: "super" | "dealer" | "branch";
  options: ScopeChoice;
  dealerName?: string;
  branchName?: string;
  defaultDealer?: string;
  defaultBranch?: string;
  required?: boolean;
  errors?: Record<string, string>;
  onBranchChange?: (branchId: string) => void;
  hideBranch?: boolean;
}) {
  const [dealer, setDealer] = useState(mode === "dealer" ? options.dealers[0]?.id ?? "" : defaultDealer);
  const [branch, setBranch] = useState(defaultBranch);
  if (mode === "branch") return null;

  const branches = options.branches.filter((b) => (dealer ? b.dealerId === dealer : !required));
  return (
    <>
      {mode === "super" && (
        <div className={`field${errors?.[dealerName] ? " field-error" : ""}`}>
          <label htmlFor={`f-${dealerName}`}>
            Dealer{required && <span className="req"> *</span>}
          </label>
          <select
            id={`f-${dealerName}`}
            name={dealerName}
            className="select"
            value={dealer}
            required={required}
            onChange={(e) => {
              setDealer(e.target.value);
              setBranch("");
              onBranchChange?.("");
            }}
          >
            <option value="">{required ? "Select dealer…" : "All dealers"}</option>
            {options.dealers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>
          {errors?.[dealerName] && <span className="field-msg">{errors[dealerName]}</span>}
        </div>
      )}
      {!hideBranch && (
      <div className={`field${errors?.[branchName] ? " field-error" : ""}`}>
        <label htmlFor={`f-${branchName}`}>
          Branch{required && <span className="req"> *</span>}
        </label>
        <select
          id={`f-${branchName}`}
          name={branchName}
          className="select"
          value={branch}
          required={required}
          onChange={(e) => {
            setBranch(e.target.value);
            onBranchChange?.(e.target.value);
          }}
        >
          <option value="">{required ? (mode === "super" && !dealer ? "Select dealer first…" : "Select branch…") : "All branches"}</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.code})
            </option>
          ))}
        </select>
        {errors?.[branchName] && <span className="field-msg">{errors[branchName]}</span>}
      </div>
      )}
    </>
  );
}
