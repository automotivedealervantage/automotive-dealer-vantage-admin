import "server-only";
import { notFound } from "next/navigation";
import { COURIER_REMARKS_FIELD, DESTINATION_FIELD, REASON_FIELD } from "@/lib/courier";
import { todayIST } from "@/lib/dates";
import { moneyShort } from "@/lib/format";
import type { FormSection } from "@/lib/forms";
import type { ModuleKey, SessionUser } from "@/lib/permissions";
import { claimExtraCredit, claimPending, CLAIM_STATUSES, DELIVERY_STATUSES, stageDays } from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import type { ClaimType } from "@/lib/types";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

export const CLAIM_KINDS = {
  warranty: { type: "Warranty" as ClaimType, module: "warranty" as ModuleKey, title: "Warranty Claim", prefix: "HOS" },
  fsc: { type: "FSC" as ClaimType, module: "fsc" as ModuleKey, title: "FSC Claim", prefix: "FSC" },
};
export type ClaimKind = keyof typeof CLAIM_KINDS;

const CREDITED = { field: "status", in: ["Credited", "Partially Credited"] };
const REJECTED = { field: "status", in: ["Rejected"] };

export function claimKind(slug: string) {
  if (slug !== "warranty" && slug !== "fsc") notFound();
  return { slug: slug as ClaimKind, ...CLAIM_KINDS[slug as ClaimKind] };
}

/** Core fields (claim no., invoice date, SAP RSO, claim value) are Super Admin-only after creation. */
export function claimSections(mode: "create" | "edit", canEditCore: boolean, kind: ClaimKind = "warranty", delivered = false): FormSection[] {
  const lockCore = mode === "edit" && !canEditCore;
  const sections: FormSection[] = [
    {
      title: "Claim",
      fields: [
        ...(mode === "edit" ? [{ name: "invoiceNo", label: "Claim / invoice no.", readOnly: true }] : []),
        { name: "invoiceDate", label: "Claim date (invoice date)", type: "date", required: true, notFuture: true, readOnly: lockCore, hint: "Decides the month in the Workshop Performance Report." },
        { name: "sapRsoNo", label: "SAP RSO no.", uppercase: true, maxLength: 40, readOnly: lockCore },
        { name: "claimValue", label: "Claim value (₹)", type: "money", required: true, min: 0.01, readOnly: lockCore },
      ],
    },
    {
      title: "Dispatch & delivery",
      fields: [
        { name: "courierName", label: "Courier company", maxLength: 80, suggest: true, hint: "Courier, docket no. and dispatch date go together. The docket then shows in Courier Docket Tracking." },
        { name: "lrNo", label: "Docket / LR no.", uppercase: true, maxLength: 40 },
        { name: "lrDate", label: "Dispatch / LR date", type: "date", notFuture: true },
        DESTINATION_FIELD,
        COURIER_REMARKS_FIELD,
        { name: "deliveryStatus", label: "Delivery status", type: "select", options: DELIVERY_STATUSES, required: true, hint: "Entering a delivery date marks it Delivered." },
        { name: "deliveryDate", label: "Delivery date", type: "date", notFuture: true, requiredIf: { field: "deliveryStatus", in: ["Delivered"] } },
        ...(delivered ? [REASON_FIELD] : []),
      ],
    },
  ];
  if (kind === "fsc") {
    sections.push({
      title: "Workshop report amounts",
      fields: [
        { name: "partsAmount", label: "Parts amount (₹)", type: "money", hint: "Non-Profit Parts (free services). Leave blank until known: the report shows it as Pending." },
        { name: "labourAmount", label: "Labour amount (₹)", type: "money", hint: "Free Service & PDI labour (counted 100% in Net Profit)." },
      ],
    });
  }
  if (mode === "edit") {
    sections.push({
      title: "Credit",
      fields: [
        { name: "status", label: "Claim status", type: "select", options: CLAIM_STATUSES, required: true, hint: "Claim value = credit + rejection + pending. Credited needs nothing pending." },
        { name: "creditValue", label: "Credit value (₹)", type: "money", requiredIf: CREDITED },
        { name: "creditDate", label: "Credit date", type: "date", notFuture: true, requiredIf: CREDITED },
        { name: "rejectionValue", label: "Rejection value (₹)", type: "money", requiredIf: REJECTED, hint: "Rejected: the part of the claim value not paid." },
        { name: "holdReason", label: "Hold reason", showIf: { field: "status", in: ["Hold"] }, requiredIf: { field: "status", in: ["Hold"] }, maxLength: 300 },
      ],
    });
  }
  sections.push({ fields: [{ name: "remarks", label: "Remarks", type: "textarea", maxLength: 1000 }] });
  return sections;
}

