import "server-only";
import { COURIER_REMARKS_FIELD, DESTINATION_FIELD, REASON_FIELD } from "@/lib/courier";
import { todayIST } from "@/lib/dates";
import { moneyShort } from "@/lib/format";
import type { FormSection } from "@/lib/forms";
import { otherClaimDepartmentFilter, type SessionUser } from "@/lib/permissions";
import { CLAIM_DEPARTMENTS, otherClaimView, stageDays } from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import type { OtherClaim } from "@/lib/types";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

export const OTHER_CLAIM_TYPES = ["Sales Promotion", "Exchange Bonus", "Service Camp", "Display Support", "Activity Claim", "Other"] as const;
export const OTHER_CLAIM_STATUSES = ["Pending", "Processing", "Credited"] as const;

const OTHER_TYPE = { field: "claimType", in: ["Other"] };
const SENT = { field: "claimSent", in: ["Yes"] };

/** "Other" shows the type typed by the user. */
export const otherClaimTypeLabel = (c: { claimType: string; claimTypeOther?: string }) => (c.claimType === "Other" && c.claimTypeOther ? `Other: ${c.claimTypeOther}` : c.claimType);

/** Departments the user may create/see: Sales users -> Sales only, Service users -> Service only. */
export function allowedDepartments(user: SessionUser): string[] {
  const only = otherClaimDepartmentFilter(user);
  return only ? [only] : [...CLAIM_DEPARTMENTS];
}

export function otherClaimSections(user: SessionUser, delivered = false): FormSection[] {
  const depts = allowedDepartments(user);
  return [
    {
      title: "Claim",
      fields: [
        { name: "claimDate", label: "Claim date", type: "date", required: true, notFuture: true },
        { name: "documentsNo", label: "Document no.", uppercase: true, maxLength: 40 },
        { name: "claimType", label: "Claim type", type: "select", options: OTHER_CLAIM_TYPES, required: true },
        { name: "claimTypeOther", label: "Other claim type", maxLength: 80, showIf: OTHER_TYPE, requiredIf: OTHER_TYPE },
        { name: "claimDepartment", label: "Department", type: "select", options: depts, required: true, readOnly: depts.length === 1 },
        { name: "activityClaim", label: "Activity claim", type: "select", options: ["No", "Yes"], required: true },
        { name: "claimDescription", label: "Description", type: "textarea", required: true, maxLength: 1000 },
      ],
    },
    {
      title: "Submission",
      fields: [
        { name: "claimValue", label: "Claim value (₹)", type: "money", required: true, min: 0.01 },
        { name: "claimSent", label: "Claim sent to company", type: "select", options: ["No", "Yes"], required: true },
        { name: "claimSentDate", label: "Claim sent date", type: "date", notFuture: true, showIf: SENT, requiredIf: SENT },
        { name: "courierName", label: "Courier company", maxLength: 80, suggest: true, showIf: SENT, requiredIf: SENT },
        { name: "lrNo", label: "Docket / LR no.", uppercase: true, maxLength: 40, showIf: SENT, requiredIf: SENT },
        { name: "lrDate", label: "Dispatch / LR date", type: "date", notFuture: true, showIf: SENT, hint: "The docket then shows in Courier Docket Tracking." },
        { ...DESTINATION_FIELD, showIf: SENT },
        { ...COURIER_REMARKS_FIELD, showIf: SENT },
        { name: "deliveryDate", label: "Delivery date", type: "date", notFuture: true, showIf: SENT, hint: "When the papers reached the company." },
        ...(delivered ? [REASON_FIELD] : []),
      ],
    },
    {
      title: "Credit",
      fields: [
        { name: "creditValue", label: "Credit value (₹)", type: "money", hint: "Credit value and credit date go together." },
        { name: "creditDate", label: "Credit date", type: "date", notFuture: true },
        { name: "rejectionValue", label: "Rejection value (₹)", type: "money", hint: "The part of the claim value not paid. The rest stays pending." },
        { name: "remarks", label: "Remarks", type: "textarea", maxLength: 1000 },
      ],
    },
  ];
}

