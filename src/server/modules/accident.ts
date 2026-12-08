import "server-only";
import { todayIST } from "@/lib/dates";
import { moneyShort } from "@/lib/format";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { ACCIDENT_STATUSES, accidentAmounts, accidentDueDays } from "@/lib/rules";
import { plainFields, type Column, type Row, type Stat } from "@/lib/table";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

/** Statuses from which the final bill must be known. */
export const FINAL_BILL_STATUSES: string[] = ["Final Bill", "Insurance Payment Pending", "Payment Received", "Vehicle Ready", "Delivered", "Claim Closed"];
export const DELIVERED_STATUSES: string[] = ["Delivered", "Claim Closed"];

export function accidentSections(mode: "create" | "edit"): FormSection[] {
  return [
    {
      title: "Vehicle & customer",
      fields: [
        ...(mode === "edit" ? [{ name: "claimNo", label: "Accident claim no.", readOnly: true }] : []),
        { name: "frameNo", label: "Frame / chassis no.", uppercase: true, maxLength: 30, hint: "Type the frame number: customer, vehicle and policy details fill in from Vehicle Master." },
        { name: "registrationNo", label: "Registration no.", required: true, uppercase: true, maxLength: 20 },
        { name: "jobCardNo", label: "Job card no.", uppercase: true, maxLength: 30 },
        { name: "vehicleInDate", label: "Vehicle in date", type: "date", required: true, notFuture: true },
        { name: "customerName", label: "Customer name", required: true, maxLength: 120 },
        { name: "customerMobile", label: "Customer mobile", type: "mobile", required: true },
        { name: "customerType", label: "Customer type", type: "select", dynamic: true, dependsOn: "branchId", required: true },
      ],
    },
    {
      title: "Insurance & survey",
      fields: [
        { name: "insuranceCompany", label: "Insurance company", required: true, maxLength: 120 },
        { name: "policyNo", label: "Policy no.", maxLength: 60 },
        { name: "insuranceClaimNo", label: "Insurance claim no.", maxLength: 60 },
        { name: "intimationDate", label: "Intimation date", type: "date", notFuture: true },
        { name: "surveyorName", label: "Surveyor name", maxLength: 120 },
        { name: "surveyorMobile", label: "Surveyor mobile", type: "mobile" },
        { name: "surveyDate", label: "Survey date", type: "date", notFuture: true },
        { name: "status", label: "Claim status", type: "select", options: ACCIDENT_STATUSES, required: true },
      ],
    },
    {
      title: "Estimate & final bill",
      fields: [
        { name: "estimateAmount", label: "Estimate amount (₹)", type: "money" },
        { name: "finalBillNo", label: "Final bill no.", uppercase: true, maxLength: 40, requiredIf: { field: "status", in: FINAL_BILL_STATUSES } },
        { name: "finalBillDate", label: "Final bill date", type: "date", notFuture: true, requiredIf: { field: "status", in: FINAL_BILL_STATUSES } },
        { name: "finalBillAmount", label: "Final bill amount (₹)", type: "money", requiredIf: { field: "status", in: FINAL_BILL_STATUSES } },
        { name: "gstAmount", label: "GST amount (₹)", type: "money" },
      ],
    },
    {
      title: "Shares & payments",
      fields: [
        { name: "insuranceShareAmount", label: "Insurance share (₹)", type: "money" },
        { name: "customerShareAmount", label: "Customer share (₹)", type: "money", hint: "Insurance share + customer share must equal the final bill." },
        { name: "insurancePayAmount", label: "Received from insurance (₹)", type: "money" },
        { name: "customerPayAmount", label: "Received from customer (₹)", type: "money" },
        { name: "deliveryDate", label: "Vehicle delivery date", type: "date", notFuture: true, requiredIf: { field: "status", in: DELIVERED_STATUSES } },
        { name: "remarks", label: "Remarks", type: "textarea", maxLength: 1000 },
      ],
    },
  ];
}

/** Frame number lookup -> accident claim fields. */
export const ACCIDENT_AUTOFILL = {
  field: "frameNo",
  map: { registrationNo: "registrationNo", customerName: "customerName", mobile: "customerMobile", customerType: "customerType", insuranceCompany: "insuranceCompany", policyNo: "policyNo" },
};

