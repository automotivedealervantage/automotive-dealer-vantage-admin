import { addDays, daysBetween, formatDate, isValidDate } from "./dates";
import type { Option } from "./forms";
import { fyStartYear, fyOf } from "./wpr";

/** Smart Management: reporting periods. All dates are Indian business dates (IST), both ends included. */

export interface Period {
  key: string;
  label: string;
  from: string;
  to: string;
  /** previous equivalent period: the same number of elapsed days of the one before */
  prev: { from: string; to: string };
}

export const PERIODS: Option[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "prevmonth", label: "Previous month" },
  { value: "fy", label: "Financial year" },
  { value: "custom", label: "Custom range" },
];

const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Same day `n` months earlier; the 31st becomes the last day of a shorter month. */
export function monthsBack(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = y * 12 + (m - 1) - n;
  const ny = Math.floor(t / 12);
  const nm = (t % 12) + 1;
  return ymd(ny, nm, Math.min(d, lastDay(ny, nm)));
}

/** Period of the filter (this month unless chosen). Two valid dates without a period mean a custom range; an incomplete custom range falls back to this month. */
export function resolvePeriod(sp: { period?: string; from?: string; to?: string }, today: string): Period {
  const month = `${today.slice(0, 7)}-01`;
  const make = (key: string, from: string, to: string, prevFrom: string, prevTo: string): Period => ({ key, label: PERIODS.find((p) => p.value === key)!.label, from, to, prev: { from: prevFrom, to: prevTo } });
  switch (sp.period || (sp.from && sp.to ? "custom" : "")) {
    case "today":
      return make("today", today, today, addDays(today, -1), addDays(today, -1));
    case "yesterday":
      return make("yesterday", addDays(today, -1), addDays(today, -1), addDays(today, -2), addDays(today, -2));
    case "week": {
      // Monday to today
      const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
      return make("week", monday, today, addDays(monday, -7), addDays(today, -7));
    }
    case "prevmonth": {
      const to = addDays(month, -1);
      return make("prevmonth", monthsBack(month, 1), to, monthsBack(month, 2), addDays(monthsBack(month, 1), -1));
    }
    case "fy": {
      const from = ymd(fyStartYear(fyOf(today)), 4, 1);
      return make("fy", from, today, monthsBack(from, 12), monthsBack(today, 12));
    }
    case "custom":
      if (isValidDate(sp.from) && isValidDate(sp.to) && sp.from <= sp.to) {
        const days = daysBetween(sp.from, sp.to) + 1;
        return make("custom", sp.from, sp.to, addDays(sp.from, -days), addDays(sp.from, -1));
      }
  }
  return make("month", month, today, monthsBack(month, 1), monthsBack(today, 1));
}

/** Filter fields kept in every link, export and PDF of Smart Management. */
export const smartFilters = (sp: Record<string, string | undefined>) => ({ dealer: sp.dealer, branch: sp.branch, period: sp.period, from: sp.from, to: sp.to });

/** Display groups only (days since the date of the record); they trigger nothing. */
export const AGE_BANDS = ["0-30 days", "31-60 days", "61-90 days", "Over 90 days", "No date"] as const;
export const ageBand = (days: number | null) => AGE_BANDS[days === null ? 4 : days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3];

export const rangeLabel = (r: { from: string; to: string }) => (r.from === r.to ? formatDate(r.from) : `${formatDate(r.from)} to ${formatDate(r.to)}`);