export const claimColumns: Column[] = [
  { key: "invoiceNo", label: "Claim no.", type: "mono", link: true },
  { key: "invoiceDate", label: "Invoice date", type: "date" },
  { key: "sapRsoNo", label: "SAP RSO no." },
  { key: "lrNo", label: "LR no." },
  { key: "claimValue", label: "Claim value", type: "money", total: true },
  { key: "creditValue", label: "Credit", type: "money", total: true },
  { key: "rejectionValue", label: "Rejection", type: "money", total: true },
  { key: "pendingValue", label: "Pending", type: "money", total: true },
  { key: "deliveryStatus", label: "Delivery", type: "badge" },
  { key: "status", label: "Status", type: "badge" },
  { key: "lrDeliveryDays", label: "Age LR→delivery", type: "days" },
  { key: "ageDays", label: "Age invoice→credit", type: "days" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "lrDate", label: "LR date", type: "date", exportOnly: true },
  { key: "courierName", label: "Courier", exportOnly: true },
  { key: "deliveryDate", label: "Delivery date", type: "date", exportOnly: true },
  { key: "creditDate", label: "Credit date", type: "date", exportOnly: true },
  { key: "extraCredit", label: "Extra credit", type: "money", exportOnly: true },
  { key: "holdReason", label: "Hold reason", exportOnly: true },
  { key: "remarks", label: "Remarks", exportOnly: true },
];

export async function listClaims(user: SessionUser, type: ClaimType, slug: string, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "claims", sp), nameMaps()]);
  const today = todayIST();
  const ofType = all.filter((c) => c.claimType === type);
  const list = ofType
    .filter((c) => !sp.status || c.status === sp.status)
    .filter((c) => !sp.delivery || c.deliveryStatus === sp.delivery)
    .filter((c) => dateFilter(sp, c.invoiceDate))
    .filter((c) => matches(sp.q, c.invoiceNo, c.sapRsoNo, c.lrNo, c.courierName, c.remarks))
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceNo.localeCompare(a.invoiceNo, "en", { numeric: true }));

  const rows: Row[] = list.map((c) => {
    const pending = claimPending(c.claimValue, c.creditValue, c.rejectionValue);
    return {
      id: c.id,
      href: `/claims/${slug}/${c.id}`,
      invoiceNo: c.invoiceNo,
      invoiceDate: c.invoiceDate,
      sapRsoNo: c.sapRsoNo,
      lrNo: c.lrNo,
      lrDate: c.lrDate,
      courierName: c.courierName,
      claimValue: c.claimValue,
      creditValue: c.creditValue,
      rejectionValue: c.rejectionValue,
      pendingValue: pending,
      extraCredit: claimExtraCredit(c.claimValue, c.creditValue, c.rejectionValue),
      deliveryStatus: c.deliveryStatus,
      deliveryDate: c.deliveryDate,
      creditDate: c.creditDate,
      status: c.status,
      holdReason: c.holdReason,
      remarks: c.remarks,
      // running while open; once credited the last count stays (never blank for a credited claim)
      lrDeliveryDays: stageDays(c.lrDate, c.deliveryDate, today),
      ageDays: c.creditDate ? stageDays(c.invoiceDate, c.creditDate, today) : pending > 0 ? stageDays(c.invoiceDate, "", today) : null,
      branch: names.branch.get(c.branchId) ?? "—",
      dealer: names.dealer.get(c.dealerId) ?? "—",
    };
  });

  const sum = (k: "claimValue" | "creditValue" | "rejectionValue") => list.reduce((s, c) => s + c[k], 0);
  const pendingTotal = list.reduce((s, c) => s + claimPending(c.claimValue, c.creditValue, c.rejectionValue), 0);
  const count = (s: string) => list.filter((c) => c.status === s).length;
  const stats: Stat[] = [
    { label: "Claims", value: String(list.length), tone: "blue", sub: `Value ${moneyShort(sum("claimValue"))}` },
    { label: "Credited", value: moneyShort(sum("creditValue")), tone: "green", sub: `${count("Credited")} fully credited` },
    { label: "Pending value", value: moneyShort(pendingTotal), tone: "orange", sub: `${count("Pending") + count("Partially Credited")} open claims`, href: `/claims/${slug}?status=Pending` },
    { label: "Rejected", value: moneyShort(sum("rejectionValue")), tone: "red", sub: `${count("Rejected")} rejected` },
    { label: "On hold", value: String(count("Hold")), tone: "purple", href: `/claims/${slug}?status=Hold` },
    { label: "On The Way", value: String(list.filter((c) => c.deliveryStatus === "On The Way").length), tone: "teal", href: `/claims/${slug}?delivery=On+The+Way` },
  ];
  return { rows, stats };
}
