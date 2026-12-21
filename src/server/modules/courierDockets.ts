import "server-only";
import { randomUUID } from "node:crypto";
import { COURIER_REMARKS_FIELD, DESTINATION_FIELD, REASON_FIELD } from "@/lib/courier";
import { isValidDate, todayIST } from "@/lib/dates";
import type { FieldDef, FormSection, FormValues, Option } from "@/lib/forms";
import { canAccess, otherClaimDepartmentFilter, type ModuleKey, type SessionUser } from "@/lib/permissions";
import { stageDays } from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import type { Claim, Courier, CourierDocket, DocketFields, EmailLog, OtherClaim } from "@/lib/types";
import { audit } from "@/server/audit";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps, userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import type { DataStore } from "@/server/store/types";
import { otherClaimTypeLabel, visibleOtherClaims } from "./otherClaims";

/**
 * Courier dockets of Warranty, FSC and Other claims. A docket is part of its claim record: the
 * first dispatch is the claim's own courier fields, further dispatches are in `extraDockets`.
 * The claim screen and the central screen read and write that one record, so they never differ.
 */
export type DocketSource = "warranty" | "fsc" | "other";
export type ClaimRecord = Claim | OtherClaim;

export const DOCKET_SOURCES: Record<DocketSource, { label: string; module: ModuleKey }> = {
  warranty: { label: "Warranty Claim", module: "warranty" },
  fsc: { label: "FSC Claim", module: "fsc" },
  other: { label: "Other Claim", module: "otherClaims" },
};

/** Key of the first dispatch (the claim's own courier fields). */
export const FIRST_DOCKET = "1";
export const newDocketKey = () => randomUUID().replace(/-/g, "").slice(0, 10);

/** Docket id: "<source>~<claim id>~<key>"; without a key it refers to the claim. */
export const docketId = (source: DocketSource, claimId: string, key: string) => `${source}~${claimId}~${key}`;
export function parseDocketId(id: string): { source: DocketSource; claimId: string; key: string } | null {
  const [source, claimId, key = ""] = String(id ?? "").split("~");
  return claimId && Object.hasOwn(DOCKET_SOURCES, source) ? { source: source as DocketSource, claimId, key } : null;
}
export const docketCollection = (source: DocketSource) => (source === "other" ? "otherClaims" : "claims");

export interface DocketView extends CourierDocket {
  id: string;
  source: DocketSource;
  claimId: string;
  claimNo: string;
  claimHref: string;
  dealerId: string;
  branchId: string;
  status: "On The Way" | "Delivered";
  /** days since dispatch; fixed at delivery. null = no dispatch date (older records) */
  days: number | null;
}

export const isOtherClaim = (c: ClaimRecord): c is OtherClaim => "claimDepartment" in c;
export const sourceOf = (c: ClaimRecord): DocketSource => (isOtherClaim(c) ? "other" : c.claimType === "FSC" ? "fsc" : "warranty");
export const claimNoOf = (c: ClaimRecord) => (isOtherClaim(c) ? c.documentsNo || otherClaimTypeLabel(c) : c.invoiceNo);
export const claimHrefOf = (c: ClaimRecord) => (isOtherClaim(c) ? `/other-claims/${c.id}` : `/claims/${sourceOf(c)}/${c.id}`);

/** The claim's own courier fields. */
export function firstDocket(c: Partial<DocketFields>): DocketFields {
  return {
    courierName: c.courierName ?? "",
    lrNo: c.lrNo ?? "",
    lrDate: c.lrDate ?? "",
    destination: c.destination ?? "",
    courierRemarks: c.courierRemarks ?? "",
    deliveryDate: c.deliveryDate ?? "",
  };
}
export const hasDocket = (d: Pick<DocketFields, "courierName" | "lrNo" | "lrDate">) => !!(d.courierName || d.lrNo || d.lrDate);