export const otherClaimColumns: Column[] = [
  { key: "claimDate", label: "Claim date", type: "date", link: true },
  { key: "documentsNo", label: "Document no." },
  { key: "claimType", label: "Type" },
  { key: "claimDepartment", label: "Dept." },
  { key: "claimValue", label: "Claim value", type: "money", total: true },
  { key: "creditValue", label: "Credit", type: "money", total: true },
  { key: "rejectionValue", label: "Rejection", type: "money", total: true },
  { key: "pendingValue", label: "Pending", type: "money", total: true },
  { key: "claimStatus", label: "Status", type: "badge" },
  { key: "lrDeliveryDays", label: "Age LR→delivery", type: "days" },
  { key: "noOfDays", label: "Age sent→credit", type: "days" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "claimDescription", label: "Description", exportOnly: true },
  { key: "activityClaim", label: "Activity claim", exportOnly: true },
  { key: "claimSent", label: "Claim sent", exportOnly: true },
  { key: "claimSentDate", label: "Sent date", type: "date", exportOnly: true },
  { key: "courierName", label: "Courier company", exportOnly: true },
  { key: "lrNo", label: "LR no.", exportOnly: true },
  { key: "lrDate", label: "LR date", type: "date", exportOnly: true },
  { key: "deliveryDate", label: "Delivery date", type: "date", exportOnly: true },
  { key: "creditDate", label: "Credit date", type: "date", exportOnly: true },
  { key: "extraCreditValue", label: "Extra credit", type: "money", exportOnly: true },
  { key: "remarks", label: "Remarks", exportOnly: true },
];

/** Other claims visible to the user (scope + department restriction). */
export async function visibleOtherClaims(user: SessionUser, sp: SP): Promise<OtherClaim[]> {
  const { rows } = await loadScoped(user, "otherClaims", sp);
  const dept = otherClaimDepartmentFilter(user);
  return dept ? rows.filter((c) => c.claimDepartment === dept) : rows;
}

export async function listOtherClaims(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [all, names] = await Promise.all([visibleOtherClaims(user, sp), nameMaps()]);
  const today = todayIST();
  const viewed = all.map((c) => ({ c, v: otherClaimView(c, today) }));
  const list = viewed
    .filter(({ c }) => !sp.department || c.claimDepartment === sp.department)
    .filter(({ c }) => !sp.type || c.claimType === sp.type)
    .filter(({ v }) => !sp.status || v.claimStatus === sp.status)
    .filter(({ c }) => dateFilter(sp, c.claimDate))
    .filter(({ c }) => matches(sp.q, c.documentsNo, c.claimType, c.claimTypeOther, c.claimDescription, c.lrNo, c.courierName, c.remarks))
    .sort((a, b) => b.c.claimDate.localeCompare(a.c.claimDate));
  const rows: Row[] = list.map(({ c, v }) => ({
    id: c.id,
    href: `/other-claims/${c.id}`,
    claimDate: c.claimDate,
    documentsNo: c.documentsNo,
    claimType: otherClaimTypeLabel(c),
    claimDepartment: c.claimDepartment,
    claimDescription: c.claimDescription,
    activityClaim: c.activityClaim,
    claimSent: c.claimSent,
    claimSentDate: c.claimSentDate,
    courierName: c.courierName ?? "",
    lrNo: c.lrNo ?? "",
    lrDate: c.lrDate ?? "",
    deliveryDate: c.deliveryDate ?? "",
    lrDeliveryDays: c.claimSent === "Yes" ? stageDays(c.lrDate, c.deliveryDate, today) : null,
    claimValue: c.claimValue,
    creditValue: c.creditValue,
    creditDate: c.creditDate,
    rejectionValue: c.rejectionValue,
    pendingValue: v.pendingValue,
    extraCreditValue: v.extraCreditValue,
    claimStatus: v.claimStatus,
    noOfDays: c.claimSent === "Yes" ? v.noOfDays : null,
    remarks: c.remarks,
    branch: names.branch.get(c.branchId) ?? "—",
    dealer: names.dealer.get(c.dealerId) ?? "—",
  }));
  const sum = (f: (x: (typeof list)[number]) => number) => list.reduce((s, x) => s + f(x), 0);
  const by = (s: string) => list.filter((x) => x.v.claimStatus === s).length;
  const stats: Stat[] = [
    { label: "Other claims", value: String(list.length), tone: "blue", sub: `Value ${moneyShort(sum((x) => x.c.claimValue))}` },
    { label: "Credited", value: moneyShort(sum((x) => x.c.creditValue)), tone: "green", sub: `${by("Credited")} credited` },
    { label: "Pending value", value: moneyShort(sum((x) => x.v.pendingValue)), tone: "orange", sub: `${by("Pending")} not sent · ${by("Processing")} processing` },
    { label: "Extra credit", value: moneyShort(sum((x) => x.v.extraCreditValue)), tone: "teal" },
  ];
  return { rows, stats };
}
