import Link from "@/components/AppLink";
import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { dayMark, MARK_LEGEND, matchesState, monthDates, monthName, nextMonth, prevMonth, weekdayOf, WEEKDAYS_SHORT } from "@/lib/attendance";
import { formatDate, todayIST } from "@/lib/dates";
import type { DayCell, SheetRow } from "@/server/modules/attendance";
import "./calendar.css";

/** Previous / next month with the name in the middle; `href` builds the link of a month. */
export function MonthNav({ month, href, children }: { month: string; href: (month: string) => string; children?: ReactNode }) {
  const current = todayIST().slice(0, 7);
  return (
    <div className="cal-nav">
      <div>
        <Link className="cal-step" href={href(prevMonth(month))} aria-label="Previous month">
          <Icon name="arrowLeft" size={17} />
        </Link>
        <h2>{monthName(month)}</h2>
        <Link className="cal-step" href={href(nextMonth(month))} aria-label="Next month" aria-disabled={month >= current || undefined} tabIndex={month >= current ? -1 : undefined}>
          <Icon name="arrowLeft" size={17} style={{ transform: "scaleX(-1)" }} />
        </Link>
        {month !== current && (
          <Link className="btn btn-ghost btn-sm" href={href(current)}>
            This month
          </Link>
        )}
      </div>
      {children}
    </div>
  );
}

export function Mark({ state }: { state: string }) {
  const m = dayMark(state);
  return m.code ? <span className={`mark t-${m.tone}`}>{m.code}</span> : null;
}

export function CalendarLegend() {
  return (
    <div className="cal-legend">
      {MARK_LEGEND.map((l) => (
        <span key={l.state}>
          <Mark state={l.state} /> {l.label}
        </span>
      ))}
    </div>
  );
}

/** Seven columns from Sunday; `day` draws one date. */
export function MonthGrid({ month, className = "", day }: { month: string; className?: string; day: (date: string) => ReactNode }) {
  const dates = monthDates(month);
  return (
    <div className={`cal ${className}`}>
      {WEEKDAYS_SHORT.map((d) => (
        <div key={d} className="cal-head">
          {d}
        </div>
      ))}
      {Array.from({ length: weekdayOf(dates[0]) }, (_, i) => (
        <div key={`b${i}`} aria-hidden />
      ))}
      {dates.map(day)}
    </div>
  );
}

/** One employee's month. A day opens its record, or manual attendance when nothing is marked. */
export function EmployeeCalendar({ month, days, filter }: { month: string; days: DayCell[]; filter?: string }) {
  const today = todayIST();
  const byDate = new Map(days.map((d) => [d.date, d]));
  return (
    <MonthGrid
      month={month}
      day={(date) => {
        const d = byDate.get(date)!;
        const m = dayMark(d.state);
        const flags = d.flags.filter((f) => f !== d.state);
        const cls = ["cal-day", `t-${m.tone}`, m.code && m.code !== "?" ? "is-marked" : "", date === today ? "is-today" : "", date > today ? "is-future" : "", matchesState(d.state, filter, d.pending) ? "" : "is-dim"].filter(Boolean).join(" ");
        const body = (
          <>
            <span className="cal-top">
              {Number(date.slice(8))}
              {d.location && (
                <span className={`pin-${d.location} cal-long`} title={d.location === "saved" ? "Location saved" : "Location not shared"}>
                  <Icon name="pin" size={14} />
                </span>
              )}
            </span>
            {m.code && (
              <>
                <span className="cal-state cal-long">{d.state === "Not marked" && d.href ? "Not marked: add" : d.state}</span>
                <span className="cal-state cal-short">{m.code}</span>
              </>
            )}
            {d.state === "Not joined" && <span className="cal-sub">Not joined</span>}
            {d.punchIn && (
              <span className="cal-sub">
                {d.punchIn} – {d.punchOut || "…"}
                {d.hours && <> ({d.hours})</>}
              </span>
            )}
            {flags.length > 0 && <span className="cal-flag">{flags.join(", ")}</span>}
          </>
        );
        const label = `${formatDate(date)}: ${d.state}`;
        return d.href ? (
          <Link key={date} href={d.href} className={cls} aria-label={label}>
            {body}
          </Link>
        ) : (
          <div key={date} className={cls}>
            {body}
          </div>
        );
      }}
    />
  );
}

