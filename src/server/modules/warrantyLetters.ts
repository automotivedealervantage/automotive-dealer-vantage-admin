import "server-only";
import type { FormSection } from "@/lib/forms";
import { normalizeFrame } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import type { Column, Row } from "@/lib/table";
import type { WarrantyLetter, WarrantyRecipient } from "@/lib/types";
import { dateFilter, loadScoped, matches, RuleError, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";
import { billingProfile } from "./vehicleBilling";

/*
 * Vendor warranty letters (Tyre / Aux Battery): pick the vendor, look the frame number up,
 * preview, generate. A letter is a small snapshot record; the PDF is made by the browser
 * (print / Save as PDF) and never stored. Old letters are never edited: a new letter is made.
 */

/** Dealer whose letters / recipients a user works on: the user's own; Super Admin picks one. */
export async function letterDealerId(user: SessionUser, dealerId: string): Promise<string> {
  if (user.role !== "SUPER_ADMIN") {
    if (!user.dealerId || dealerId !== user.dealerId) throw new RuleError("Record not found, or you do not have access to it.");
    return dealerId;
  }
  if (!dealerId || !(await getStore().get("dealers", dealerId))) throw new RuleError("Choose a dealer.");
  return dealerId;
}

export async function warrantyRecipients(dealerId: string): Promise<WarrantyRecipient[]> {
  if (!dealerId) return [];
  return (await getStore().list("warrantyRecipients", { dealerId, branchId: "" })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Dealer details printed under the logo: the Seller details of Vehicle Billing, else the dealer profile. */
export async function letterSender(dealerId: string): Promise<WarrantyLetter["sender"]> {
  const [p, dealer] = await Promise.all([billingProfile(dealerId), getStore().get("dealers", dealerId)]);
  return {
    name: p.legalName || dealer?.name || "",
    address: p.showroomAddress || p.regdAddress || "",
    phone: p.phone || p.landline || dealer?.mobile || "",
    gstin: p.gstin,
    email: p.email,
  };
}

export type FoundVehicle = { source: WarrantyLetter["vehicleSource"]; customerName: string; mobile: string; registrationNo: string; model: string };

/**
 * Vehicle details of a frame number in the dealer's Vehicle Master; blanks are filled from
 * Service Tracker (vehicles sold before the DMS are only there). Nothing is written back.
 */
export async function findLetterVehicle(dealerId: string, frameNo: string): Promise<FoundVehicle | null> {
  const frame = normalizeFrame(frameNo);
  if (!frame) return null;
  const store = getStore();
  const [vm, st] = await Promise.all([store.list("vehicles", { dealerId, chassisNo: frame }), store.list("serviceVehicles", { dealerId, frameNo: frame })]);
  const v = vm[0];
  const s = st[0];
  if (!v && !s) return null;
  return {
    source: v ? "Vehicle Master" : "Service Tracker",
    customerName: v?.customerName || s?.customerName || "",
    mobile: v?.mobileNo || s?.mobileNumber || "",
    registrationNo: v?.registrationNo || s?.registrationNo || "",
    model: v?.modelDescription || s?.partDesc || "",
  };
}

export const recipientSections: FormSection[] = [
  {
    fields: [
      { name: "name", label: "Vendor / recipient name", required: true, maxLength: 120, wide: true, placeholder: "e.g. The Service Manager, ABC Tyres Pvt Ltd" },
      { name: "address", label: "Address", type: "textarea", required: true, maxLength: 400, hint: "Printed under the name, line by line." },
      { name: "active", label: "Status", type: "select", required: true, options: ["Active", "Inactive"], hint: "Inactive recipients are not offered on new letters." },
    ],
  },
];

export const letterColumns: Column[] = [
  { key: "letterNo", label: "Letter No.", link: true },
  { key: "letterDate", label: "Date", type: "date" },
  { key: "type", label: "Type", type: "badge" },
  { key: "recipientName", label: "Recipient" },
  { key: "customerName", label: "Customer" },
  { key: "frameNo", label: "Frame No." },
  { key: "createdBy", label: "Created By" },
  { key: "branch", label: "Branch" },
];

export async function listLetters(user: SessionUser, sp: SP): Promise<Row[]> {
  const [{ rows }, names] = await Promise.all([loadScoped(user, "warrantyLetters", sp), nameMaps()]);
  return rows
    .filter((l) => !sp.type || l.type === sp.type)
    .filter((l) => dateFilter(sp, l.letterDate))
    .filter((l) => matches(sp.q, l.letterNo, l.recipientName, l.customerName, l.mobile, l.frameNo, l.registrationNo, l.createdBy))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((l) => ({
      id: l.id,
      href: `/print/warranty-letter/${l.id}`,
      letterNo: l.letterNo,
      letterDate: l.letterDate,
      type: l.type,
      recipientName: l.recipientName,
      customerName: l.customerName,
      frameNo: l.frameNo,
      createdBy: l.createdBy,
      branch: names.branch.get(l.branchId) ?? "",
    }));
}
