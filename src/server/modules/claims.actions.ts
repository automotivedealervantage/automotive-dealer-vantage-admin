"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { num, type FormValues } from "@/lib/forms";
import { canEditClaimCore } from "@/lib/permissions";
import { nextClaimNumber, resolveDelivery, validateClaimStatus } from "@/lib/rules";
import type { Claim, ClaimStatus } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { deleteRecords, fail, getOwned, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { claimKind, claimSections } from "./claims";
import { auditDocket, courierSpelling, deliveredPatch, docketErrors, docketValues, EMPTY_DOCKET, FIRST_DOCKET, firstDocket } from "./courierDockets";

/** Blank = not entered (null, shown as Pending in the workshop report); otherwise the amount. */
function optionalMoney(value: string | undefined): number | null {
  return String(value ?? "").trim() === "" ? null : num(value);
}

/** Date order checks shared by create and update. */
function dateErrors(v: FormValues): Record<string, string> {
  const e: Record<string, string> = {};
  if (v.lrDate && v.invoiceDate && v.lrDate < v.invoiceDate) e.lrDate = "LR date cannot be before the invoice date.";
  if (v.deliveryDate && v.invoiceDate && v.deliveryDate < v.invoiceDate) e.deliveryDate = "Delivery date cannot be before the invoice date.";
  if (v.deliveryDate && v.lrDate && v.deliveryDate < v.lrDate) e.deliveryDate = "Delivery date cannot be before the LR date.";
  if (v.creditDate && v.invoiceDate && v.creditDate < v.invoiceDate) e.creditDate = "Credit date cannot be before the invoice date.";
  if (num(v.creditValue) > 0 && !v.creditDate) e.creditDate = "Enter the credit date for the credit value.";
  if (v.creditDate && num(v.creditValue) <= 0) e.creditValue = "Enter the credit value for the credit date.";
  return e;
}

export async function createClaimAction(slug: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const kind = claimKind(slug);
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule(kind.module);
    const parsed = parseForm(claimSections("create", true, kind.slug), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const errors = dateErrors(v);
    const delivery = resolveDelivery(v.deliveryStatus, v.deliveryDate);
    if (delivery.error) errors.deliveryDate = delivery.error;
    if (Object.keys(errors).length) return fail(errors);
    const { dealer, branch } = await writeScope(user, formData);
    v.courierName = await courierSpelling(dealer.id, v.courierName);
    const docket = docketValues(v);
    const missing = docketErrors(EMPTY_DOCKET, docket, [], "");
    if (Object.keys(missing).length) return fail(missing);

    await getStore().transaction(async (tx) => {
      // running number per dealer + branch + claim type, generated inside the transaction
      const existing = await tx.list("claims", { dealerId: dealer.id, branchId: branch.id, claimType: kind.type });
      const invoiceNo = nextClaimNumber(kind.type, existing.map((c) => c.invoiceNo));
      const claim = await tx.create("claims", {
        dealerId: dealer.id,
        branchId: branch.id,
        claimType: kind.type,
        invoiceNo,
        invoiceDate: v.invoiceDate,
        sapRsoNo: v.sapRsoNo,
        ...docket,
        ...deliveredPatch(EMPTY_DOCKET, docket, user),
        claimValue: num(v.claimValue),
        deliveryStatus: delivery.status,
        creditDate: "",
        creditValue: 0,
        rejectionValue: 0,
        status: "Pending",
        holdReason: "",
        remarks: v.remarks,
        ...(kind.type === "FSC" ? { partsAmount: optionalMoney(v.partsAmount), labourAmount: optionalMoney(v.labourAmount) } : {}),
      });
      id = claim.id;
      await audit(user, "create", `${kind.type} claim`, claim.id, `${invoiceNo} created, value ${claim.claimValue}`, { dealerId: dealer.id, branchId: branch.id }, tx);
      await auditDocket(user, claim, FIRST_DOCKET, EMPTY_DOCKET, docket, "", tx);
    });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/claims/${kind.slug}/${id}?saved=1`);
  return result;
}

export async function updateClaimAction(slug: string, id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const kind = claimKind(slug);
  return guarded(async () => {
    const user = await assertModule(kind.module);
    const claim = await getOwned(user, "claims", id);
    if (claim.claimType !== kind.type) throw new RuleError("Claim not found.");
    const canCore = canEditClaimCore(user);
    const parsed = parseForm(claimSections("edit", canCore, kind.slug, !!claim.deliveryDate), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (!canCore) {
      // locked fields always keep their stored values for non Super Admin users
      v.invoiceDate = claim.invoiceDate;
      v.sapRsoNo = claim.sapRsoNo;
      v.claimValue = String(claim.claimValue);
    }
    v.courierName = await courierSpelling(claim.dealerId, v.courierName);
    const docket = docketValues(v);
    const before = firstDocket(claim);
    const errors = { ...dateErrors(v), ...docketErrors(before, docket, (claim.extraDockets ?? []).map((d) => d.lrNo), v.deliveryReason ?? "") };
    const delivery = resolveDelivery(v.deliveryStatus, v.deliveryDate);
    if (delivery.error) errors.deliveryDate = delivery.error;
    const next: Partial<Claim> = {
      invoiceDate: v.invoiceDate,
      sapRsoNo: v.sapRsoNo,
      claimValue: num(v.claimValue),
      ...docket,
      ...deliveredPatch(before, docket, user),
      deliveryStatus: delivery.status,
      creditValue: num(v.creditValue),
      creditDate: v.creditDate,
      rejectionValue: num(v.rejectionValue),
      status: v.status as ClaimStatus,
      holdReason: v.status === "Hold" ? v.holdReason : "",
      remarks: v.remarks,
      ...(kind.type === "FSC" ? { partsAmount: optionalMoney(v.partsAmount), labourAmount: optionalMoney(v.labourAmount) } : {}),
    };
    const statusError = validateClaimStatus({
      status: next.status!,
      claimValue: next.claimValue!,
      creditValue: next.creditValue!,
      rejectionValue: next.rejectionValue!,
      holdReason: next.holdReason!,
    });
    if (statusError) errors[next.status === "Hold" ? "holdReason" : "status"] = statusError;
    if (next.status === "Rejected" && next.rejectionValue! <= 0) errors.rejectionValue = "Enter the rejection value for a rejected claim.";
    if ((next.status === "Credited" || next.status === "Partially Credited") && next.creditValue! <= 0) errors.creditValue = "Enter the credit value.";
    if ((next.status === "Credited" || next.status === "Partially Credited") && !next.creditDate) errors.creditDate = "Enter the credit date.";
    if (Object.keys(errors).length) return fail(errors);

    await getStore().transaction(async (tx) => {
      await tx.update("claims", id, next);
      await audit(user, "update", `${kind.type} claim`, id, `${claim.invoiceNo}: ${changedFields(claim, next)}`, { dealerId: claim.dealerId, branchId: claim.branchId }, tx);
      await auditDocket(user, claim, FIRST_DOCKET, before, docket, v.deliveryReason ?? "", tx);
    });
    return { ok: true, message: "Claim saved." };
  });
}

export async function deleteClaimsAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("claims", ids, "claim", (c) => `${c.claimType} ${c.invoiceNo}${c.lrNo ? ` with docket ${[c.lrNo, ...(c.extraDockets ?? []).map((d) => d.lrNo)].join(", ")}` : ""}`);
}
