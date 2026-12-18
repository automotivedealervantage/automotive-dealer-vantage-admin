import { round2 } from "./format";
import type { InvoiceAmounts, VehicleBillingProfile, VehicleSale } from "./types";

/** The three billing steps of one vehicle sale. */
export const BILLING_STEPS = [
  { no: 1, title: "RTO", side: "Customer details", doc: "RTO Invoice" },
  { no: 2, title: "Finance & Insurance", side: "Finance and insurance details", doc: "Finance & Insurance Invoice" },
  { no: 3, title: "Tax Invoice", side: "RTO and insurance details", doc: "Tax Invoice" },
] as const;

export const GST_RATES = ["5", "12", "18", "28"] as const;

/** GST state codes (place of supply). */
export const GST_STATES = [
  "01-Jammu and Kashmir", "02-Himachal Pradesh", "03-Punjab", "04-Chandigarh", "05-Uttarakhand", "06-Haryana", "07-Delhi", "08-Rajasthan",
  "09-Uttar Pradesh", "10-Bihar", "11-Sikkim", "12-Arunachal Pradesh", "13-Nagaland", "14-Manipur", "15-Mizoram", "16-Tripura", "17-Meghalaya",
  "18-Assam", "19-West Bengal", "20-Jharkhand", "21-Odisha", "22-Chhattisgarh", "23-Madhya Pradesh", "24-Gujarat",
  "26-Dadra and Nagar Haveli and Daman and Diu", "27-Maharashtra", "29-Karnataka", "30-Goa", "31-Lakshadweep", "32-Kerala", "33-Tamil Nadu",
  "34-Puducherry", "35-Andaman and Nicobar Islands", "36-Telangana", "37-Andhra Pradesh", "38-Ladakh",
] as const;

export const EMPTY_PROFILE: VehicleBillingProfile = { legalName: "", regdAddress: "", showroomAddress: "", phone: "", email: "", gstin: "", state: "", landline: "", terms: "" };

/** Seller fields an invoice cannot be printed without. */
export function missingProfile(p: VehicleBillingProfile): string[] {
  const need: [keyof VehicleBillingProfile, string][] = [
    ["legalName", "Legal / trade name"],
    ["showroomAddress", "Showroom address"],
    ["gstin", "GSTIN"],
    ["state", "State"],
  ];
  return need.filter(([k]) => !p[k]?.trim()).map(([, l]) => l);
}

/**
 * Splits a price that includes GST: taxable = price / (1 + rate), tax = the rest.
 * Same state as the seller: half CGST, half SGST; another state: IGST.
 */
export function splitGst(price: number, gstRate: number, sameState: boolean, received = 0): InvoiceAmounts {
  const total = round2(price);
  const taxable = round2(total / (1 + gstRate / 100));
  const tax = round2(total - taxable);
  const cgst = sameState ? round2(tax / 2) : 0;
  const sgst = sameState ? round2(tax - cgst) : 0;
  return { price: total, taxable, gstRate, cgst, sgst, igst: sameState ? 0 : tax, tax, received: round2(received) };
}

export const stateCode = (state: string) => (/^(\d{2})-/.exec(state ?? "") ?? [])[1] ?? "";

/** Amounts of the document of a step. */
export function amountsOf(s: VehicleSale, step: 1 | 2 | 3): InvoiceAmounts | undefined {
  return step === 1 ? s.rto : step === 2 ? s.finance : s.invoice;
}

/** Invoice number in the series "2026-27/313": the number after the slash, or null. */
export function serialOf(invoiceNo: string, fy: string): number | null {
  const m = new RegExp(`^${fy.replace(/[-/]/g, "\\$&")}/(\\d{1,7})$`).exec(invoiceNo);
  return m ? Number(m[1]) : null;
}

/** Next number of the financial year series, after the highest used one. */
export function nextInvoiceNo(used: string[], fy: string): string {
  const max = Math.max(0, ...used.map((n) => serialOf(n, fy) ?? 0));
  return `${fy}/${max + 1}`;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function upTo999(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ""}`;
  return [h ? `${ONES[h]} Hundred` : "", rest].filter(Boolean).join(" ");
}

/** 447127 -> "Four Lakh Forty Seven Thousand One Hundred Twenty Seven Rupees only" (Indian system). */
export function rupeesInWords(amount: number): string {
  const total = Math.round(round2(amount) * 100);
  let rupees = Math.floor(total / 100);
  const paise = total % 100;
  if (!rupees && !paise) return "Zero Rupees only";
  const parts: string[] = [];
  const crore = Math.floor(rupees / 1e7);
  rupees %= 1e7;
  if (crore) parts.push(`${crore >= 1000 ? rupeesInWords(crore).replace(/ Rupees only$/, "") : upTo999(crore)} Crore`);
  const lakh = Math.floor(rupees / 1e5);
  rupees %= 1e5;
  if (lakh) parts.push(`${upTo999(lakh)} Lakh`);
  const thousand = Math.floor(rupees / 1000);
  rupees %= 1000;
  if (thousand) parts.push(`${upTo999(thousand)} Thousand`);
  if (rupees) parts.push(upTo999(rupees));
  const words = parts.length ? `${parts.join(" ")} Rupees` : "";
  return `${[words, paise ? `${upTo999(paise)} Paise` : ""].filter(Boolean).join(" and ")} only`;
}

/** Aadhaar shown as XXXX XXXX 4705 outside the invoice. */
export const maskAadhaar = (v: string) => (v ? `XXXX XXXX ${v.slice(-4)}` : "");
