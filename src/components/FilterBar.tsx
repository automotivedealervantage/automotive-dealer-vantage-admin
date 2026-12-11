import Link from "@/components/AppLink";
import { normalizeOptions, type Option } from "@/lib/forms";
import { FilterMore } from "./FilterMore";
import { Icon } from "./Icon";
import { ScopeSelects, type ScopeChoice } from "./ScopeSelects";

export interface FilterSelect {
  name: string;
  label: string;
  options: readonly (string | Option)[];
  allLabel?: string;
}

/**
 * GET filter form. Works without JavaScript; the same query string feeds
 * the page AND its Excel export, so exports always match what is on screen.
 */
export function FilterBar({
  action,
  sp,
  scopeMode,
  scope,
  search,
  date,
  selects = [],
  inputs = [],
  dealerOnly = false,
  hidden = {},
}: {
  action: string;
  sp: Record<string, string | undefined>;
  scopeMode: "super" | "dealer" | "branch";
  scope: ScopeChoice;
  search?: string;
  /** label for the from/to date range filter */
  date?: string;
  selects?: FilterSelect[];
  /** single date / month pickers (e.g. the attendance date) */
  inputs?: { name: string; label: string; type: "date" | "month"; value?: string }[];
  /** show only the dealer filter (no branch) */
  dealerOnly?: boolean;
  /** fixed query values kept when filtering (e.g. a tab) */
  hidden?: Record<string, string>;
}) {
  const active = Object.entries(sp).some(([k, v]) => v && k !== "saved" && k !== "deleted" && !(k in hidden));
  const extraKeys = ["dealer", "branch", "from", "to", ...selects.map((x) => x.name)];
  const extraCount = extraKeys.filter((k) => sp[k] && !(k in hidden)).length;
  const extra = (
    <>
      <ScopeSelects mode={scopeMode} options={scope} defaultDealer={sp.dealer ?? ""} defaultBranch={sp.branch ?? ""} hideBranch={dealerOnly} />
      {selects.map((s) => (
        <div className="field" key={s.name}>
          <label htmlFor={`f-${s.name}`}>{s.label}</label>
          <select id={`f-${s.name}`} name={s.name} className="select" defaultValue={sp[s.name] ?? ""}>
            <option value="">{s.allLabel ?? "All"}</option>
            {normalizeOptions(s.options).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      ))}
      {date && (
        <>
          <div className="field">
            <label htmlFor="f-from">{date} from</label>
            <input id="f-from" name="from" type="date" className="input" defaultValue={sp.from ?? ""} />
          </div>
          <div className="field">
            <label htmlFor="f-to">{date} to</label>
            <input id="f-to" name="to" type="date" className="input" defaultValue={sp.to ?? ""} />
          </div>
        </>
      )}
    </>
  );
  const resetHref = Object.keys(hidden).length ? `${action}?${new URLSearchParams(hidden).toString()}` : action;
  return (
    <form className="filters" method="get" action={action} role="search">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {search && (
        <div className="field field-grow">
          <label htmlFor="f-q">Search</label>
          <input id="f-q" name="q" className="input" type="search" placeholder={search} defaultValue={sp.q ?? ""} maxLength={100} />
        </div>
      )}
      {/* always visible (not under "More filters") */}
      {inputs.map((i) => (
        <div className="field" key={i.name}>
          <label htmlFor={`f-${i.name}`}>{i.label}</label>
          <input id={`f-${i.name}`} name={i.name} type={i.type} className="input" defaultValue={sp[i.name] ?? i.value ?? ""} />
        </div>
      ))}
      {search && (scopeMode !== "branch" || selects.length > 0 || !!date) ? <FilterMore count={extraCount}>{extra}</FilterMore> : extra}
      <div className="filter-actions">
        <button className="btn btn-primary" type="submit">
          <Icon name="filter" size={15} /> Apply
        </button>
        {active && (
          <Link className="btn btn-ghost" href={resetHref}>
            Reset
          </Link>
        )}
      </div>
    </form>
  );
}

/** Builds a query string from the current filters (for export links). */
export function queryString(sp: Record<string, string | undefined>, omit: string[] = ["saved", "deleted"]): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (v && !omit.includes(k)) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}
