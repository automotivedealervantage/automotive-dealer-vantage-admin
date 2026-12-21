"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { num, type FormValues } from "@/lib/forms";
import { otherClaimDepartmentFilter } from "@/lib/permissions";
import type { OtherClaim } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { deleteRecords, fail, getOwned, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { auditDocket, courierSpelling, deliveredPatch, docketErrors, docketValues, EMPTY_DOCKET, FIRST_DOCKET, firstDocket } from "./courierDockets";
import { otherClaimSections } from "./otherClaims";

function checks(v: FormValues): Record<string, string> {
  const e: Record<string, string> = {};
  if (v.claimSentDate && v.claimSentDate < v.claimDate) e.claimSentDate = "Sent date cannot be before the claim date.";
  if (v.creditDate && v.creditDate < v.claimDate) e.creditDate = "Credit date cannot be before the claim date.";
  if (num(v.creditValue) > 0 && !v.creditDate) e.creditDate = "Enter the credit date for the credit value.";
  if (v.creditDate && num(v.creditValue) <= 0) e.creditValue = "Enter the credit value for the credit date.";
  if ((num(v.creditValue) > 0 || num(v.rejectionValue) > 0) && v.claimSent !== "Yes") e.claimSent = "A claim must be sent before credit or rejection is recorded.";
  if (v.claimSent === "Yes") {
    if (v.lrDate && v.claimSentDate && v.lrDate < v.claimSentDate) e.lrDate = "LR date cannot be before the sent date.";
    if (v.deliveryDate && v.lrDate && v.deliveryDate < v.lrDate) e.deliveryDate = "Delivery date cannot be before the LR date.";
    if (v.deliveryDate && v.claimSentDate && v.deliveryDate < v.claimSentDate) e.deliveryDate = "Delivery date cannot be before the sent date.";
  }
  if (num(v.creditValue) + num(v.rejectionValue) > num(v.claimValue) + 0.005 && num(v.rejectionValue) > 0) {
    e.rejectionValue = "Credit + rejection cannot be more than the claim value.";
  }
  return e;
}

function data(v: FormValues) {
  return {
    claimDate: v.claimDate,
    documentsNo: v.documentsNo,
    claimType: v.claimType,
    claimDescription: v.claimDescription,
    claimDepartment: v.claimDepartment as OtherClaim["claimDepartment"],
    activityClaim: v.activityClaim as "Yes" | "No",
    claimSent: v.claimSent as "Yes" | "No",
    claimTypeOther: v.claimType === "Other" ? (v.claimTypeOther ?? "").trim() : "",
    claimSentDate: v.claimSent === "Yes" ? v.claimSentDate : "",
    ...(v.claimSent === "Yes" ? docketValues(v) : EMPTY_DOCKET),
    claimValue: num(v.claimValue),
    creditValue: num(v.creditValue),
    creditDate: v.creditDate,
    rejectionValue: num(v.rejectionValue),
    remarks: v.remarks,
  };
}

export async function createOtherClaimAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("otherClaims");
    const parsed = parseForm(otherClaimSections(user), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const forced = otherClaimDepartmentFilter(user);
    if (forced) v.claimDepartment = forced;
    const e = checks(v);
    if (Object.keys(e).length) return fail(e);
    const { dealer, branch } = await writeScope(user, formData);
    v.courierName = await courierSpelling(dealer.id, v.courierName);
    const next = data(v);
    const docket = docketValues(next);
    const missing = docketErrors(EMPTY_DOCKET, docket, [], "");
    if (Object.keys(missing).length) return fail(missing);
    await getStore().transaction(async (tx) => {
      const claim = await tx.create("otherClaims", { dealerId: dealer.id, branchId: branch.id, ...next, ...deliveredPatch(EMPTY_DOCKET, docket, user) });
      id = claim.id;
      await audit(user, "create", "other claim", claim.id, `${claim.claimType} (${claim.claimDepartment}) ${claim.documentsNo || ""} value ${claim.claimValue}`, { dealerId: dealer.id, branchId: branch.id }, tx);
      await auditDocket(user, claim, FIRST_DOCKET, EMPTY_DOCKET, docket, "", tx);
    });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/other-claims/${id}?saved=1`);
  return result;
}

export async function updateOtherClaimAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("otherClaims");
    const claim = await getOwned(user, "otherClaims", id);
    const before = firstDocket(claim);
    const forced = otherClaimDepartmentFilter(user);
    if (forced && claim.claimDepartment !== forced) throw new RuleError("Record not found, or you do not have access to it.");
    const parsed = parseForm(otherClaimSections(user, !!before.deliveryDate), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (forced) v.claimDepartment = forced;
    const e = checks(v);
    v.courierName = await courierSpelling(claim.dealerId, v.courierName);
    const next = data(v);
    const docket = docketValues(next);
    const extra = claim.extraDockets ?? [];
    if (v.claimSent !== "Yes" && extra.length) e.claimSent = "This claim has further courier dockets, so it stays sent.";
    Object.assign(e, docketErrors(before, docket, extra.map((d) => d.lrNo), v.deliveryReason ?? ""));
    if (Object.keys(e).length) return fail(e);
    await getStore().transaction(async (tx) => {
      await tx.update("otherClaims", id, { ...next, ...deliveredPatch(before, docket, user) });
      await audit(user, "update", "other claim", id, changedFields(claim, next), { dealerId: claim.dealerId, branchId: claim.branchId }, tx);
      await auditDocket(user, claim, FIRST_DOCKET, before, docket, v.deliveryReason ?? "", tx);
    });
    return { ok: true, message: "Other claim saved." };
  });
}

export async function deleteOtherClaimsAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("otherClaims", ids, "other claim", (c) => `${c.claimType} ${c.documentsNo} (${c.claimDate})`);
}
