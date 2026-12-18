import "server-only";
import { todayIST } from "@/lib/dates";
import { moneyShort } from "@/lib/format";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { BILL_TYPES, CHASSIS_STATUSES, creditBillView, MOTOR_STATUSES, motorChassisPendingDays, PAYMENT_MODES, REPLACEMENT_DONE_STATUSES } from "@/lib/rules";
import { plainFields, type Column, type Row, type Stat } from "@/lib/table";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

// ---------------------------------------------------------------------------
// Credit bills
// ---------------------------------------------------------------------------

export const creditBillSections: FormSection[] = [
  {
    title: "Credit bill",
    fields: [
      { name: "invoiceNo", label: "Invoice no.", required: true, uppercase: true, maxLength: 40 },
      { name: "invoiceDate", label: "Invoice date", type: "date", required: true, notFuture: true },
      { name: "customerName", label: "Customer name", required: true, maxLength: 120 },
      { name: "customerType", label: "Customer type", type: "select", dynamic: true, dependsOn: "branchId", required: true },
      { name: "billType", label: "Bill type", type: "select", options: BILL_TYPES, required: true },
      { name: "billAmount", label: "Bill amount (₹)", type: "money", required: true, min: 0.01 },
      { name: "remarks", label: "Remarks", type: "textarea", maxLength: 1000 },
    ],
  },
];

export const paymentSections: FormSection[] = [
  {
    title: "Record payment",
    fields: [
      { name: "date", label: "Payment date", type: "date", required: true, notFuture: true },
      { name: "amount", label: "Amount (₹)", type: "money", required: true, min: 0.01 },
      { name: "mode", label: "Payment mode", type: "select", options: PAYMENT_MODES, required: true },
      { name: "bankName", label: "Bank name", maxLength: 80, showIf: { field: "mode", in: ["UPI"] }, requiredIf: { field: "mode", in: ["UPI"] }, hint: "Bank the money came into." },
      { name: "reference", label: "UTR / Reference no.", maxLength: 40, uppercase: true, showIf: { field: "mode", in: ["UPI"] }, requiredIf: { field: "mode", in: ["UPI"] }, hint: "From the UPI app or bank statement." },
    ],
  },
];

export const CREDIT_STATUSES = ["Pending", "Partially Credited", "Credited"] as const;

export const creditBillColumns: Column[] = [
  { key: "invoiceNo", label: "Invoice no.", type: "mono", link: true },
  { key: "invoiceDate", label: "Invoice date", type: "date" },
  { key: "customerName", label: "Customer" },
  { key: "customerType", label: "Customer type" },
  { key: "billType", label: "Bill type" },
  { key: "billAmount", label: "Bill", type: "money", total: true },
  { key: "creditAmount", label: "Received", type: "money", total: true },
  { key: "dueAmount", label: "Due", type: "money", total: true },
  { key: "status", label: "Status", type: "badge" },
  { key: "totalDays", label: "Days", type: "days" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "cashAmount", label: "Cash", type: "money", exportOnly: true },
  { key: "upiAmount", label: "UPI", type: "money", exportOnly: true },
  { key: "lastPaymentDate", label: "Last payment", type: "date", exportOnly: true },
  { key: "lastMode", label: "Last mode", exportOnly: true },
  { key: "remarks", label: "Remarks", exportOnly: true },
];

