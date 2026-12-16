"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { num, type FormValues } from "@/lib/forms";
import { accidentAmounts, nextAccidentNumber, validateAccidentShares } from "@/lib/rules";
import { masterVehicleId } from "./vehicleChecks";
import { alertGate } from "@/server/alertGate";
import { assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { assertCustomerType, deleteRecords, fail, getOwned, guarded, parseForm, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { accidentSections } from "./accident";

function data(v: FormValues) {
  return {
    registrationNo: v.registrationNo,
    frameNo: v.frameNo,
    jobCardNo: v.jobCardNo,
    customerName: v.customerName,
    customerMobile: v.customerMobile,
    customerType: v.customerType,
    vehicleInDate: v.vehicleInDate,
    insuranceCompany: v.insuranceCompany,
    policyNo: v.policyNo,
    insuranceClaimNo: v.insuranceClaimNo,
    intimationDate: v.intimationDate,
    surveyorName: v.surveyorName,
    surveyorMobile: v.surveyorMobile,
    surveyDate: v.surveyDate,
    status: v.status,
    estimateAmount: num(v.estimateAmount),
    finalBillNo: v.finalBillNo,
    finalBillDate: v.finalBillDate,
    finalBillAmount: num(v.finalBillAmount),
    gstAmount: num(v.gstAmount),
    insuranceShareAmount: num(v.insuranceShareAmount),
    customerShareAmount: num(v.customerShareAmount),
    insurancePayAmount: num(v.insurancePayAmount),
    customerPayAmount: num(v.customerPayAmount),
    deliveryDate: v.deliveryDate,
    remarks: v.remarks,
  };
}

function checks(d: ReturnType<typeof data>): Record<string, string> {
  const e: Record<string, string> = {};
  const after = (field: keyof typeof d, value: string, base: string, label: string) => {
    if (value && base && value < base) e[field] = `${label} cannot be before the vehicle in date.`;
  };
  after("intimationDate", d.intimationDate, d.vehicleInDate, "Intimation date");
  after("surveyDate", d.surveyDate, d.vehicleInDate, "Survey date");
  after("finalBillDate", d.finalBillDate, d.vehicleInDate, "Final bill date");
  after("deliveryDate", d.deliveryDate, d.vehicleInDate, "Delivery date");
  if (d.surveyDate && d.intimationDate && d.surveyDate < d.intimationDate) e.surveyDate = "Survey date cannot be before the intimation date.";
  const shares = validateAccidentShares(d);
  if (shares) e.customerShareAmount = shares;
  if (d.gstAmount > d.finalBillAmount && d.finalBillAmount > 0) e.gstAmount = "GST cannot be more than the final bill amount.";
  if (d.status === "Claim Closed") {
    const a = accidentAmounts(d);
    if (a.insurancePending > 0 || a.customerPending > 0) e.status = "Claim cannot be closed while insurance or customer amounts are pending.";
  }
  return e;
}

export async function createAccidentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("accident");
    const parsed = parseForm(accidentSections("create"), formData);
    if ("state" in parsed) return parsed.state;
    const d = data(parsed.values);
    const e = checks(d);
    if (Object.keys(e).length) return fail(e);
    const { dealer, branch } = await writeScope(user, formData);
    await assertCustomerType(branch.id, d.customerType);
    const vehicleLink = await masterVehicleId(d.frameNo, dealer.id, branch.id);
    const gate = await alertGate(user, formData, { dealerId: dealer.id, refs: [d], module: "Accident Claim", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      const existing = await tx.list("accidentClaims", { dealerId: dealer.id, branchId: branch.id });
      const claimNo = nextAccidentNumber(existing.map((a) => a.claimNo));
      const claim = await tx.create("accidentClaims", { dealerId: dealer.id, branchId: branch.id, claimNo, ...d, masterVehicleId: vehicleLink });
      id = claim.id;
      await audit(user, "create", "accident claim", claim.id, `${claimNo} for ${d.registrationNo} (${d.customerName})`, { dealerId: dealer.id, branchId: branch.id }, tx);
    }), () => ({ id, href: `/accident-claims/${id}` }));
    return { ok: true };
  });
  if (result.ok && id) redirect(`/accident-claims/${id}?saved=1`);
  return result;
}

export async function updateAccidentAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("accident");
    const claim = await getOwned(user, "accidentClaims", id);
    const parsed = parseForm(accidentSections("edit"), formData);
    if ("state" in parsed) return parsed.state;
    const d = data(parsed.values);
    const e = checks(d);
    if (Object.keys(e).length) return fail(e);
    if (d.customerType !== claim.customerType) await assertCustomerType(claim.branchId, d.customerType);
    const relink = d.frameNo !== claim.frameNo || !claim.masterVehicleId ? { masterVehicleId: await masterVehicleId(d.frameNo, claim.dealerId, claim.branchId) } : {};
    const gate = await alertGate(user, formData, { dealerId: claim.dealerId, refs: [claim, d], module: "Accident Claim", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().update("accidentClaims", id, { ...d, ...relink }), () => ({ id, href: `/accident-claims/${id}` }));
    await audit(user, "update", "accident claim", id, `${claim.claimNo}: ${changedFields(claim, d)}`, { dealerId: claim.dealerId, branchId: claim.branchId });
    return { ok: true, message: "Accident claim saved." };
  });
}

export async function deleteAccidentsAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("accidentClaims", ids, "accident claim", (a) => `${a.claimNo} (${a.registrationNo})`);
}
