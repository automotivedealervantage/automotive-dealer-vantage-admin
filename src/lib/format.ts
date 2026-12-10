const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const inrCount = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

/** ₹ 1,23,456.00 */
export function money(value: number | null | undefined): string {
  return `₹ ${inr.format(round2(value ?? 0))}`;
}

/** ₹ 1,23,456 (no decimals, for KPI tiles) */
export function moneyShort(value: number | null | undefined): string {
  return `₹ ${inrWhole.format(Math.round(value ?? 0))}`;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** 1,23,456 (a fraction is kept, e.g. 5.5 deduction days) */
export function count(value: number): string {
  return inrCount.format(value);
}

/** Keep only digits. */
export function digits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/** Indian 10-digit mobile number. */
export function isMobile(value: string): boolean {
  return /^[6-9]\d{9}$/.test(value);
}

export function maskMobile(value: string): string {
  const d = digits(value);
  return d.length >= 4 ? `${"*".repeat(Math.max(d.length - 4, 0))}${d.slice(-4)}` : d;
}

export function normalizeCode(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

export function normalizeFrame(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, "").toUpperCase();
}

/** Vehicle registration number without spaces or dashes ("MH 12-AB 1234" -> "MH12AB1234"). */
export function normalizeRegNo(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s.-]+/g, "").toUpperCase();
}

/** Indian registration number: state series (MH12AB1234, DL3CAB1234) or BH series (22BH1234AA). */
export function isRegNo(value: string): boolean {
  return /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(value) || /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(value);
}