export async function listCreditBills(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "creditBills", sp), nameMaps()]);
  const today = todayIST();
  const viewed = all.map((b) => ({ b, v: creditBillView(b, today) }));
  const list = viewed
    .filter(({ v }) => !sp.status || v.status === sp.status)
    .filter(({ b }) => !sp.billType || b.billType === sp.billType)
    .filter(({ b }) => dateFilter(sp, b.invoiceDate))
    .filter(({ b }) => matches(sp.q, b.invoiceNo, b.customerName, b.remarks))
    .sort((a, b) => b.b.invoiceDate.localeCompare(a.b.invoiceDate));
  const rows: Row[] = list.map(({ b, v }) => ({
    id: b.id,
    href: `/credit-bills/${b.id}`,
    invoiceNo: b.invoiceNo,
    invoiceDate: b.invoiceDate,
    customerName: b.customerName,
    customerType: b.customerType,
    billType: b.billType,
    billAmount: b.billAmount,
    remarks: b.remarks,
    ...v,
    branch: names.branch.get(b.branchId) ?? "—",
    dealer: names.dealer.get(b.dealerId) ?? "—",
  }));
  const sum = (f: (x: (typeof list)[number]) => number) => list.reduce((s, x) => s + f(x), 0);
  const overdue = list.filter((x) => x.v.status !== "Credited" && x.v.totalDays > 15);
  const stats: Stat[] = [
    { label: "Credit bills", value: String(list.length), tone: "blue", sub: `Billed ${moneyShort(sum((x) => x.b.billAmount))}` },
    { label: "Received", value: moneyShort(sum((x) => x.v.creditAmount)), tone: "green", sub: `Cash ${moneyShort(sum((x) => x.v.cashAmount))} · UPI ${moneyShort(sum((x) => x.v.upiAmount))}` },
    { label: "Due", value: moneyShort(sum((x) => x.v.dueAmount)), tone: "orange", href: "/credit-bills?status=Pending" },
    { label: "Overdue (15+ days)", value: String(overdue.length), tone: "red", sub: moneyShort(overdue.reduce((s, x) => s + x.v.dueAmount, 0)) },
  ];
  return { rows, stats };
}

// ---------------------------------------------------------------------------
// Motor & chassis replacement
// ---------------------------------------------------------------------------

export const ALL_REPLACEMENT_STATUSES = Array.from(new Set<string>([...MOTOR_STATUSES, ...CHASSIS_STATUSES]));

export function motorChassisSections(type: "Motor" | "Chassis" | ""): FormSection[] {
  // new case: status list follows the chosen replacement type
  const statusField =
    type === ""
      ? {
          options: [...MOTOR_STATUSES.map((s) => ({ value: s, label: s, group: "Motor" })), ...CHASSIS_STATUSES.map((s) => ({ value: s, label: s, group: "Chassis" }))],
          dependsOn: "replacementType",
        }
      : { options: type === "Chassis" ? CHASSIS_STATUSES : MOTOR_STATUSES };
  return [
    {
      title: "Case",
      fields: [
        { name: "replacementType", label: "Replacement type", type: "select", options: ["Motor", "Chassis"], required: true, readOnly: type !== "" },
        { name: "complaintDate", label: "Complaint date", type: "date", required: true, notFuture: true },
        { name: "complaintReason", label: "Complaint reason", required: true, maxLength: 300 },
        { name: "status", label: "Status", type: "select", required: true, ...statusField },
      ],
    },
    {
      title: "Vehicle & customer",
      fields: [
        { name: "frameNo", label: "Frame no.", required: true, uppercase: true, maxLength: 30, hint: "Type the frame number: customer and vehicle details fill in from Vehicle Master." },
        { name: "vehicleRegistrationNo", label: "Registration no.", uppercase: true, maxLength: 20 },
        { name: "motorNo", label: "Motor no.", uppercase: true, maxLength: 30 },
        { name: "chassisNo", label: "Chassis no.", uppercase: true, maxLength: 30 },
        { name: "customerName", label: "Customer name", required: true, maxLength: 120 },
        { name: "mobileNumber", label: "Customer mobile", type: "mobile", required: true },
        { name: "customerType", label: "Customer type", type: "select", dynamic: true, dependsOn: "branchId", required: true },
      ],
    },
    {
      title: "Company & replacement",
      fields: [
        { name: "companyMailDate", label: "Company mail date", type: "date", notFuture: true },
        { name: "companyMailReference", label: "Company mail reference", maxLength: 120 },
        { name: "temporaryMotor", label: "Temporary (float) motor fitted", type: "select", options: ["No", "Yes"], required: true, showIf: { field: "replacementType", in: ["Motor"] } },
        { name: "temporaryMotorNo", label: "Temporary motor no.", uppercase: true, maxLength: 30, showIf: { field: "temporaryMotor", in: ["Yes"] }, requiredIf: { field: "temporaryMotor", in: ["Yes"] } },
        { name: "temporaryMotorSourceVehicleFrame", label: "Taken from vehicle (frame)", uppercase: true, maxLength: 30, showIf: { field: "temporaryMotor", in: ["Yes"] } },
        { name: "temporaryMotorFittedDate", label: "Temporary motor fitted on", type: "date", notFuture: true, showIf: { field: "temporaryMotor", in: ["Yes"] }, requiredIf: { field: "temporaryMotor", in: ["Yes"] } },
        { name: "partReceivedDate", label: "Part received date", type: "date", notFuture: true },
        { name: "replacementCompletedDate", label: "Replacement completed date", type: "date", notFuture: true, requiredIf: { field: "status", in: REPLACEMENT_DONE_STATUSES } },
        { name: "vehicleDeliveryDate", label: "Vehicle delivery date", type: "date", notFuture: true, requiredIf: { field: "status", in: ["Vehicle Delivered", "Closed"] } },
        { name: "remarks", label: "Remarks", type: "textarea", maxLength: 1000 },
      ],
    },
  ];
}

