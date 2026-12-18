import "server-only";
import { formatDate, todayIST } from "@/lib/dates";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { npsCategory, npsLabel, npsSummary, NPS_CATEGORIES, psfEligibleJobType, PSF_SATISFACTION, PSF_STATUSES, type NpsSummary } from "@/lib/psf";
import type { Column, Row, Stat } from "@/lib/table";
import type { JobCard, PsfRecord } from "@/lib/types";
import { prevMonth } from "@/lib/attendance";
import { monthLabel, monthOf } from "@/lib/wpr";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";
import type { DataStore } from "@/server/store/types";

/** One PSF per job card: its id is made from the job card id, so it can never be created twice. */
export function psfIdFor(j: Pick<JobCard, "id" | "branchId">): string {
  return branchRecordId(j.branchId, "psf", j.id);
}

/** A job card that must have an (active) PSF: finally Closed, with a closed date, Free / Paid Service. */
/** Closed date of the PSF. Imported Closed job cards often have none: then the Job Card Date (as in Bulk Due Service Update). */
export const psfClosedDate = (j: Pick<JobCard, "closedDate" | "jobCardDate">) => j.closedDate || j.jobCardDate || "";

export function psfEligible(j: Pick<JobCard, "status" | "closedDate" | "jobCardDate" | "jobType">): boolean {
  return j.status === "Closed" && !!psfClosedDate(j) && psfEligibleJobType(j.jobType);
}

function snapshot(j: JobCard, branchCode: string) {
  return {
    dealerId: j.dealerId,
    branchId: j.branchId,
    psfNo: `PSF/${branchCode || "BR"}/${j.jobCardNo}`,
    jobCardId: j.id,
    jobCardNo: j.jobCardNo,
    jobCardDate: j.jobCardDate,
    closedDate: psfClosedDate(j),
    closedMonth: monthOf(psfClosedDate(j)),
    customerName: j.customerName ?? "",
    customerMobile: j.customerMobile ?? "",
    registrationNo: j.registrationNo ?? "",
    frameNo: j.frameNo ?? "",
    model: j.modelDescription ?? "",
    jobType: j.jobType,
    technician: j.technician ?? "",
    serviceAdvisor: j.serviceAdvisor ?? "",
  };
}

const SNAPSHOT_KEYS = ["jobCardNo", "jobCardDate", "closedDate", "customerName", "customerMobile", "registrationNo", "frameNo", "model", "jobType", "technician", "serviceAdvisor"] as const;

/**
 * Keeps a job card's PSF in step with it, inside the job card's transaction:
 *  - eligible closed job card, no PSF yet  -> one PSF, status Open
 *  - eligible, PSF exists                  -> job card details refreshed (feedback kept)
 *  - no longer eligible (reopened...)      -> PSF kept with its feedback, marked inactive
 */
export async function syncPsf(tx: DataStore, j: JobCard, actor: string): Promise<"created" | "updated" | "deactivated" | "none"> {
  const id = psfIdFor(j);
  const existing = await tx.get("psf", id);
  const at = new Date().toISOString();
  if (psfEligible(j)) {
    const branch = await tx.get("branches", j.branchId);
    const snap = snapshot(j, branch?.code ?? "");
    if (!existing) {
      await tx.create("psf", {
        id,
        ...snap,
        rating: null,
        npsCategory: "",
        complaint: "",
        dealerVoice: "",
        status: "Open",
        active: true,
        inactiveReason: "",
        createdBy: actor,
        updatedBy: actor,
        history: [{ at, by: actor, changes: [`PSF created: job card closed on ${formatDate(snap.closedDate)}${j.closedDate ? "" : " (no Closed Date on the job card: Job Card Date used)"}`] }],
      });
      return "created";
    }
    const changed = SNAPSHOT_KEYS.filter((k) => String(existing[k] ?? "") !== String(snap[k] ?? ""));
    if (!changed.length && existing.active) return "none";
    const changes = [
      ...(!existing.active ? [`Job card closed again on ${formatDate(snap.closedDate)}; PSF active again`] : []),
      ...(changed.length ? [`Job card details updated: ${changed.join(", ")}`] : []),
    ];
    await tx.update("psf", id, { ...snap, active: true, inactiveReason: "", history: [...existing.history, { at, by: actor, changes }].slice(-100) });
    return "updated";
  }
  if (existing?.active) {
    const reason = j.status !== "Closed" ? `Job card is ${j.status} (not finally Closed)` : !psfClosedDate(j) ? "Job card has no closed date" : `Job type is ${j.jobType} (no PSF)`;
    await tx.update("psf", id, { active: false, inactiveReason: reason, history: [...existing.history, { at, by: actor, changes: [`PSF set aside: ${reason}. Feedback is kept.`] }].slice(-100) });
    return "deactivated";
  }
  return "none";
}

