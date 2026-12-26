"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { todayIST } from "@/lib/dates";
import { digits, isMobile, isRegNo, normalizeFrame, normalizeRegNo } from "@/lib/format";
import { letterTypeOf, WARRANTY_LETTER_TEMPLATE, warrantyLetterNo } from "@/lib/warrantyLetter";
import { fyOf } from "@/lib/wpr";
import { assertModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { fail, guarded, parseForm, RuleError } from "@/server/common";
import { resolveWriteScope } from "@/server/scope";
import { getStore } from "@/server/store";
import { findLetterVehicle, letterDealerId, letterSender, recipientSections, warrantyRecipients } from "./warrantyLetters";

/** Adds or changes a vendor / recipient of the dealer. */
export async function saveRecipientAction(dealerId: string, id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("warrantyLetters");
    await letterDealerId(user, dealerId);
    const parsed = parseForm(recipientSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const data = { name: v.name.trim(), address: v.address.trim(), active: v.active === "Active" };
    const list = await warrantyRecipients(dealerId);
    if (list.some((r) => r.id !== id && r.name.toLowerCase() === data.name.toLowerCase())) return fail({ name: `${data.name} is already in the list.` });
    const store = getStore();
    if (id) {
      if (!list.some((r) => r.id === id)) throw new RuleError("Record not found.");
      await store.update("warrantyRecipients", id, data);
      await audit(user, "update", "warranty letter recipient", id, `Recipient ${data.name} changed (letters already made keep the old details)`, { dealerId });
    } else {
      const made = await store.create("warrantyRecipients", { dealerId, branchId: "", ...data });
      await audit(user, "create", "warranty letter recipient", made.id, `Recipient ${data.name} added`, { dealerId });
    }
    return { ok: true };
  });
  if (result.ok) redirect(`/warranty-letters/recipients?dealer=${dealerId}&saved=1`);
  return result;
}

/** Vehicle details of a frame number (read only; nothing is saved). */
export async function lookupLetterVehicleAction(dealerId: string, frameNo: string): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("warrantyLetters");
    await letterDealerId(user, dealerId);
    const frame = normalizeFrame(String(frameNo ?? "")).slice(0, 30);
    if (!frame) return { fieldErrors: { frameNo: "Enter the frame / chassis number." } };
    const found = await findLetterVehicle(dealerId, frame);
    // no `ok`: a lookup changes nothing, so no page refresh
    return { data: found ? { ...found, frameNo: frame } : { source: "", frameNo: frame } };
  });
}

export type LetterInput = { type: string; recipientId: string; branchId: string; frameNo: string; customerName: string; mobile: string; registrationNo: string; model: string };

/**
 * Generates a letter: next number of the dealer's Tyre / Aux Battery series for the financial
 * year, and a snapshot of the dealer, recipient, customer and vehicle details. Vehicle details
 * found by the frame number win; typed values only fill what is missing.
 */
export async function createWarrantyLetterAction(dealerId: string, input: LetterInput): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("warrantyLetters");
    await letterDealerId(user, dealerId);
    const { branch } = await resolveWriteScope(user, { dealerId, branchId: String(input?.branchId ?? "") });
    const kind = letterTypeOf(String(input?.type ?? ""));
    if (!kind) return fail({ type: "Choose the letter type." });
    const recipient = (await warrantyRecipients(dealerId)).find((r) => r.id === input.recipientId && r.active);
    if (!recipient) return fail({ recipientId: "Choose a recipient from the list." });
    const frameNo = normalizeFrame(String(input.frameNo ?? "")).slice(0, 30);
    if (!frameNo) return fail({ frameNo: "Enter the frame / chassis number." });

    const found = await findLetterVehicle(dealerId, frameNo);
    const typed = (s: unknown, max: number) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, max);
    const customerName = found?.customerName || typed(input.customerName, 120).toUpperCase();
    const mobile = found?.mobile || digits(String(input.mobile ?? "")).slice(-10);
    const registrationNo = found?.registrationNo || normalizeRegNo(typed(input.registrationNo, 15));
    const model = found?.model || typed(input.model, 120).toUpperCase();
    const errors: Record<string, string> = {};
    if (!customerName) errors.customerName = "Enter the customer name.";
    if (!model) errors.model = "Enter the vehicle model.";
    if (mobile && !found?.mobile && !isMobile(mobile)) errors.mobile = "Enter a 10-digit mobile number.";
    if (registrationNo && !found?.registrationNo && !isRegNo(registrationNo)) errors.registrationNo = "Enter a valid registration number, e.g. DL1LAB1234.";
    if (Object.keys(errors).length) return fail(errors);

    const sender = await letterSender(dealerId);
    if (!sender.name || !sender.address) throw new RuleError("Dealer address is missing. The dealer login fills it in Vehicle Billing → Billing Masters → Seller details.");

    const letterDate = todayIST();
    const fy = fyOf(letterDate);
    const seriesId = `warrantyLetterSeries_${dealerId}_${kind.prefix}_${fy}`;
    const store = getStore();
    const letter = await store.transaction(async (tx) => {
      const series = await tx.get("settings", seriesId);
      const serial = (series?.lastWarrantyLetterSerial ?? 0) + 1;
      if (series) await tx.update("settings", seriesId, { lastWarrantyLetterSerial: serial });
      else await tx.create("settings", { id: seriesId, lastWarrantyLetterSerial: serial });
      return tx.create("warrantyLetters", {
        dealerId,
        branchId: branch.id,
        letterNo: warrantyLetterNo(kind.prefix, fy, serial),
        letterDate,
        fy,
        type: kind.type,
        subject: kind.subject,
        recipientId: recipient.id,
        recipientName: recipient.name,
        recipientAddress: recipient.address,
        sender,
        customerName,
        mobile,
        registrationNo,
        frameNo,
        model,
        vehicleSource: found?.source ?? "Manual",
        createdBy: user.username,
        templateVersion: WARRANTY_LETTER_TEMPLATE,
      });
    });
    id = letter.id;
    await audit(user, "create", "warranty letter", letter.id, `${letter.letterNo} (${kind.label}) to ${recipient.name} for frame ${frameNo}`, { dealerId, branchId: branch.id });
    return { ok: true };
  });
  if (result.ok) redirect(`/print/warranty-letter/${id}?print=1`);
  return result;
}