/** Every dispatch of a claim. */
export function docketsOf(c: ClaimRecord, today = todayIST()): DocketView[] {
  const source = sourceOf(c);
  const first = firstDocket(c);
  const list: CourierDocket[] = [
    ...(hasDocket(first) ? [{ ...first, key: FIRST_DOCKET, deliveredBy: c.deliveredBy ?? "", deliveredAt: c.deliveredAt ?? "" }] : []),
    ...(c.extraDockets ?? []),
  ];
  return list.map((d) => ({
    ...d,
    id: docketId(source, c.id, d.key),
    source,
    claimId: c.id,
    claimNo: claimNoOf(c),
    claimHref: claimHrefOf(c),
    dealerId: c.dealerId,
    branchId: c.branchId,
    status: d.deliveryDate ? "Delivered" : "On The Way",
    days: stageDays(d.lrDate, d.deliveryDate, today),
  }));
}

/** Whether the user may work on this claim (module, dealer / branch and Other Claim department). */
function canUseClaim(user: SessionUser, source: DocketSource, c: ClaimRecord | null): c is ClaimRecord {
  if (!c || !userCanSee(user, c) || sourceOf(c) !== source || !canAccess(user, DOCKET_SOURCES[source].module)) return false;
  const dept = otherClaimDepartmentFilter(user);
  return !(dept && isOtherClaim(c) && c.claimDepartment !== dept);
}

/** The claim of a docket (or claim) reference, or null when it is missing or not the user's. */
export async function docketClaim(user: SessionUser, id: string, store: DataStore = getStore()): Promise<{ claim: ClaimRecord; source: DocketSource; key: string } | null> {
  const ref = parseDocketId(id);
  if (!ref) return null;
  const claim: ClaimRecord | null = await store.get(docketCollection(ref.source), ref.claimId);
  return canUseClaim(user, ref.source, claim) ? { claim, source: ref.source, key: ref.key } : null;
}

export async function findDocket(user: SessionUser, id: string): Promise<{ claim: ClaimRecord; docket: DocketView } | null> {
  const found = await docketClaim(user, id);
  const docket = found && docketsOf(found.claim).find((d) => d.key === found.key);
  return docket ? { claim: found.claim, docket } : null;
}

/** All dockets in the user's scope, from the claim modules the user may open. */
export async function loadDockets(user: SessionUser, sp: SP): Promise<DocketView[]> {
  const main = canAccess(user, "warranty") || canAccess(user, "fsc");
  const [claims, others] = await Promise.all([main ? loadScoped(user, "claims", sp).then((r) => r.rows) : [], canAccess(user, "otherClaims") ? visibleOtherClaims(user, sp) : []]);
  const today = todayIST();
  return [...claims, ...others].filter((c) => canAccess(user, DOCKET_SOURCES[sourceOf(c)].module)).flatMap((c) => docketsOf(c, today));
}

// ---------------------------------------------------------------------------
// Form fields and rules (the same on the claim and on the central screen)
// ---------------------------------------------------------------------------

const DELIVERY_FIELD: FieldDef = { name: "deliveryDate", label: "Delivery date", type: "date", notFuture: true, hint: "Leave blank until the delivery is confirmed. A date makes the docket Delivered." };

export function docketSections(delivered: boolean): FormSection[] {
  return [
    {
      fields: [
        { name: "courierName", label: "Courier company", required: true, maxLength: 80, suggest: true },
        { name: "lrNo", label: "Docket / LR no.", required: true, uppercase: true, maxLength: 40 },
        { name: "lrDate", label: "Dispatch date", type: "date", required: true, notFuture: true },
        DESTINATION_FIELD,
        COURIER_REMARKS_FIELD,
        DELIVERY_FIELD,
        ...(delivered ? [REASON_FIELD] : []),
      ],
    },
  ];
}
export const confirmDeliverySections: FormSection[] = [{ fields: [{ ...DELIVERY_FIELD, required: true, hint: "The date the courier delivered the docket." }] }];

const DOCKET_KEYS = ["deliveryDate", "lrDate", "lrNo", "courierName", "destination", "courierRemarks"] as const;
const DOCKET_LABELS: Record<(typeof DOCKET_KEYS)[number], string> = { deliveryDate: "Delivery date", lrDate: "Dispatch date", lrNo: "Docket no.", courierName: "Courier", destination: "Destination", courierRemarks: "Remarks" };
export const EMPTY_DOCKET: DocketFields = { courierName: "", lrNo: "", lrDate: "", destination: "", courierRemarks: "", deliveryDate: "" };