/**
 * Creates the PSF of any eligible closed job card in the user's scope that has none yet
 * (job cards closed before this module, or imported). Never changes existing PSF.
 */
async function ensurePsf(user: SessionUser, sp: SP): Promise<{ existing: PsfRecord[]; created: PsfRecord[] }> {
  const scopeSp: SP = { dealer: sp.dealer, branch: sp.branch };
  const [{ rows: closed }, { rows: existing }] = await Promise.all([loadScoped(user, "jobCards", scopeSp, { status: "Closed" }), loadScoped(user, "psf", scopeSp)]);
  const have = new Set(existing.map((p) => p.jobCardId));
  const missing = closed.filter((j) => psfEligible(j) && !have.has(j.id));
  const created: PsfRecord[] = [];
  const store = getStore();
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    await store.transaction(async (tx) => {
      for (const j of chunk) await syncPsf(tx, j, "system");
    });
    const got = await store.getMany("psf", chunk.map(psfIdFor));
    created.push(...got.values());
  }
  return { existing, created };
}

export type PsfView = "current" | "previous" | "all";

export function psfView(sp: SP): PsfView {
  return sp.view === "previous" || sp.view === "all" ? sp.view : "current";
}

export function psfMonths(today = todayIST()) {
  const current = monthOf(today);
  return { current, previous: prevMonth(current) };
}

export const psfColumns: Column[] = [
  { key: "psfNo", label: "PSF No.", link: true },
  { key: "jobCardNo", label: "Job Card No." },
  { key: "closedDate", label: "Closed Date", type: "date" },
  { key: "customerName", label: "Customer Name" },
  { key: "customerMobile", label: "Mobile Number" },
  { key: "registrationNo", label: "Registration No." },
  { key: "model", label: "Model" },
  { key: "jobType", label: "Job Type" },
  { key: "technician", label: "Technician Name" },
  { key: "serviceAdvisor", label: "Service Adviser Name" },
  { key: "creName", label: "CRE" },
  { key: "rating", label: "Customer Rating", type: "number" },
  { key: "npsCategory", label: "NPS Category", type: "badge" },
  { key: "satisfaction", label: "Customer Satisfaction", type: "badge" },
  { key: "complaint", label: "Customer Complaint", wrap: true },
  { key: "dealerVoice", label: "Dealer Voice", wrap: true },
  { key: "status", label: "PSF Status", type: "badge" },
  { key: "action", label: "Action", link: true, screenOnly: true },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "jobCardDate", label: "Job Card Date", type: "date", exportOnly: true },
  { key: "frameNo", label: "Frame No.", exportOnly: true },
  { key: "note", label: "Note", exportOnly: true },
];

export interface PsfList {
  view: PsfView;
  month: string | null;
  rows: Row[];
  records: PsfRecord[];
  summary: NpsSummary;
  stats: Stat[];
  options: { models: string[]; technicians: string[]; advisers: string[]; jobTypes: string[]; cres: string[] };
}

