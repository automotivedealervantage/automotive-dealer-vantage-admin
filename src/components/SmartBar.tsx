import { FilterBar, queryString } from "@/components/FilterBar";
import type { ScopeChoice } from "@/components/ScopeSelects";
import { Card, Notice } from "@/components/ui";
import { formatTimestamp } from "@/lib/dates";
import { PERIODS, rangeLabel, smartFilters, type Period } from "@/lib/smart";

/** Period and scope filter of every Smart Management page, with the dates it means. */
export function SmartBar({
  action,
  sp,
  scope,
  period,
  hidden = {},
  selects = [],
  dealerOnly = false,
}: {
  action: string;
  sp: Record<string, string | undefined>;
  scope: { mode: "super" | "dealer" | "branch"; options: ScopeChoice };
  period: Period;
  /** kept when filtering (tab, branches left out) */
  hidden?: Record<string, string>;
  selects?: { name: string; label: string; allLabel?: string; options: { value: string; label: string }[] }[];
  /** no branch filter (the page shows every branch) */
  dealerOnly?: boolean;
}) {
  const incomplete = (sp.period === "custom" && period.key !== "custom") || (!sp.period && !!sp.from !== !!sp.to);
  return (
    <>
      <Card flush>
        <FilterBar
          action={action}
          sp={{ ...smartFilters(sp), ...Object.fromEntries(selects.map((s) => [s.name, sp[s.name]])) }}
          scopeMode={scope.mode}
          scope={scope.options}
          selects={[{ name: "period", label: "Period", allLabel: "This month", options: PERIODS.filter((p) => p.value !== "month") }, ...selects]}
          date="Custom range"
          hidden={hidden}
          dealerOnly={dealerOnly}
        />
      </Card>
      {incomplete && <Notice kind="warn">Give both custom dates, with the first one not after the second. This month is shown until then.</Notice>}
      <p className="text-mute" style={{ margin: "12px 0", fontSize: 13 }}>
        <b>{period.label}</b>: {rangeLabel(period)}. Compared with {rangeLabel(period.prev)}. Read live from the DMS at {formatTimestamp(new Date().toISOString())} IST.
      </p>
    </>
  );
}

/** Same period, other page or branch. */
export const smartHref = (path: string, sp: Record<string, string | undefined>, over: Record<string, string | undefined> = {}) => `${path}${queryString({ ...smartFilters(sp), ...over })}`;