/** The whole team's month: how many of each status on every date. A date opens its day register. */
export function TeamCalendar({ month, rows, filter, dayHref }: { month: string; rows: SheetRow[]; filter?: string; dayHref: (date: string) => string }) {
  const today = todayIST();
  const groups = ["Present", "Half Day", "Leave", "Absent", "Weekly Off", "Present (pending)", "Missing punch out", "Not marked"];
  return (
    <MonthGrid
      month={month}
      className="cal-team"
      day={(date) => {
        const i = Number(date.slice(8)) - 1;
        const counts = new Map<string, number>();
        for (const r of rows) {
          const d = r.days[i];
          if (filter && !matchesState(d.state, filter, d.pending)) continue;
          // a day still open counts as Present; any pending status is one group; rejected days need an entry
          const g = d.state.endsWith("(pending)") ? "Present (pending)" : d.state === "Punched in" ? "Present" : d.state === "Rejected" ? "Not marked" : d.state;
          if (groups.includes(g)) counts.set(g, (counts.get(g) ?? 0) + 1);
        }
        const cls = ["cal-day", date === today ? "is-today" : "", date > today ? "is-future" : ""].filter(Boolean).join(" ");
        const body = (
          <>
            <span className="cal-top">{Number(date.slice(8))}</span>
            {date <= today && (
              <span className="cal-counts">
                {groups
                  .filter((g) => counts.get(g))
                  .map((g) => {
                    const m = dayMark(g);
                    return (
                      <span key={g} className={`mark t-${m.tone}`} title={`${MARK_LEGEND.find((l) => l.state === g)?.label}: ${counts.get(g)}`}>
                        {m.code} {counts.get(g)}
                      </span>
                    );
                  })}
              </span>
            )}
          </>
        );
        return date > today ? (
          <div key={date} className={cls}>
            {body}
          </div>
        ) : (
          <Link key={date} href={dayHref(date)} className={cls} aria-label={`Open ${formatDate(date)}`}>
            {body}
          </Link>
        );
      }}
    />
  );
}

/** Month sheet (muster roll): employees down, dates across. */
export function MonthSheet({ rows, month, filter }: { rows: SheetRow[]; month: string; filter?: string }) {
  const today = todayIST();
  const dates = monthDates(month);
  const totals = [
    ["P", "Present"],
    ["HD", "Half Day"],
    ["L", "Leave"],
    ["A", "Absent"],
    ["WO", "Weekly Off"],
  ] as const;
  return (
    <div className="sheet-wrap">
      <table className="sheet">
        <thead>
          <tr>
            <th className="who">Employee</th>
            {dates.map((d) => (
              <th key={d} className={d === today ? "is-today" : undefined}>
                {Number(d.slice(8))}
                <small>{WEEKDAYS_SHORT[weekdayOf(d)].slice(0, 2)}</small>
              </th>
            ))}
            {totals.map(([code, state]) => (
              <th key={code} className="total" title={state}>
                {code}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th className="who" scope="row">
                <Link href={r.href}>{r.name}</Link>
                <small>
                  {r.code}
                  {r.department ? ` · ${r.department}` : ""}
                </small>
              </th>
              {r.days.map((d) => {
                const mark = <Mark state={d.state} />;
                const cls = [d.date === today ? "is-today" : "", matchesState(d.state, filter, d.pending) ? "" : "is-dim"].filter(Boolean).join(" ");
                const title = [`${formatDate(d.date)}: ${d.state}`, d.punchIn && `${d.punchIn} – ${d.punchOut || "…"}`, ...d.flags].filter(Boolean).join(", ");
                return (
                  <td key={d.date} className={cls || undefined} title={title}>
                    {d.href ? (
                      <Link href={d.href} aria-label={title}>
                        {mark}
                      </Link>
                    ) : (
                      mark
                    )}
                  </td>
                );
              })}
              {totals.map(([code, state]) => (
                <td key={code} className="total">
                  {r.days.filter((d) => d.state === state).length}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