/** PSF list of a view (Current Month / Previous Month by job card Closed date, or all history) with its NPS summary. */
export async function listPsf(user: SessionUser, sp: SP): Promise<PsfList> {
  const view = psfView(sp);
  const months = psfMonths();
  const month = view === "current" ? months.current : view === "previous" ? months.previous : /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : null;
  const [{ existing, created }, names] = await Promise.all([ensurePsf(user, sp), nameMaps()]);
  const byId = new Map([...existing, ...created].map((p) => [p.id, p]));
  // month views: active PSF of that Closed-date month; history: everything (also set-aside PSF)
  const inPeriod = [...byId.values()].filter((p) => (view === "all" ? true : p.active) && (!month || p.closedMonth === month));
  const records = inPeriod
    .filter((p) => !sp.status || p.status === sp.status)
    .filter((p) => !sp.category || (sp.category === "Not rated" ? !p.npsCategory : p.npsCategory === sp.category))
    .filter((p) => !sp.model || p.model === sp.model)
    .filter((p) => !sp.jobType || p.jobType === sp.jobType)
    .filter((p) => !sp.technician || p.technician === sp.technician)
    .filter((p) => !sp.adviser || p.serviceAdvisor === sp.adviser)
    .filter((p) => !sp.satisfaction || (sp.satisfaction === "Not set" ? !p.satisfaction : p.satisfaction === sp.satisfaction))
    .filter((p) => !sp.cre || (sp.cre === "Not assigned" ? !p.creName : p.creName === sp.cre))
    .filter((p) => dateFilter(sp, p.closedDate))
    .filter((p) => matches(sp.q, p.psfNo, p.jobCardNo, p.customerName, p.customerMobile, p.registrationNo, p.creName))
    .sort((a, b) => a.closedDate.localeCompare(b.closedDate) || a.jobCardNo.localeCompare(b.jobCardNo, "en-IN", { numeric: true }));
  const summary = npsSummary(records);
  const distinct = (f: (p: PsfRecord) => string) => [...new Set(inPeriod.map(f).filter(Boolean))].sort();
  const rows: Row[] = records.map((p) => ({
    id: p.id,
    href: `/psf/${p.id}`,
    psfNo: p.psfNo,
    jobCardNo: p.jobCardNo,
    closedDate: p.closedDate,
    customerName: p.customerName,
    customerMobile: p.customerMobile,
    registrationNo: p.registrationNo,
    model: p.model,
    jobType: p.jobType,
    technician: p.technician,
    serviceAdvisor: p.serviceAdvisor,
    creName: p.creName ?? "",
    rating: p.rating,
    npsCategory: p.npsCategory || "Not rated",
    satisfaction: p.satisfaction ?? "",
    complaint: p.complaint,
    dealerVoice: p.dealerVoice,
    status: p.status,
    action: p.status === "Open" ? "Update feedback" : "View",
    branch: names.branch.get(p.branchId) ?? "",
    dealer: names.dealer.get(p.dealerId) ?? "",
    jobCardDate: p.jobCardDate,
    frameNo: p.frameNo,
    note: p.active ? "" : p.inactiveReason,
  }));
  const label = month ? monthLabel(month, true) : "All months";
  const stats: Stat[] = [
    { label: "Total PSF", value: String(summary.total), sub: label },
    { label: "Open", value: String(summary.open), tone: summary.open ? "blue" : undefined },
    { label: "Closed", value: String(summary.closed), tone: "green" },
    { label: "Promoters (9-10)", value: String(summary.promoters), tone: "green" },
    { label: "Passives (7-8)", value: String(summary.passives), tone: "orange" },
    { label: "Detractors (0-6)", value: String(summary.detractors), tone: "red" },
    { label: "Total Calls", value: String(summary.calls), sub: "rated PSF only" },
    { label: "NPS", value: npsLabel(summary.nps), sub: "(Promoters − Detractors) / Total Calls × 100", tone: summary.nps === null ? undefined : summary.nps >= 0 ? "green" : "red" },
  ];
  return {
    view,
    month,
    rows,
    records,
    summary,
    stats,
    options: { models: distinct((p) => p.model), technicians: distinct((p) => p.technician), advisers: distinct((p) => p.serviceAdvisor), jobTypes: distinct((p) => p.jobType), cres: [...distinct((p) => p.creName ?? ""), "Not assigned"] },
  };
}

export const psfFilterOptions = { categories: [...NPS_CATEGORIES, "Not rated"], statuses: [...PSF_STATUSES], satisfaction: [...PSF_SATISFACTION, "Not set"] };

/** Follow-up form (job card details are never edited here). */
export const psfFeedbackSections: FormSection[] = [
  {
    title: "Customer feedback",
    fields: [
      {
        name: "rating",
        label: "Customer Rating (0-10)",
        type: "select",
        options: Array.from({ length: 11 }, (_, i) => String(10 - i)),
        hint: "0-6 Detractor, 7-8 Passive, 9-10 Promoter. Leave it empty until the customer gives a rating (an empty rating is not counted in NPS).",
      },
      {
        name: "satisfaction",
        label: "Customer Satisfaction",
        type: "select",
        options: [...PSF_SATISFACTION],
        hint: "Left empty, it is set from the rating: 10 = Satisfied, below 10 = Dissatisfied. Change it later when the customer is satisfied.",
      },
      { name: "complaint", label: "Customer Complaint", type: "textarea", maxLength: 2000, wide: true, hint: "Only what the customer says. Leave empty when there is no complaint." },
      { name: "dealerVoice", label: "Dealer Voice", type: "textarea", maxLength: 2000, wide: true, hint: "The dealer's response, explanation or action taken." },
      { name: "creId", label: "Assigned CRE", type: "select", dynamic: true, hint: "Who calls the customer. From Employees of this branch with designation CRE." },
      { name: "status", label: "PSF Status", type: "select", required: true, options: [...PSF_STATUSES], hint: "Close the PSF when the follow-up is complete." },
    ],
  },
];

export { npsCategory };
