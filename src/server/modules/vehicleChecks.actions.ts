"use server";

import type { FormCheck } from "@/lib/action-state";
import { canAccess } from "@/lib/permissions";
import { JOB_TYPES } from "@/lib/wpr";
import { getSessionUser } from "@/server/auth/dal";
import { splitId } from "@/server/store/paths";
import { hiddenServices, jobCardsAnywhere, servicesDone, openJobCardPopup, otherDealerVehiclePopup } from "./vehicleChecks";

const text = (v: unknown, max: number) => String(v ?? "").slice(0, max);

/**
 * Live check while a job card is filled: hides the free services already done
 * for the vehicle and shows the open job card of the same vehicle (any dealer).
 * `exceptId` is the job card being modified ("" for a new one).
 */
export async function jobCardCheckAction(exceptId: string, values: Record<string, string>): Promise<FormCheck> {
  const user = await getSessionUser();
  if (!user || !canAccess(user, "jobCards")) return {};
  const frameNo = text(values?.frameNo, 30);
  const cards = await jobCardsAnywhere(frameNo, text(values?.registrationNo, 15));
  const done = await servicesDone(cards, frameNo, exceptId || undefined);
  const popup = cards.length ? await openJobCardPopup(user, cards, exceptId || undefined) : null;
  return { hide: { jobType: hiddenServices(JOB_TYPES, done.max) }, ...(popup ? { popup } : {}) };
}

/** Live check while a PDI entry is filled: the vehicle is already in another dealer's DMS. */
export async function pdiCheckAction(exceptId: string, values: Record<string, string>, branchInput: string): Promise<FormCheck> {
  const user = await getSessionUser();
  if (!user || !canAccess(user, "vehicles")) return {};
  const branchId = text(branchInput, 120);
  const dealerId = user.role === "SUPER_ADMIN" ? (splitId(branchId)?.length === 2 ? splitId(branchId)![0] : "") : (user.dealerId ?? "");
  if (!dealerId) return {};
  const popup = await otherDealerVehiclePopup(dealerId, text(values?.chassisNo, 30), text(values?.engineNo, 30), exceptId || undefined);
  return popup ? { popup } : {};
}
