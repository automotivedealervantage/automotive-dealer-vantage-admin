/**
 * PSF (Post Service Follow-up) and NPS rules, from the owner's specification.
 * Shared by the server and the browser (no server code here).
 */

export const PSF_STATUSES = ["Open", "Closed"] as const;
export type PsfStatus = (typeof PSF_STATUSES)[number];

export const NPS_CATEGORIES = ["Promoters", "Passives", "Detractors"] as const;
export type NpsCategory = (typeof NPS_CATEGORIES)[number];

/** PSF is made only for Free Service / Paid Service job cards (never Running Repair, PDI, Accident, Major Work). */
export function psfEligibleJobType(jobType: string): boolean {
  return /^(1st|2nd|3rd) Free Service$/.test(jobType) || /^(\d+(st|nd|rd|th) )?Paid Service$/.test(jobType);
}

export const PSF_SATISFACTION = ["Satisfied", "Dissatisfied"] as const;
export type PsfSatisfaction = (typeof PSF_SATISFACTION)[number];

/** Until someone chooses: a 10 is Satisfied, any lower rating Dissatisfied; no rating = not set. */
export function defaultSatisfaction(rating: number | null): PsfSatisfaction | "" {
  return rating === null ? "" : rating === 10 ? "Satisfied" : "Dissatisfied";
}

/** 0-6 Detractors, 7-8 Passives, 9-10 Promoters; no rating = no category (never a Detractor). */
export function npsCategory(rating: number | null | undefined): NpsCategory | "" {
  if (rating === null || rating === undefined || !Number.isInteger(rating) || rating < 0 || rating > 10) return "";
  if (rating <= 6) return "Detractors";
  if (rating <= 8) return "Passives";
  return "Promoters";
}

export interface NpsSummary {
  total: number;
  open: number;
  closed: number;
  promoters: number;
  passives: number;
  detractors: number;
  /** Promoters + Passives + Detractors (rated calls only) */
  calls: number;
  /** ((Promoters - Detractors) / Total Calls) x 100; null when there is no rated call (shown as N/A) */
  nps: number | null;
}

export function npsSummary(records: { status: string; rating: number | null }[]): NpsSummary {
  const s: NpsSummary = { total: records.length, open: 0, closed: 0, promoters: 0, passives: 0, detractors: 0, calls: 0, nps: null };
  for (const r of records) {
    if (r.status === "Closed") s.closed++;
    else s.open++;
    const c = npsCategory(r.rating);
    if (c === "Promoters") s.promoters++;
    else if (c === "Passives") s.passives++;
    else if (c === "Detractors") s.detractors++;
  }
  s.calls = s.promoters + s.passives + s.detractors;
  s.nps = s.calls ? Math.round(((s.promoters - s.detractors) / s.calls) * 1000) / 10 : null;
  return s;
}

/** "+50", "-12.5", "0" or "N/A". */
export function npsLabel(nps: number | null): string {
  if (nps === null) return "N/A";
  return nps > 0 ? `+${nps}` : String(nps);
}
