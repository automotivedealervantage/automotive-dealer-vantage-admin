"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import type { DocketFields } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { fail, guarded, parseForm, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import type { DataStore } from "@/server/store/types";
import {
  auditDocket,
  confirmDeliverySections,
  couriers,
  courierSections,
  courierSpelling,
  deliveredPatch,
  docketClaim,
  docketErrors,
  docketId,
  docketSections,
  docketsOf,
  docketValues,
  EMPTY_DOCKET,
  findDocket,
  FIRST_DOCKET,
  firstDocket,
  isOtherClaim,
  newDocketKey,
  plainCourier,
  type ClaimRecord,
} from "./courierDockets";
import { letterDealerId } from "./warrantyLetters";

/** The docket cannot leave before the claim itself (checked when the dispatch date is entered or changed). */
function beforeClaim(claim: ClaimRecord, prev: DocketFields, next: DocketFields): Record<string, string> {
  const from = isOtherClaim(claim) ? claim.claimSentDate : claim.invoiceDate;
  return from && next.lrDate !== prev.lrDate && next.lrDate < from ? { lrDate: `Dispatch date cannot be before the ${isOtherClaim(claim) ? "sent" : "invoice"} date of the claim.` } : {};
}

/** Writes one dispatch into its claim: the claim's own courier fields, or its further dispatches. */
async function writeDocket(tx: DataStore, claim: ClaimRecord, key: string, next: DocketFields, delivered: { deliveredBy?: string; deliveredAt?: string }) {
  const extra = claim.extraDockets ?? [];
  const current = extra.find((d) => d.key === key) ?? { key, deliveredBy: "", deliveredAt: "" };
  const saved = { ...current, ...next, ...delivered };
  const patch = key === FIRST_DOCKET ? { ...next, ...delivered } : { extraDockets: extra.some((d) => d.key === key) ? extra.map((d) => (d.key === key ? saved : d)) : [...extra, saved] };
  if (isOtherClaim(claim)) await tx.update("otherClaims", claim.id, patch);
  else await tx.update("claims", claim.id, key === FIRST_DOCKET ? { ...patch, deliveryStatus: next.deliveryDate ? "Delivered" : "On The Way" } : patch);
}

/** Edits a docket from the central screen (`confirmOnly`: just the delivery date). */
export async function saveDocketAction(id: string, confirmOnly: boolean, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("courierDockets");
    const before = await findDocket(user, id);
    if (!before) throw new RuleError("Docket not found.");
    const parsed = parseForm(confirmOnly ? confirmDeliverySections : docketSections(before.docket.status === "Delivered"), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const courierName = confirmOnly ? "" : await courierSpelling(before.docket.dealerId, v.courierName);
    return getStore().transaction(async (tx): Promise<ActionState> => {
      const found = await docketClaim(user, id, tx);
      const docket = found && docketsOf(found.claim).find((d) => d.key === found.key);
      if (!docket) throw new RuleError("This docket was changed meanwhile; open it again.");
      const prev = docketValues(docket);
      const next = confirmOnly ? { ...prev, deliveryDate: v.deliveryDate } : { ...docketValues(v), courierName };
      const others = docketsOf(found.claim).filter((d) => d.key !== docket.key).map((d) => d.lrNo);
      const errors = { ...beforeClaim(found.claim, prev, next), ...docketErrors(prev, next, others, v.deliveryReason ?? "") };
      if (Object.keys(errors).length) {
        // the confirm form shows only the delivery date: say what else is missing
        const hidden = confirmOnly && Object.entries(errors).find(([k]) => k !== "deliveryDate");
        return hidden ? { error: `${hidden[1]} Use Edit docket.` } : fail(errors);
      }
      await writeDocket(tx, found.claim, docket.key, next, deliveredPatch(prev, next, user));
      await auditDocket(user, found.claim, docket.key, prev, next, v.deliveryReason ?? "", tx);
      return { ok: true };
    });
  });
  if (result.ok) redirect(`/courier-dockets/${id}?saved=1`);
  return result;
}

/** Adds a dispatch to a claim. */
export async function addDocketAction(claimRef: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("courierDockets");
    const before = await docketClaim(user, claimRef);
    if (!before) throw new RuleError("Claim not found.");
    const parsed = parseForm(docketSections(false), formData);
    if ("state" in parsed) return parsed.state;
    const next = { ...docketValues(parsed.values), courierName: await courierSpelling(before.claim.dealerId, parsed.values.courierName) };
    return getStore().transaction(async (tx): Promise<ActionState> => {
      const found = await docketClaim(user, claimRef, tx);
      if (!found) throw new RuleError("Claim not found.");
      const { claim, source } = found;
      if (isOtherClaim(claim) && claim.claimSent !== "Yes") throw new RuleError("Mark the claim as sent to the company first.");
      const errors = { ...beforeClaim(claim, EMPTY_DOCKET, next), ...docketErrors(EMPTY_DOCKET, next, docketsOf(claim).map((d) => d.lrNo), "") };
      if (Object.keys(errors).length) return fail(errors);
      // the first dispatch is kept in the claim's own courier fields
      const key = Object.values(firstDocket(claim)).some(Boolean) ? newDocketKey() : FIRST_DOCKET;
      await writeDocket(tx, claim, key, next, deliveredPatch(EMPTY_DOCKET, next, user));
      await auditDocket(user, claim, key, EMPTY_DOCKET, next, "", tx);
      id = docketId(source, claim.id, key);
      return { ok: true };
    });
  });
  if (result.ok && id) redirect(`/courier-dockets/${id}?saved=1`);
  return result;
}

/** Adds or changes a courier company of the dealer. */
export async function saveCourierAction(dealerId: string, id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("courierDockets");
    await letterDealerId(user, dealerId);
    const parsed = parseForm(courierSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const data = { name: v.name.replace(/\s+/g, " "), email: v.email ?? "", active: v.active === "Active" };
    const list = await couriers(dealerId);
    if (list.some((c) => c.id !== id && plainCourier(c.name) === plainCourier(data.name))) return fail({ name: `${data.name} is already in the list.` });
    const store = getStore();
    if (id) {
      const old = list.find((c) => c.id === id);
      if (!old) throw new RuleError("Record not found.");
      await store.update("couriers", id, data);
      await audit(user, "update", "courier company", id, `Courier ${old.name} (${old.email || "no email"}) → ${data.name} (${data.email || "no email"}), ${v.active}`, { dealerId, branchId: "" });
    } else {
      const made = await store.create("couriers", { dealerId, branchId: "", ...data });
      await audit(user, "create", "courier company", made.id, `Courier ${data.name} added (${data.email || "no email"})`, { dealerId, branchId: "" });
    }
    return { ok: true };
  });
  if (result.ok) redirect(`/courier-dockets/couriers?dealer=${dealerId}&saved=1`);
  return result;
}
