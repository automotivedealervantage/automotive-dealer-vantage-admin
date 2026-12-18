"use server";

import { masterVehicleId } from "./vehicleChecks";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { num, type FormValues } from "@/lib/forms";
import { creditBillView, statusesFor } from "@/lib/rules";
import type { CreditPayment, ReplacementType } from "@/lib/types";
import { alertGate } from "@/server/alertGate";
import { assertModule, assertSuperAdmin } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { assertCustomerType, deleteRecords, fail, getOwned, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { creditBillSections, motorChassisSections, paymentSections } from "./finance";

// ---------------------------------------------------------------------------
// Credit bills
// ---------------------------------------------------------------------------

function billData(v: FormValues) {
  return { invoiceNo: v.invoiceNo, invoiceDate: v.invoiceDate, customerName: v.customerName, customerType: v.customerType, billType: v.billType, billAmount: num(v.billAmount), remarks: v.remarks };
}

async function invoiceTaken(branchId: string, invoiceNo: string, exceptId?: string) {
  const list = await getStore().list("creditBills", { branchId });
  return list.some((b) => b.id !== exceptId && b.invoiceNo.toUpperCase() === invoiceNo.toUpperCase());
}

/** A credit bill has no frame number: its vehicle is the one of the branch's job card with the same invoice number. */
async function billVehicles(branchId: string, ...invoiceNos: string[]) {
  const lists = await Promise.all([...new Set(invoiceNos.map((n) => n.trim()).filter(Boolean))].map((invoiceNo) => getStore().list("jobCards", { branchId, invoiceNo })));
  return lists.flat();
}

export async function createCreditBillAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("creditBills");
    const parsed = parseForm(creditBillSections, formData);
    if ("state" in parsed) return parsed.state;
    const d = billData(parsed.values);
    const { dealer, branch } = await writeScope(user, formData);
    await assertCustomerType(branch.id, d.customerType);
    if (await invoiceTaken(branch.id, d.invoiceNo)) return fail({ invoiceNo: "This invoice number already exists for the branch." });
    const gate = await alertGate(user, formData, { dealerId: dealer.id, refs: await billVehicles(branch.id, d.invoiceNo), module: "Credit Bill", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    const bill = await gate.commit(
      () => getStore().create("creditBills", { dealerId: dealer.id, branchId: branch.id, ...d, payments: [] }),
      (r) => ({ id: r.id, href: `/credit-bills/${r.id}` }),
    );
    id = bill.id;
    await audit(user, "create", "credit bill", bill.id, `${d.invoiceNo} ${d.customerName} ${d.billType} ${d.billAmount}`, { dealerId: dealer.id, branchId: branch.id });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/credit-bills/${id}?saved=1`);
  return result;
}

export async function updateCreditBillAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("creditBills");
    const bill = await getOwned(user, "creditBills", id);
    const parsed = parseForm(creditBillSections, formData);
    if ("state" in parsed) return parsed.state;
    const d = billData(parsed.values);
    if (d.customerType !== bill.customerType) await assertCustomerType(bill.branchId, d.customerType);
    if (await invoiceTaken(bill.branchId, d.invoiceNo, id)) return fail({ invoiceNo: "This invoice number already exists for the branch." });
    const received = creditBillView(bill).creditAmount;
    if (d.billAmount < received) return fail({ billAmount: `Bill amount cannot be less than the amount already received (${received.toFixed(2)}).` });
    const firstPayment = bill.payments.map((p) => p.date).sort()[0];
    if (firstPayment && d.invoiceDate > firstPayment) return fail({ invoiceDate: "Invoice date cannot be after the first payment date." });
    const gate = await alertGate(user, formData, { dealerId: bill.dealerId, refs: await billVehicles(bill.branchId, bill.invoiceNo, d.invoiceNo), module: "Credit Bill", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().update("creditBills", id, d), () => ({ id, href: `/credit-bills/${id}` }));
    await audit(user, "update", "credit bill", id, `${bill.invoiceNo}: ${changedFields(bill, d)}`, { dealerId: bill.dealerId, branchId: bill.branchId });
    return { ok: true, message: "Credit bill saved." };
  });
}

export async function addPaymentAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("creditBills");
    const parsed = parseForm(paymentSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    let message = "";
    const current = await getOwned(user, "creditBills", id);
    const gate = await alertGate(user, formData, { dealerId: current.dealerId, refs: await billVehicles(current.branchId, current.invoiceNo), module: "Credit Bill payment", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      const bill = await getOwned(user, "creditBills", id, tx);
      const view = creditBillView(bill);
      const amount = num(v.amount);
      if (v.date < bill.invoiceDate) throw new RuleError("Payment date cannot be before the invoice date.");
      if (view.dueAmount <= 0) throw new RuleError("This bill is already fully credited.");
      if (amount > view.dueAmount) throw new RuleError(`Amount is more than the due amount (${view.dueAmount.toFixed(2)}).`);
      const upi = v.mode === "UPI" ? { bankName: v.bankName, reference: v.reference.replace(/\s+/g, "") } : {};
      if (upi.reference && bill.payments.some((p) => p.reference === upi.reference)) throw new RuleError(`UTR / Reference no. ${upi.reference} is already recorded on this bill.`);
      const payment: CreditPayment = { id: randomUUID(), date: v.date, amount, mode: v.mode as CreditPayment["mode"], ...upi, recordedBy: user.username, recordedAt: new Date().toISOString() };
      const updated = await tx.update("creditBills", id, { payments: [...bill.payments, payment] });
      const after = creditBillView(updated);
      message = after.status === "Credited" ? "Payment recorded. The bill is fully credited." : `Payment recorded. Due now ${after.dueAmount.toFixed(2)}.`;
      await audit(user, "update", "credit payment", id, `${bill.invoiceNo}: ${payment.mode} ${amount} on ${payment.date}${payment.reference ? ` (${payment.bankName}, UTR ${payment.reference})` : ""}`, { dealerId: bill.dealerId, branchId: bill.branchId }, tx);
    }), () => ({ id, href: `/credit-bills/${id}` }));
    return { ok: true, message };
  });
}

/** Super Admin only: remove a wrongly entered payment. */
export async function removePaymentAction(id: string, paymentId: string): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const bill = await getOwned(user, "creditBills", id);
    const payment = bill.payments.find((p) => p.id === paymentId);
    if (!payment) throw new RuleError("Payment not found.");
    await getStore().update("creditBills", id, { payments: bill.payments.filter((p) => p.id !== paymentId) });
    await audit(user, "delete", "credit payment", id, `${bill.invoiceNo}: removed ${payment.mode} ${payment.amount} of ${payment.date}`, { dealerId: bill.dealerId, branchId: bill.branchId });
    return { ok: true, message: "Payment removed." };
  });
}

export async function deleteCreditBillsAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("creditBills", ids, "credit bill", (b) => `${b.invoiceNo} (${b.customerName})`);
}

// ---------------------------------------------------------------------------
// Motor & chassis
// ---------------------------------------------------------------------------

function caseData(v: FormValues, type: ReplacementType) {
  const temp = type === "Motor" && v.temporaryMotor === "Yes";
  return {
    replacementType: type,
    customerName: v.customerName,
    mobileNumber: v.mobileNumber,
    customerType: v.customerType,
    vehicleRegistrationNo: v.vehicleRegistrationNo,
    frameNo: v.frameNo,
    motorNo: v.motorNo,
    chassisNo: v.chassisNo,
    complaintDate: v.complaintDate,
    complaintReason: v.complaintReason,
    companyMailDate: v.companyMailDate,
    companyMailReference: v.companyMailReference,
    status: v.status,
    temporaryMotor: (temp ? "Yes" : "No") as "Yes" | "No",
    temporaryMotorNo: temp ? v.temporaryMotorNo : "",
    temporaryMotorSourceVehicleFrame: temp ? v.temporaryMotorSourceVehicleFrame : "",
    temporaryMotorFittedDate: temp ? v.temporaryMotorFittedDate : "",
    partReceivedDate: v.partReceivedDate,
    replacementCompletedDate: v.replacementCompletedDate,
    vehicleDeliveryDate: v.vehicleDeliveryDate,
    remarks: v.remarks,
  };
}

function caseChecks(d: ReturnType<typeof caseData>): Record<string, string> {
  const e: Record<string, string> = {};
  if (!statusesFor(d.replacementType).includes(d.status)) e.status = `Select a ${d.replacementType.toLowerCase()} status.`;
  for (const [k, label] of [
    ["companyMailDate", "Company mail date"],
    ["temporaryMotorFittedDate", "Temporary motor date"],
    ["partReceivedDate", "Part received date"],
    ["replacementCompletedDate", "Replacement date"],
    ["vehicleDeliveryDate", "Delivery date"],
  ] as const) {
    if (d[k] && d[k] < d.complaintDate) e[k] = `${label} cannot be before the complaint date.`;
  }
  if (d.vehicleDeliveryDate && d.replacementCompletedDate && d.vehicleDeliveryDate < d.replacementCompletedDate) e.vehicleDeliveryDate = "Delivery cannot be before the replacement date.";
  if (d.replacementCompletedDate && d.partReceivedDate && d.replacementCompletedDate < d.partReceivedDate) e.replacementCompletedDate = "Replacement cannot be before the part was received.";
  if (d.replacementType === "Motor" && d.status === "Float Motor Fitted" && d.temporaryMotor !== "Yes") e.temporaryMotor = "Select Yes and enter the float motor details.";
  return e;
}

export async function createMotorChassisAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("motorChassis");
    const parsed = parseForm(motorChassisSections(""), formData);
    if ("state" in parsed) return parsed.state;
    const d = caseData(parsed.values, parsed.values.replacementType as ReplacementType);
    const e = caseChecks(d);
    if (Object.keys(e).length) return fail(e);
    const { dealer, branch } = await writeScope(user, formData);
    await assertCustomerType(branch.id, d.customerType);
    const vehicleLink = await masterVehicleId(d.frameNo, dealer.id, branch.id);
    const gate = await alertGate(user, formData, { dealerId: dealer.id, refs: [{ frameNo: d.frameNo, registrationNo: d.vehicleRegistrationNo }], module: "Motor & Chassis", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    const c = await gate.commit(
      () => getStore().create("motorChassis", { dealerId: dealer.id, branchId: branch.id, ...d, masterVehicleId: vehicleLink }),
      (r) => ({ id: r.id, href: `/motor-chassis/${r.id}` }),
    );
    id = c.id;
    await audit(user, "create", "motor/chassis case", c.id, `${d.replacementType} case ${d.frameNo}: ${d.complaintReason}`, { dealerId: dealer.id, branchId: branch.id });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/motor-chassis/${id}?saved=1`);
  return result;
}

export async function updateMotorChassisAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("motorChassis");
    const c = await getOwned(user, "motorChassis", id);
    const parsed = parseForm(motorChassisSections(c.replacementType), formData);
    if ("state" in parsed) return parsed.state;
    const d = caseData(parsed.values, c.replacementType);
    const e = caseChecks(d);
    if (Object.keys(e).length) return fail(e);
    if (d.customerType !== c.customerType) await assertCustomerType(c.branchId, d.customerType);
    const relink = d.frameNo !== c.frameNo || !c.masterVehicleId ? { masterVehicleId: await masterVehicleId(d.frameNo, c.dealerId, c.branchId) } : {};
    const gate = await alertGate(user, formData, { dealerId: c.dealerId, refs: [{ frameNo: c.frameNo }, { frameNo: d.frameNo }], module: "Motor & Chassis", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().update("motorChassis", id, { ...d, ...relink }), () => ({ id, href: `/motor-chassis/${id}` }));
    await audit(user, d.status !== c.status ? "status" : "update", "motor/chassis case", id, `${c.frameNo}: ${changedFields(c, d)}`, { dealerId: c.dealerId, branchId: c.branchId });
    return { ok: true, message: "Case saved." };
  });
}

export async function deleteMotorChassisAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("motorChassis", ids, "motor/chassis case", (c) => `${c.replacementType} ${c.frameNo}`);
}
