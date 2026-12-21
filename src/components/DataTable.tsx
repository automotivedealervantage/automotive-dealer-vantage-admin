"use client";

import Link from "@/components/AppLink";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { ActionState } from "@/lib/action-state";
import { formatDate, formatDateTime, formatTimestamp } from "@/lib/dates";
import { count, money } from "@/lib/format";
import { toneFor, type CellValue, type Column, type Row } from "@/lib/table";
import { Icon, type IconName } from "./Icon";

/** A button that acts on the selected rows (server action receiving their ids). */
export type BulkAction = {
  label: string;
  action: (ids: string[]) => Promise<ActionState>;
  icon?: IconName;
  variant?: "secondary" | "success" | "danger";
  /** Asked before running; "{n}" is replaced by the number of selected rows. */
  confirm?: string;
};

const PAGE_SIZES = [10, 25, 50, 100];

function display(col: Column, value: CellValue | undefined) {
  if (value === null || value === undefined || value === "") return <span className="text-mute">—</span>;
  switch (col.type) {
    case "money":
      return money(Number(value));
    case "number":
      return count(Number(value));
    case "days":
      return `${count(Number(value))} d`;
    case "date":
      return formatDate(String(value));
    case "datetime":
      return formatDateTime(String(value));
    case "timestamp":
      return formatTimestamp(String(value));
    case "badge":
      return <span className={`badge tone-${toneFor(String(value))}`}>{String(value)}</span>;
    case "map":
      return (
        <a href={String(value)} target="_blank" rel="noopener noreferrer" className="map-link">
          <Icon name="pin" size={14} /> Map
        </a>
      );
    case "files":
      return String(value)
        .split("\n")
        .map((line) => {
          const at = line.lastIndexOf("|");
          return (
            <a key={line} href={line.slice(at + 1)} target="_blank" rel="noopener noreferrer" style={{ display: "block" }}>
              {line.slice(0, at)}
            </a>
          );
        });
    case "links":
      return (
        <span style={{ display: "flex", gap: 6 }}>
          {String(value)
            .split("\n")
            .map((line) => line.split("|"))
            .map(([label, href]) => (
              <Link key={label} href={href} className="btn btn-secondary btn-sm">
                {label}
              </Link>
            ))}
        </span>
      );
    case "photos":
      return (
        <span className="cell-photos">
          {String(value)
            .split("\n")
            .map((line) => {
              const at = line.indexOf("|");
              const label = line.slice(0, at);
              return (
                <a key={label} href={line.slice(at + 1)} target="_blank" rel="noopener noreferrer" title={label}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived signed URL */}
                  <img src={line.slice(at + 1)} alt={label} loading="lazy" width={52} height={52} />
                </a>
              );
            })}
        </span>
      );
    case "mono":
      return <code style={{ fontSize: 12.5 }}>{String(value)}</code>;
    default:
      return String(value);
  }
}

function compare(a: CellValue | undefined, b: CellValue | undefined): number {
  const ae = a === null || a === undefined || a === "";
  const be = b === null || b === undefined || b === "";
  if (ae && be) return 0;
  if (ae) return 1;
  if (be) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "en-IN", { numeric: true, sensitivity: "base" });
}