export function docketValues(v: FormValues | DocketFields): DocketFields {
  const r = v as Record<string, string | undefined>;
  return { courierName: r.courierName ?? "", lrNo: r.lrNo ?? "", lrDate: r.lrDate ?? "", destination: r.destination ?? "", courierRemarks: r.courierRemarks ?? "", deliveryDate: r.deliveryDate ?? "" };
}

const plainNo = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Courier names are compared without capitals and extra spaces. */
export const plainCourier = (v: string) => v.trim().replace(/\s+/g, " ").toLowerCase();

/** Rules for a changed docket. A claim saved without touching its courier fields is never blocked by them. */
export function docketErrors(prev: DocketFields, next: DocketFields, otherNumbers: string[], reason: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (DOCKET_KEYS.every((k) => prev[k] === next[k])) return e;
  if (hasDocket(next) || next.destination || next.courierRemarks) {
    if (!next.courierName) e.courierName = "Enter the courier company.";
    if (!next.lrNo) e.lrNo = "Enter the docket / LR number.";
    if (!next.lrDate) e.lrDate = "Enter the dispatch date.";
  }
  if (next.lrNo && otherNumbers.some((n) => plainNo(n) === plainNo(next.lrNo))) e.lrNo = "This claim already has a docket with this number.";
  if (next.deliveryDate && next.lrDate && next.deliveryDate < next.lrDate) e.deliveryDate = "Delivery date cannot be before the dispatch date.";
  if (prev.deliveryDate && prev.deliveryDate !== next.deliveryDate && !reason.trim()) e.deliveryReason = "Enter the reason for changing the delivery date.";
  return e;
}

/** Who confirmed the delivery and when; a later correction stays in the change history. */
export function deliveredPatch(prev: DocketFields, next: DocketFields, user: SessionUser): { deliveredBy?: string; deliveredAt?: string } {
  if (!next.deliveryDate) return prev.deliveryDate ? { deliveredBy: "", deliveredAt: "" } : {};
  return prev.deliveryDate ? {} : { deliveredBy: user.username, deliveredAt: new Date().toISOString() };
}

/** Audit entry of a docket, with old and new values (nothing when unchanged). */
export async function auditDocket(user: SessionUser, claim: ClaimRecord, key: string, prev: DocketFields, next: DocketFields, reason: string, tx: DataStore): Promise<void> {
  const changed = DOCKET_KEYS.filter((k) => prev[k] !== next[k]);
  if (!changed.length || (!hasDocket(prev) && !hasDocket(next))) return;
  const parts = [
    ...(!!prev.deliveryDate !== !!next.deliveryDate ? [next.deliveryDate ? "Status: On The Way → Delivered" : "Status: Delivered → On The Way"] : []),
    ...(reason.trim() && changed.includes("deliveryDate") ? [`Reason: ${reason.trim()}`] : []),
    ...changed.map((k) => `${DOCKET_LABELS[k]}: ${prev[k] || "—"} → ${next[k] || "—"}`),
  ];
  const source = sourceOf(claim);
  const created = !hasDocket(prev);
  await audit(user, created ? "create" : "update", `${source} courier docket`, docketId(source, claim.id, key), `${created ? "Docket created" : "Docket changed"} (${claimNoOf(claim)}). ${parts.join("; ")}`, { dealerId: claim.dealerId, branchId: claim.branchId }, tx);
}

