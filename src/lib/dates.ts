/**
 * Date helpers. Dates are stored as ISO strings:
 *   - calendar dates:  "YYYY-MM-DD"
 *   - date-times:      "YYYY-MM-DDTHH:mm" in India Standard Time (the client
 *                      enters workshop times in IST)
 */

const IST_OFFSET_MIN = 330;
const DAY_MS = 86_400_000;

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Current date in IST as YYYY-MM-DD. */
export function todayIST(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** Current date-time in IST as YYYY-MM-DDTHH:mm. */
export function nowISTLocal(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 16);
}

export function isValidDate(value: string | null | undefined): value is string {
  if (!value || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function isValidDateTime(value: string | null | undefined): value is string {
  if (!value || !DATETIME_RE.test(value)) return false;
  return isValidDate(value.slice(0, 10));
}

/** Whole days from a to b (b - a). Both YYYY-MM-DD. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Completed years and remaining days from a to b: "1 year 61 days". Always both parts, so a list sorts by age. */
export function yearsAndDays(a: string, b: string): string {
  if (!isValidDate(a) || !isValidDate(b) || a > b) return "";
  const anniversary = (n: number) => new Date(Date.UTC(Number(a.slice(0, 4)) + n, Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)))).toISOString().slice(0, 10);
  let years = Number(b.slice(0, 4)) - Number(a.slice(0, 4));
  if (anniversary(years) > b) years--;
  const days = daysBetween(anniversary(years), b);
  return `${years} ${years === 1 ? "year" : "years"} ${days} ${days === 1 ? "day" : "days"}`;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Milliseconds between two IST local date-times. */
export function msBetweenLocal(a: string, b: string): number {
  return Date.parse(`${b}:00Z`) - Date.parse(`${a}:00Z`);
}

export function inRange(date: string, from?: string, to?: string): boolean {
  if (!date) return !from && !to;
  const d = date.slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-04" -> "04 Dec 2026" */
export function formatDate(value: string | null | undefined): string {
  if (!value || !isValidDate(value.slice(0, 10))) return "—";
  const [y, m, d] = value.slice(0, 10).split("-");
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** "2026-12-04T14:05" -> "04 Dec 2026, 02:05 PM" */
export function formatDateTime(value: string | null | undefined): string {
  if (!value || !isValidDateTime(value.slice(0, 16))) return "—";
  const [date, time] = value.slice(0, 16).split("T");
  const [hh, mm] = time.split(":").map(Number);
  const suffix = hh >= 12 ? "PM" : "AM";
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${formatDate(date)}, ${String(h12).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${suffix}`;
}

/** ISO timestamp (UTC) -> IST display. */
export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  return formatDateTime(nowISTLocal(new Date(t)));
}
