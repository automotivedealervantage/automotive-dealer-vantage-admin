import type { WarrantyLetterType } from "./types";

/** The two vendor warranty letters: only the subject and the number series differ. */
export const WARRANTY_LETTER_TYPES: { type: WarrantyLetterType; label: string; subject: string; prefix: string }[] = [
  { type: "Tyre", label: "Tyre Warranty", subject: "Warranty Claim - Tyre", prefix: "TYRE" },
  { type: "Aux Battery", label: "Aux Battery Warranty", subject: "Warranty Claim - Aux Battery", prefix: "AUX" },
];

export const letterTypeOf = (type: string) => WARRANTY_LETTER_TYPES.find((t) => t.type === type);

/** Bump when the printed wording or layout changes (stored on every letter). */
export const WARRANTY_LETTER_TEMPLATE = 1;

/** TYRE/2026-27/0001 */
export const warrantyLetterNo = (prefix: string, fy: string, serial: number) => `${prefix}/${fy}/${String(serial).padStart(4, "0")}`;