export async function docketHistory(d: DocketView) {
  const list = await getStore().list("auditLogs", { dealerId: d.dealerId, branchId: d.branchId, entityId: d.id });
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ---------------------------------------------------------------------------
// Courier companies (per dealer)
// ---------------------------------------------------------------------------

export async function couriers(dealerId: string): Promise<Courier[]> {
  if (!dealerId) return [];
  return (await getStore().list("couriers", { dealerId, branchId: "" })).sort((a, b) => a.name.localeCompare(b.name));
}

export const findCourier = (list: Courier[], name: string) => list.find((c) => plainCourier(c.name) === plainCourier(name));
/** The spelling of the courier list, when the typed name is in it. */
export async function courierSpelling(dealerId: string, name: string): Promise<string> {
  return name ? findCourier(await couriers(dealerId), name)?.name ?? name : "";
}

/** Courier names offered while typing (Super Admin on a new claim: of all dealers). */
export async function courierOptions(user: SessionUser, dealerId?: string): Promise<Option[]> {
  const id = user.role === "SUPER_ADMIN" ? dealerId : user.dealerId ?? "";
  const list = id === undefined ? await getStore().list("couriers") : await couriers(id);
  return [...new Set(list.filter((c) => c.active).map((c) => c.name))].sort((a, b) => a.localeCompare(b)).map((n) => ({ value: n, label: n }));
}

export const courierSections: FormSection[] = [
  {
    fields: [
      { name: "name", label: "Courier company", required: true, maxLength: 80 },
      { name: "email", label: "Email for delivery follow-up", type: "emails", maxLength: 1000, hint: "Filled in as To on docket follow-up emails. Separate several with commas." },
      { name: "active", label: "Status", type: "select", required: true, options: ["Active", "Inactive"], hint: "Inactive couriers are not offered on claims." },
    ],
  },
];

// ---------------------------------------------------------------------------
// Email follow-up of dockets
// ---------------------------------------------------------------------------

/** Follow-up emails that include courier dockets, newest first (whole dealer: one email may hold dockets of several branches). */
export async function docketEmails(user: SessionUser, dealerId?: string): Promise<EmailLog[]> {
  const id = user.role === "SUPER_ADMIN" ? dealerId || undefined : user.dealerId ?? "";
  if (id === "") return [];
  const list = await getStore().list(
    "emailLogs",
    { dealerId: id, hasDockets: true },
    { fields: ["records", "status", "toEmails", "subject", "sentBy", "sentAt", "createdAt", "nextFollowUpDate", "followUpNote", "followUpResponse", "error"] },
  );
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export const emailsOfDocket = (logs: EmailLog[], id: string) => logs.filter((l) => l.records?.some((r) => r.module === "courier" && r.id === id));

export interface DocketFollowUp {
  lastSentAt: string;
  nextDate: string;
}
export function docketFollowUp(logs: EmailLog[], id: string): DocketFollowUp {
  const last = emailsOfDocket(logs, id).find((l) => l.status === "Sent");
  return { lastSentAt: last?.sentAt ?? "", nextDate: last?.nextFollowUpDate ?? "" };
}

/**
 * Why an On The Way docket needs a follow-up now ("" = not yet): its next follow-up date has come,
 * or it passed the dealer's day limit and was never followed up. Worked out on every read, so it
 * stops by itself when the docket is Delivered.
 */
export function reminderReason(d: DocketView, f: DocketFollowUp, afterDays: number, today = todayIST()): string {
  if (d.status !== "On The Way") return "";
  if (f.nextDate) return f.nextDate <= today ? "Next follow-up date reached" : "";
  return !f.lastSentAt && afterDays > 0 && d.days !== null && d.days >= afterDays ? `On the way for ${afterDays} days or more` : "";
}

export const composeHref = (d: DocketView, user: SessionUser) => `/email-followups?${new URLSearchParams({ modules: "courier", ...(user.role === "SUPER_ADMIN" ? { dealer: d.dealerId } : {}), pick: d.id }).toString()}`;

/** Pending docket reminders of one dealer, shown on the Email Follow-up screen. */
export async function docketReminders(user: SessionUser, dealerId: string, branch?: string): Promise<Row[]> {
  if (!canAccess(user, "courierDockets")) return [];
  const [dockets, logs, settings, names] = await Promise.all([
    loadDockets(user, { dealer: user.role === "SUPER_ADMIN" ? dealerId : undefined, branch }),
    docketEmails(user, dealerId),
    getStore().list("emailSettings", { dealerId }),
    nameMaps(),
  ]);
  const after = settings[0]?.courierReminderDays ?? 0;
  return dockets
    .map((d) => ({ d, f: docketFollowUp(logs, d.id) }))
    .map((x) => ({ ...x, reason: reminderReason(x.d, x.f, after) }))
    .filter((x) => x.reason)
    .sort((a, b) => (b.d.days ?? 0) - (a.d.days ?? 0))
    .map(({ d, f, reason }) => ({
      id: d.id,
      href: composeHref(d, user),
      lrNo: d.lrNo || "No number",
      courierName: d.courierName,
      claimNo: `${DOCKET_SOURCES[d.source].label} ${d.claimNo}`,
      days: d.days,
      reason,
      lastSentAt: f.lastSentAt,
      nextDate: f.nextDate,
      branch: names.branch.get(d.branchId) ?? "",
    }));
}
export const reminderColumns: Column[] = [
  { key: "lrNo", label: "Docket no.", link: true },
  { key: "courierName", label: "Courier" },
  { key: "claimNo", label: "Claim" },
  { key: "days", label: "Days count", type: "days" },
  { key: "reason", label: "Reminder", wrap: true },
  { key: "lastSentAt", label: "Last email", type: "timestamp" },
  { key: "nextDate", label: "Next follow-up", type: "date" },
  { key: "branch", label: "Branch" },
];

/** A follow-up date typed by the user ("" = none). */
export function followUpDateError(value: string, today = todayIST()): string {
  return !value ? "" : !isValidDate(value) ? "Enter a valid next follow-up date." : value < today ? "The next follow-up date cannot be in the past." : "";
}

// ---------------------------------------------------------------------------
// Central list and reports
// ---------------------------------------------------------------------------

const SOURCE_COLS: Column[] = [
  { key: "lrNo", label: "Docket / LR no.", link: true },
  { key: "source", label: "Source module" },
  { key: "claimNo", label: "Claim no.", hrefKey: "claimHref" },
];
const PLACE_COLS: Column[] = [
  { key: "dealer", label: "Dealer" },
  { key: "branch", label: "Branch" },
];
const LINKS: Column = { key: "links", label: "Action", type: "links", screenOnly: true };

export const onTheWayColumns: Column[] = [
  ...SOURCE_COLS,
  ...PLACE_COLS,
  { key: "courierName", label: "Courier company" },
  { key: "lrDate", label: "Dispatch date", type: "date" },
  { key: "days", label: "Days count", type: "days" },
  { key: "destination", label: "Destination" },
  { key: "status", label: "Status", type: "badge" },
  { key: "lastSentAt", label: "Last email follow-up", type: "timestamp" },
  { key: "nextDate", label: "Next follow-up", type: "date" },
  { key: "courierRemarks", label: "Remarks", exportOnly: true },
  LINKS,
];
export const deliveredColumns: Column[] = [
  ...SOURCE_COLS,
  { key: "courierName", label: "Courier company" },
  { key: "lrDate", label: "Dispatch date", type: "date" },
  { key: "deliveryDate", label: "Delivery date", type: "date" },
  { key: "days", label: "Delivery days", type: "days" },
  { key: "status", label: "Status", type: "badge" },
  { key: "deliveredBy", label: "Delivered by" },
  { key: "deliveredAt", label: "Delivered at", type: "timestamp" },
  ...PLACE_COLS,
  { key: "destination", label: "Destination", exportOnly: true },
  { key: "lastSentAt", label: "Last email follow-up", type: "timestamp", exportOnly: true },
  { key: "courierRemarks", label: "Remarks", exportOnly: true },
  LINKS,
];
export const docketEmailColumns: Column[] = [
  ...SOURCE_COLS,
  { key: "courierName", label: "Courier company" },
  { key: "status", label: "Docket status", type: "badge" },
  { key: "days", label: "Days count", type: "days" },
  { key: "sentAt", label: "Email date", type: "timestamp" },
  { key: "toEmails", label: "Recipient", wrap: true },
  { key: "result", label: "Result", type: "badge" },
  { key: "nextDate", label: "Next follow-up", type: "date" },
  { key: "sentBy", label: "Sent by" },
  { key: "note", label: "Remarks", wrap: true },
  { key: "response", label: "Response", wrap: true },
  { key: "emailsSent", label: "Emails sent for docket", type: "number", exportOnly: true },
  { key: "subject", label: "Subject", exportOnly: true },
  { key: "error", label: "Delivery note", exportOnly: true },
  ...PLACE_COLS,
];

export const docketListView = (sp: SP) => (sp.view === "delivered" || sp.view === "emails" ? sp.view : "way");

export async function listDockets(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[]; courierNames: string[] }> {
  const view = docketListView(sp);
  const [all, logs, names] = await Promise.all([loadDockets(user, sp), docketEmails(user, sp.dealer), nameMaps()]);
  const byDelivery = view === "delivered" && sp.dateBy === "delivery";
  const found = all
    .filter((d) => !sp.source || d.source === sp.source)
    .filter((d) => !sp.courier || plainCourier(d.courierName) === plainCourier(sp.courier))
    .filter((d) => matches(sp.q, d.claimNo, d.lrNo, d.courierName, d.destination));
  const common = (d: DocketView): Row => ({
    id: d.id,
    href: `/courier-dockets/${d.id}`,
    source: DOCKET_SOURCES[d.source].label,
    claimNo: d.claimNo,
    claimHref: d.claimHref,
    dealer: names.dealer.get(d.dealerId) ?? "—",
    branch: names.branch.get(d.branchId) ?? "—",
    courierName: d.courierName,
    lrNo: d.lrNo || "No number",
    lrDate: d.lrDate,
    days: d.days,
    destination: d.destination,
    status: d.status,
    courierRemarks: d.courierRemarks,
  });
  let rows: Row[];
  if (view === "emails") {
    rows = found
      .flatMap((d) => {
        const mine = emailsOfDocket(logs, d.id);
        const emailsSent = mine.filter((l) => l.status === "Sent").length;
        return mine
          .filter((l) => dateFilter(sp, todayIST(new Date(l.sentAt || l.createdAt))))
          .map((l) => ({
            ...common(d),
            id: `${l.id}|${d.id}`,
            sentAt: l.sentAt || l.createdAt,
            toEmails: l.toEmails,
            result: l.status,
            nextDate: l.nextFollowUpDate ?? "",
            sentBy: l.sentBy,
            note: l.followUpNote ?? "",
            response: l.followUpResponse ?? "",
            emailsSent,
            subject: l.subject,
            error: l.error,
          }));
      })
      .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  } else {
    const wanted = view === "delivered" ? "Delivered" : "On The Way";
    rows = found
      .filter((d) => d.status === wanted && dateFilter(sp, byDelivery ? d.deliveryDate : d.lrDate))
      .sort((a, b) => (view === "delivered" ? b.deliveryDate.localeCompare(a.deliveryDate) : (b.days ?? 0) - (a.days ?? 0)))
      .map((d) => {
        const f = docketFollowUp(logs, d.id);
        const links = [`View claim|${d.claimHref}`, `Edit docket|/courier-dockets/${d.id}`];
        if (view === "way") {
          links.push(`Confirm delivery|/courier-dockets/${d.id}?confirm=1`);
          if (canAccess(user, "emailFollowups")) links.push(`Email follow-up|${composeHref(d, user)}`);
        }
        return { ...common(d), deliveryDate: d.deliveryDate, deliveredBy: d.deliveredBy, deliveredAt: d.deliveredAt, lastSentAt: f.lastSentAt, nextDate: f.nextDate, links: links.join("\n") };
      });
  }
  const scope = new URLSearchParams({ ...(sp.dealer ? { dealer: sp.dealer } : {}), ...(sp.branch ? { branch: sp.branch } : {}) }).toString();
  const count = (s: DocketView["status"]) => String(all.filter((d) => d.status === s).length);
  const stats: Stat[] = [
    { label: "On The Way", value: count("On The Way"), tone: "blue", href: `/courier-dockets${scope ? `?${scope}` : ""}` },
    { label: "Delivered", value: count("Delivered"), tone: "green", href: `/courier-dockets?view=delivered${scope ? `&${scope}` : ""}` },
  ];
  const courierNames = [...new Map(all.filter((d) => d.courierName).map((d) => [plainCourier(d.courierName), d.courierName])).values()].sort((a, b) => a.localeCompare(b));
  return { rows, stats, courierNames };
}
