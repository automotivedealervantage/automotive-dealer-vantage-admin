"use server";

import type { ActionState } from "@/lib/action-state";
import { defaultSatisfaction, npsCategory, PSF_SATISFACTION, PSF_STATUSES, type PsfSatisfaction, type PsfStatus } from "@/lib/psf";
import { alertGate } from "@/server/alertGate";
import { assertModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { fail, getOwned, guarded, RuleError } from "@/server/common";
import { pickEmployee } from "@/server/modules/employees";
import { getStore } from "@/server/store";

/** Saves the customer feedback of a PSF. The NPS category is always worked out here from the rating. */
export async function updatePsfAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("psf");
    const p = await getOwned(user, "psf", id);
    const ratingText = String(formData.get("rating") ?? "").trim();
    // whole numbers 0-10 only; empty = not rated (never treated as 0)
    if (ratingText && !/^(10|[0-9])$/.test(ratingText)) return fail({ rating: "Choose a whole number from 0 to 10, or leave it empty." });
    const rating = ratingText ? Number(ratingText) : null;
    const status = String(formData.get("status") ?? "") as PsfStatus;
    if (!PSF_STATUSES.includes(status)) return fail({ status: "Choose Open or Closed." });
    const chosen = String(formData.get("satisfaction") ?? "").trim();
    if (chosen && !PSF_SATISFACTION.includes(chosen as PsfSatisfaction)) return fail({ satisfaction: "Choose Satisfied or Dissatisfied." });
    const satisfaction = (chosen as PsfSatisfaction) || defaultSatisfaction(rating);
    const complaint = String(formData.get("complaint") ?? "").trim();
    const dealerVoice = String(formData.get("dealerVoice") ?? "").trim();
    if (complaint.length > 2000) return fail({ complaint: "At most 2000 characters." });
    if (dealerVoice.length > 2000) return fail({ dealerVoice: "At most 2000 characters." });
    const cre = await pickEmployee(String(formData.get("creId") ?? "").trim(), p.branchId, "CRE", p.creId);
    if (cre === "invalid") return fail({ creId: "Choose an active CRE of this branch." });
    const creId = cre?.id ?? "";
    const creName = cre ? cre.name : "";

    const show = (v: number | null) => (v === null ? "not rated" : String(v));
    const changes: string[] = [];
    if (rating !== p.rating) changes.push(`Rating: ${show(p.rating)} → ${show(rating)} (${npsCategory(rating) || "no category"})`);
    if (satisfaction !== (p.satisfaction ?? "")) changes.push(`Customer Satisfaction: ${p.satisfaction || "not set"} → ${satisfaction || "not set"}`);
    if (creId !== (p.creId ?? "")) changes.push(`CRE: ${p.creName || "none"} → ${creName || "none"}`);
    if (status !== p.status) changes.push(`Status: ${p.status} → ${status}`);
    if (complaint !== p.complaint) changes.push(p.complaint ? "Customer Complaint changed" : "Customer Complaint added");
    if (dealerVoice !== p.dealerVoice) changes.push(p.dealerVoice ? "Dealer Voice changed" : "Dealer Voice added");
    if (!changes.length) return { ok: true, message: "No changes to save." };

    const at = new Date().toISOString();
    const gate = await alertGate(user, formData, { dealerId: p.dealerId, refs: [p], module: "PSF", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      const current = await tx.get("psf", id);
      if (!current) throw new RuleError("PSF not found.");
      await tx.update("psf", id, {
        rating,
        npsCategory: npsCategory(rating),
        complaint,
        dealerVoice,
        creId,
        creName,
        satisfaction,
        status,
        updatedBy: user.username,
        history: [...current.history, { at, by: user.username, changes }].slice(-100),
      });
      await audit(user, status !== p.status ? "status" : "update", "psf", id, `${p.psfNo} (job card ${p.jobCardNo}): ${changes.join("; ")}`, { dealerId: p.dealerId, branchId: p.branchId }, tx);
    }), () => ({ id, href: `/psf/${id}` }));
    return { ok: true, message: status === "Closed" && p.status !== "Closed" ? "Feedback saved and PSF closed." : "Feedback saved." };
  });
}