export function DataTable({
  columns,
  rows,
  deleteAction,
  deleteLabel = "records",
  bulkActions = [],
  emptyTitle = "No records found",
  emptyText = "Try changing the filters, or add a new record.",
  initialPageSize = 25,
}: {
  columns: Column[];
  rows: Row[];
  /** Super Admin only: passed by the server page only when allowed. */
  deleteAction?: (ids: string[]) => Promise<ActionState>;
  deleteLabel?: string;
  /** Extra Super Admin buttons for the selected rows (e.g. Activate / Deactivate). */
  bulkActions?: BulkAction[];
  emptyTitle?: string;
  emptyText?: string;
  initialPageSize?: number;
}) {
  const router = useRouter();
  const visible = useMemo(() => columns.filter((c) => !c.exportOnly), [columns]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<ActionState>({});
  const [pending, startTransition] = useTransition();
  const [running, setRunning] = useState("");
  const selectable = Boolean(deleteAction) || bulkActions.length > 0;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = rows;
    if (q) {
      list = rows.filter((r) =>
        visible.some(
          (c) =>
            c.type !== "actions" &&
            c.type !== "photos" &&
            String(r[c.key] ?? "")
              .toLowerCase()
              .includes(q),
        ),
      );
    }
    if (sort) list = [...list].sort((a, b) => compare(a[sort.key], b[sort.key]) * sort.dir);
    return list;
  }, [rows, query, sort, visible]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const slice = filtered.slice((current - 1) * pageSize, current * pageSize);
  const totals = visible.some((c) => c.total)
    ? Object.fromEntries(visible.filter((c) => c.total).map((c) => [c.key, filtered.reduce((s, r) => s + (Number(r[c.key]) || 0), 0)]))
    : null;

  const ids = new Set(rows.map((r) => r.id));
  const selectedIds = [...selected].filter((id) => ids.has(id));
  const allOnPage = slice.length > 0 && slice.every((r) => selected.has(r.id));

  function toggleSort(key: string) {
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));
  }

  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPage) slice.forEach((r) => next.delete(r.id));
      else slice.forEach((r) => next.add(r.id));
      return next;
    });
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function run(key: string, action: (ids: string[]) => Promise<ActionState>, confirmText?: string) {
    if (selectedIds.length === 0) return;
    if (confirmText && !window.confirm(confirmText.replace("{n}", String(selectedIds.length)))) return;
    setRunning(key);
    startTransition(async () => {
      const res = await action(selectedIds);
      setMessage(res);
      setRunning("");
      if (res.ok) {
        setSelected(new Set());
        router.refresh();
      }
    });
  }

  function runDelete() {
    if (!deleteAction) return;
    run("delete", deleteAction, `Delete {n} selected ${deleteLabel}? This cannot be undone.`);
  }

  return (
    <div>
      <div className="table-toolbar">
        <div className="search" style={{ position: "relative" }}>
          <Icon name="search" size={16} style={{ position: "absolute", left: 10, top: 10, color: "var(--ink-mute)" }} />
          <input
            className="input"
            type="search"
            placeholder="Quick search in this list…"
            aria-label="Quick search"
            value={query}
            style={{ paddingLeft: 32 }}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <span className="count">
          {count(filtered.length)} {filtered.length === 1 ? "record" : "records"}
        </span>
        {bulkActions.map((b) => (
          <button data-busy={running === b.label || undefined}
            key={b.label}
            type="button"
            className={`btn btn-${b.variant ?? "secondary"} btn-sm`}
            disabled={pending || selectedIds.length === 0}
            onClick={() => run(b.label, b.action, b.confirm)}
          >
            {b.icon && <Icon name={b.icon} size={15} />}
            {running === b.label ? "Saving…" : `${b.label}${selectedIds.length ? ` (${selectedIds.length})` : ""}`}
          </button>
        ))}
        {deleteAction && (
          <button data-busy={running === "delete" || undefined} type="button" className="btn btn-danger btn-sm" disabled={pending || selectedIds.length === 0} onClick={runDelete}>
            <Icon name="trash" size={15} />
            {running === "delete" ? "Deleting…" : `Delete selected${selectedIds.length ? ` (${selectedIds.length})` : ""}`}
          </button>
        )}
      </div>
      {message.error && <div className="notice notice-error" style={{ margin: "0 16px 12px" }}>{message.error}</div>}
      {message.ok && message.message && <div className="notice notice-success" style={{ margin: "0 16px 12px" }}>{message.message}</div>}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {selectable && (
                <th style={{ width: 36 }}>
                  <input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={toggleAll} />
                </th>
              )}
              {visible.map((c) => {
                if (c.type === "actions") return <th key={c.key}>{c.label}</th>;
                const active = sort?.key === c.key;
                const numeric = c.type === "money" || c.type === "number" || c.type === "days";
                return (
                  <th key={c.key} className={numeric ? "num" : undefined} aria-sort={active ? (sort!.dir === 1 ? "ascending" : "descending") : "none"}>
                    <button type="button" onClick={() => toggleSort(c.key)}>
                      {c.label}
                      <span aria-hidden="true" style={{ opacity: active ? 1 : 0.25 }}>
                        {active && sort!.dir === -1 ? "▼" : "▲"}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {slice.length === 0 && (
              <tr>
                <td colSpan={visible.length + (selectable ? 1 : 0)}>
                  <div className="empty">
                    <strong>{emptyTitle}</strong>
                    {emptyText}
                  </div>
                </td>
              </tr>
            )}
            {slice.map((r) => (
              <tr key={r.id} className={selected.has(r.id) ? "is-selected" : undefined}>
                {selectable && (
                  <td>
                    <input type="checkbox" aria-label="Select row" checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                  </td>
                )}
                {visible.map((c) => {
                  if (c.type === "actions") {
                    return (
                      <td key={c.key} className="row-actions">
                        {r.href && (
                          <Link href={r.href} className="btn btn-secondary btn-sm">
                            <Icon name="eye" size={14} /> View
                          </Link>
                        )}
                        {r.editHref ? (
                          <Link href={r.editHref} className="btn btn-secondary btn-sm">
                            <Icon name="edit" size={14} /> Modify
                          </Link>
                        ) : (
                          <span className="btn btn-sm btn-ghost" aria-disabled="true" title="Closed: can no longer be changed">
                            <Icon name="lock" size={14} /> Locked
                          </span>
                        )}
                      </td>
                    );
                  }
                  const numeric = c.type === "money" || c.type === "number" || c.type === "days";
                  const content = display(c, r[c.key]);
                  return (
                    <td key={c.key} className={[numeric ? "num" : "", c.wrap ? "wrap" : ""].join(" ").trim() || undefined}>
                      {c.hrefKey && r[c.hrefKey] ? (
                        <Link href={String(r[c.hrefKey])}>{content}</Link>
                      ) : c.link && r.href ? (
                        <Link href={r.href} className="fw-bold">
                          {content}
                        </Link>
                      ) : (
                        content
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          {totals && filtered.length > 0 && (
            <tfoot>
              <tr>
                {selectable && <td />}
                {visible.map((c, i) => (
                  <td key={c.key} className={c.total ? "num" : undefined}>
                    {c.total ? (c.type === "money" ? money(totals[c.key]) : count(totals[c.key])) : i === 0 ? "Total" : ""}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="table-footer">
        <label className="text-mute" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          Rows
          <select className="select" style={{ width: 80, padding: "4px 8px" }} value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="pager">
          <button type="button" className="btn btn-secondary btn-sm" disabled={current <= 1} onClick={() => setPage(current - 1)}>
            Previous
          </button>
          <span className="text-mute">
            Page {current} of {pages}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={current >= pages} onClick={() => setPage(current + 1)}>
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