/** Frame number lookup -> motor & chassis case fields. */
export const MOTOR_CHASSIS_AUTOFILL = {
  field: "frameNo",
  map: { registrationNo: "vehicleRegistrationNo", customerName: "customerName", mobile: "mobileNumber", customerType: "customerType", engineNo: "motorNo", chassisNo: "chassisNo" },
};

export const motorChassisColumns: Column[] = [
  { key: "frameNo", label: "Frame no.", type: "mono", link: true },
  { key: "replacementType", label: "Type" },
  { key: "customerName", label: "Customer" },
  { key: "complaintDate", label: "Complaint", type: "date" },
  { key: "complaintReason", label: "Reason" },
  { key: "status", label: "Status", type: "badge" },
  { key: "temporaryMotor", label: "Float motor" },
  { key: "pendingDays", label: "Days", type: "days" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "vehicleRegistrationNo", label: "Reg. no.", exportOnly: true },
  { key: "mobileNumber", label: "Mobile", exportOnly: true },
  { key: "motorNo", label: "Motor no.", exportOnly: true },
  { key: "chassisNo", label: "Chassis no.", exportOnly: true },
  { key: "companyMailDate", label: "Company mail date", type: "date", exportOnly: true },
  { key: "companyMailReference", label: "Mail reference", exportOnly: true },
  { key: "temporaryMotorNo", label: "Float motor no.", exportOnly: true },
  { key: "partReceivedDate", label: "Part received", type: "date", exportOnly: true },
  { key: "replacementCompletedDate", label: "Replaced on", type: "date", exportOnly: true },
  { key: "vehicleDeliveryDate", label: "Delivered on", type: "date", exportOnly: true },
  { key: "remarks", label: "Remarks", exportOnly: true },
];

export async function listMotorChassis(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "motorChassis", sp), nameMaps()]);
  const today = todayIST();
  const list = all
    .filter((c) => !sp.type || c.replacementType === sp.type)
    .filter((c) => !sp.status || c.status === sp.status)
    .filter((c) => dateFilter(sp, c.complaintDate))
    .filter((c) => matches(sp.q, c.frameNo, c.vehicleRegistrationNo, c.motorNo, c.chassisNo, c.customerName, c.mobileNumber, c.complaintReason))
    .sort((a, b) => b.complaintDate.localeCompare(a.complaintDate));
  const rows: Row[] = list.map((c) => {
    return {
      ...plainFields(c),
      id: c.id,
      href: `/motor-chassis/${c.id}`,
      temporaryMotor: c.replacementType === "Motor" ? c.temporaryMotor : "",
      pendingDays: motorChassisPendingDays(c, today),
      branch: names.branch.get(c.branchId) ?? "—",
      dealer: names.dealer.get(c.dealerId) ?? "—",
    };
  });
  const open = list.filter((c) => !REPLACEMENT_DONE_STATUSES.includes(c.status));
  const stats: Stat[] = [
    { label: "Cases", value: String(list.length), tone: "blue" },
    { label: "Open motor cases", value: String(open.filter((c) => c.replacementType === "Motor").length), tone: "orange", href: "/motor-chassis?type=Motor" },
    { label: "Open chassis cases", value: String(open.filter((c) => c.replacementType === "Chassis").length), tone: "purple", href: "/motor-chassis?type=Chassis" },
    { label: "Float motors fitted", value: String(open.filter((c) => c.temporaryMotor === "Yes").length), tone: "teal" },
    { label: "Open 15+ days", value: String(open.filter((c) => motorChassisPendingDays(c, today) > 15).length), tone: "red" },
  ];
  return { rows, stats };
}