export const accidentColumns: Column[] = [
  { key: "claimNo", label: "Claim no.", type: "mono", link: true },
  { key: "vehicleInDate", label: "Vehicle in", type: "date" },
  { key: "registrationNo", label: "Reg. no." },
  { key: "customerName", label: "Customer" },
  { key: "insuranceCompany", label: "Insurance" },
  { key: "status", label: "Status", type: "badge" },
  { key: "finalBillAmount", label: "Final bill", type: "money", total: true },
  { key: "insurancePending", label: "Ins. pending", type: "money", total: true },
  { key: "customerPending", label: "Cust. pending", type: "money", total: true },
  { key: "dueDays", label: "Days", type: "days" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "frameNo", label: "Frame no.", exportOnly: true },
  { key: "jobCardNo", label: "Job card", exportOnly: true },
  { key: "customerMobile", label: "Mobile", exportOnly: true },
  { key: "customerType", label: "Customer type", exportOnly: true },
  { key: "policyNo", label: "Policy no.", exportOnly: true },
  { key: "insuranceClaimNo", label: "Insurance claim no.", exportOnly: true },
  { key: "intimationDate", label: "Intimation date", type: "date", exportOnly: true },
  { key: "surveyorName", label: "Surveyor", exportOnly: true },
  { key: "surveyDate", label: "Survey date", type: "date", exportOnly: true },
  { key: "estimateAmount", label: "Estimate", type: "money", exportOnly: true },
  { key: "finalBillNo", label: "Final bill no.", exportOnly: true },
  { key: "finalBillDate", label: "Final bill date", type: "date", exportOnly: true },
  { key: "gstAmount", label: "GST", type: "money", exportOnly: true },
  { key: "insuranceShareAmount", label: "Insurance share", type: "money", exportOnly: true },
  { key: "customerShareAmount", label: "Customer share", type: "money", exportOnly: true },
  { key: "insurancePayAmount", label: "Insurance received", type: "money", exportOnly: true },
  { key: "customerPayAmount", label: "Customer received", type: "money", exportOnly: true },
  { key: "insuranceExtra", label: "Insurance extra", type: "money", exportOnly: true },
  { key: "customerExtra", label: "Customer extra", type: "money", exportOnly: true },
  { key: "deliveryDate", label: "Delivery date", type: "date", exportOnly: true },
  { key: "remarks", label: "Remarks", exportOnly: true },
];

export async function listAccidents(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "accidentClaims", sp), nameMaps()]);
  const today = todayIST();
  const list = all
    .filter((a) => !sp.status || a.status === sp.status)
    .filter((a) => dateFilter(sp, a.vehicleInDate))
    .filter((a) => matches(sp.q, a.claimNo, a.registrationNo, a.frameNo, a.jobCardNo, a.customerName, a.customerMobile, a.insuranceCompany, a.insuranceClaimNo, a.policyNo))
    .sort((a, b) => b.vehicleInDate.localeCompare(a.vehicleInDate) || b.claimNo.localeCompare(a.claimNo, "en", { numeric: true }));
  const rows: Row[] = list.map((a) => {
    const amt = accidentAmounts(a);
    return {
      ...plainFields(a),
      id: a.id,
      href: `/accident-claims/${a.id}`,
      ...amt,
      dueDays: accidentDueDays(a, today),
      branch: names.branch.get(a.branchId) ?? "—",
      dealer: names.dealer.get(a.dealerId) ?? "—",
    };
  });
  const open = list.filter((a) => a.status !== "Claim Closed");
  const sumAmt = (k: "insurancePending" | "customerPending") => list.reduce((s, a) => s + accidentAmounts(a)[k], 0);
  const stats: Stat[] = [
    { label: "Accident claims", value: String(list.length), tone: "blue", sub: `${open.length} open` },
    { label: "Final bill value", value: moneyShort(list.reduce((s, a) => s + a.finalBillAmount, 0)), tone: "purple" },
    { label: "Insurance pending", value: moneyShort(sumAmt("insurancePending")), tone: "orange", href: "/accident-claims?status=Insurance+Payment+Pending" },
    { label: "Customer pending", value: moneyShort(sumAmt("customerPending")), tone: "red" },
    { label: "Survey pending", value: String(list.filter((a) => a.status === "Survey Pending" || a.status === "Claim Intimated").length), tone: "teal", href: "/accident-claims?status=Survey+Pending" },
  ];
  return { rows, stats };
}
