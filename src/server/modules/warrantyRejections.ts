import "server-only";
import { createHash } from "node:crypto";
import { todayIST } from "@/lib/dates";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import type { RejectionConfig, RejectionLetter } from "@/lib/types";
import { DEFAULT_DECISION_TEXT, isOverdue, parseDueKm, REJECTION_BATCH, REJECTION_GROUPS, REJECTION_MIN, REJECTION_TEMPLATE, rejectionGroup, serviceRows } from "@/lib/warrantyRejection";
import { dateFilter, getOwned, loadScoped, matches, type SP } from "@/server/common";
import type { RejectionView } from "@/server/rejectionPdf";
import { nameMaps, userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { loadServiceData } from "./service";
import { letterSender } from "./warrantyLetters";

/*
 * Vehicle Warranty Rejection: vehicles with two or more overdue scheduled services, worked out
 * live from Service Tracker (never stored, so a completed or corrected service counts at once).
 * Follow-ups are the Service Tracker calls. Only the issued notice is saved, as a snapshot.
 */

export const rejectionConfigId = (dealerId: string) => `warrantyRejection_${dealerId}`;

export const EMPTY_CONFIG: RejectionConfig = { contactName: "", contactMobile: "", graceDays: 0, dueKm: "", decisionText: DEFAULT_DECISION_TEXT, approvedBy: "", approvedAt: "" };

export async function rejectionConfig(dealerId: string): Promise<RejectionConfig> {
  return (await getStore().get("settings", rejectionConfigId(dealerId)))?.warrantyRejection ?? EMPTY_CONFIG;
}

export const configSections: FormSection[] = [
  {
    title: "Contact",
    fields: [
      { name: "contactName", label: "Contact person name", required: true, maxLength: 80, hint: "Printed on every new letter." },
      { name: "contactMobile", label: "Contact mobile number", type: "mobile", required: true },
    ],
  },
  {
    title: "Policy",
    fields: [
      { name: "graceDays", label: "Grace days after the due window", type: "number", required: true, min: 0, max: 365, hint: "A service is overdue when its last due date plus these days has passed. 0 = no grace." },
      { name: "dueKm", label: "Due KM of service 1, 2, 3…", maxLength: 200, placeholder: "e.g. 1000, 5000, 10000", hint: "From the manufacturer's schedule, separated by commas. Printed on the notice; leave empty if not used." },
      { name: "decisionText", label: "Warranty decision text", type: "textarea", required: true, maxLength: 1500, hint: "{count} becomes the number of overdue services." },
      { name: "approved", label: "Policy approval", type: "checkbox", required: true, placeholder: "I have checked that the grace days and the wording above follow the manufacturer's warranty terms", wide: true },
    ],
  },
];

export const overdueColumns: Column[] = [
  { key: "customerName", label: "Customer", link: true },
  { key: "mobile", label: "Mobile" },
  { key: "registrationNo", label: "Registration No." },
  { key: "frameNo", label: "Frame / Chassis No.", type: "mono" },
  { key: "model", label: "Vehicle Model" },
  { key: "due", label: "Total Due Services", type: "number" },
  { key: "lastFollowUp", label: "Last Follow-up", type: "date" },
  { key: "notice", label: "Notice" },
  { key: "open", label: "Actions", type: "links", screenOnly: true },
  { key: "branch", label: "Branch" },
];

/** Both cards and the list of the chosen one (sp.group "2" or "3"; empty = both). */
export async function listOverdue(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const today = todayIST();
  const [{ vehicles, entriesBy, callsBy, names }, letters] = await Promise.all([loadServiceData(user, sp), loadScoped(user, "rejectionLetters", sp)]);
  const dealers = [...new Set(vehicles.map((v) => v.dealerId))];
  const grace = new Map(await Promise.all(dealers.map(async (d) => [d, (await rejectionConfig(d)).graceDays] as const)));
  const issued = new Map(letters.rows.filter((l) => l.status === "Issued").map((l) => [l.vehicleId, l.letterNo]));
  const due = vehicles
    .map((v) => ({ v, entries: entriesBy.get(v.id) ?? [] }))
    .map((x) => ({ ...x, count: x.entries.filter((e) => isOverdue(e, grace.get(x.v.dealerId) ?? 0, today)).length }))
    .filter((x) => x.count >= REJECTION_MIN);
  const shown = due
    .filter((x) => !sp.group || rejectionGroup(x.count) === sp.group)
    .filter((x) => !sp.notice || (sp.notice === "Issued") === issued.has(x.v.id))
    .sort((a, b) => b.count - a.count || a.v.customerName.localeCompare(b.v.customerName));
  // the registration number is often only in the Vehicle Master
  const blank = shown.filter((x) => !x.v.registrationNo && x.v.sourceVehicleId).map((x) => x.v.sourceVehicleId);
  const master = blank.length ? await getStore().getMany("vehicles", blank) : new Map();
  const rows = shown
    .map(({ v, entries, count }): Row => ({
      id: v.id,
      href: `/warranty-rejections/${v.id}`,
      customerName: v.customerName,
      mobile: v.mobileNumber,
      registrationNo: v.registrationNo || master.get(v.sourceVehicleId)?.registrationNo || "",
      frameNo: v.frameNo,
      model: v.partDesc,
      due: count,
      lastFollowUp: entries.flatMap((e) => callsBy.get(e.id) ?? []).reduce((d, c) => (c.callDate > d ? c.callDate : d), ""),
      notice: issued.get(v.id) ?? "",
      open: [`View|/warranty-rejections/${v.id}`, `Add follow-up|/warranty-rejections/${v.id}?tab=followups`, `Generate letter|/warranty-rejections/issue?ids=${v.id}`].join("\n"),
      branch: names.branch.get(v.branchId) ?? "",
    }))
    .filter((r) => matches(sp.q, r.customerName as string, r.mobile as string, r.registrationNo as string, r.frameNo as string, r.model as string));
  const stats: Stat[] = REJECTION_GROUPS.map((g) => ({
    label: g.label,
    value: String(due.filter((x) => rejectionGroup(x.count) === g.key).length),
    tone: g.key === "2" ? "orange" : "red",
    sub: g.key === "2" ? "exactly two overdue scheduled services" : "three or more overdue scheduled services",
    href: `/warranty-rejections?group=${g.key}${sp.dealer ? `&dealer=${sp.dealer}` : ""}${sp.branch ? `&branch=${sp.branch}` : ""}`,
  }));
  return { rows, stats };
}

export interface NoticeDraft {
  vehicleId: string;
  dealerId: string;
  branchId: string;
  view: RejectionView;
  /** fingerprint of what the user reviewed; the notice is refused when the records changed since */
  reviewed: string;
  /** a notice of this vehicle that is still valid */
  existing: { id: string; letterNo: string } | null;
  /** why it cannot be issued now */
  problems: string[];
}

/** Everything the notice of a vehicle would print now. Read only: Service Tracker and masters are never changed. */
export async function noticeDraft(user: SessionUser, vehicleId: string): Promise<NoticeDraft> {
  const store = getStore();
  const sv = await getOwned(user, "serviceVehicles", vehicleId);
  const [entries, calls, letters, cfg, sender, master, sales] = await Promise.all([
    store.list("serviceEntries", { vehicleId: sv.id }),
    store.list("serviceCalls", { vehicleId: sv.id }),
    store.list("rejectionLetters", { vehicleId: sv.id }),
    rejectionConfig(sv.dealerId),
    letterSender(sv.dealerId),
    sv.sourceVehicleId ? store.get("vehicles", sv.sourceVehicleId) : null,
    sv.sourceVehicleId ? store.list("vehicleSales", { vehicleId: sv.sourceVehicleId }) : [],
  ]);
  const today = todayIST();
  const services = serviceRows(entries, (id) => calls.filter((c) => c.serviceId === id).length, { graceDays: cfg.graceDays, dueKm: parseDueKm(cfg.dueKm) }, today);
  const overdueCount = services.filter((s) => s.status === "Overdue").length;
  const sale = sales.filter((s) => s.status !== "Cancelled").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const view: RejectionView = {
    letterNo: "To be given on issue",
    letterDate: today,
    fy: "",
    status: "Draft",
    vehicleId: sv.id,
    sender,
    customerName: sv.customerName,
    mobile: sv.mobileNumber,
    address: sale ? [sale.address, sale.state, sale.pinCode].filter(Boolean).join(", ") : "",
    registrationNo: sv.registrationNo || master?.registrationNo || "",
    frameNo: sv.frameNo,
    engineNo: sv.engNo || master?.engineNo || "",
    model: sv.partDesc,
    saleDate: sv.saleDate,
    contactName: cfg.contactName,
    contactMobile: cfg.contactMobile,
    decisionText: cfg.decisionText,
    graceDays: cfg.graceDays,
    policyApprovedBy: cfg.approvedBy,
    policyApprovedAt: cfg.approvedAt,
    overdueCount,
    services,
    createdBy: user.username,
    templateVersion: REJECTION_TEMPLATE,
  };
  const problems: string[] = [];
  if (overdueCount < REJECTION_MIN) problems.push(`Only ${overdueCount} overdue service${overdueCount === 1 ? "" : "s"}; a notice needs at least ${REJECTION_MIN}.`);
  if (!cfg.approvedBy) problems.push("The dealer has not saved and approved the contact and policy text yet (Warranty Rejection → Settings).");
  if (!sender.name || !sender.address) problems.push("Dealer address is missing. The dealer login fills it in Vehicle Billing → Billing Masters → Seller details.");
  if (!sv.customerName) problems.push("Customer name is missing in Service Tracker.");
  const live = letters.find((l) => l.status === "Issued");
  return {
    vehicleId: sv.id,
    dealerId: sv.dealerId,
    branchId: sv.branchId,
    view,
    reviewed: createHash("sha256").update(JSON.stringify(view)).digest("hex").slice(0, 24),
    existing: live ? { id: live.id, letterNo: live.letterNo } : null,
    problems,
  };
}

/** Ids of an address like ?ids=a,b,c (at most one batch, no repeats). */
export const idList = (raw: unknown): string[] => [...new Set(String(raw ?? "").split(",").filter((x) => x && x.length < 80))].slice(0, REJECTION_BATCH);

/** Issued notices by id that the user may see, in the order asked for. */
export async function visibleNotices(user: SessionUser, ids: string[]): Promise<RejectionLetter[]> {
  const found = await getStore().getMany("rejectionLetters", ids);
  return ids.map((id) => found.get(id)).filter((l): l is RejectionLetter => !!l && userCanSee(user, l));
}

export const noticeColumns: Column[] = [
  { key: "letterNo", label: "Letter Ref. No.", link: true },
  { key: "letterDate", label: "Date", type: "date" },
  { key: "status", label: "Status", type: "badge" },
  { key: "customerName", label: "Customer" },
  { key: "mobile", label: "Mobile" },
  { key: "registrationNo", label: "Registration No." },
  { key: "frameNo", label: "Frame No.", type: "mono" },
  { key: "overdue", label: "Overdue services", type: "number" },
  { key: "createdAt", label: "Generated", type: "timestamp" },
  { key: "createdBy", label: "Generated by" },
  { key: "branch", label: "Branch" },
];

export async function listNotices(user: SessionUser, sp: SP): Promise<Row[]> {
  const [{ rows }, names] = await Promise.all([loadScoped(user, "rejectionLetters", sp), nameMaps()]);
  return rows
    .filter((l) => !sp.status || l.status === sp.status)
    .filter((l) => dateFilter(sp, l.letterDate))
    .filter((l) => matches(sp.q, l.letterNo, l.customerName, l.mobile, l.registrationNo, l.frameNo, l.createdBy))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((l) => ({
      id: l.id,
      href: `/warranty-rejections/letters/${l.id}`,
      letterNo: l.letterNo,
      letterDate: l.letterDate,
      status: l.status,
      customerName: l.customerName,
      mobile: l.mobile,
      registrationNo: l.registrationNo,
      frameNo: l.frameNo,
      overdue: l.overdueCount,
      createdAt: l.createdAt,
      createdBy: l.createdBy,
      branch: names.branch.get(l.branchId) ?? "",
    }));
}
