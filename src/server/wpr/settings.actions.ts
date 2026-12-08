"use server";

import type { ActionState } from "@/lib/action-state";
import { JOB_CARD_STATUSES } from "@/lib/wpr";
import { assertSuperAdmin } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { guarded } from "@/server/common";
import { getStore } from "@/server/store";
import { WPR_SETTINGS_ID } from "./settings";

/** Super Admin: job card statuses counted in Vehicle Inflow (owner decision, spec section 14). */
export async function saveWprSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const statuses = JOB_CARD_STATUSES.filter((s) => formData.getAll("status").includes(s));
    if (!statuses.length) return { error: "Select at least one status to count." };
    const store = getStore();
    await store.transaction(async (tx) => {
      const current = await tx.get("settings", WPR_SETTINGS_ID);
      const before = current?.countedJobCardStatuses?.join(", ") || "default";
      if (current) await tx.update("settings", WPR_SETTINGS_ID, { countedJobCardStatuses: statuses, knownJobCardStatuses: JOB_CARD_STATUSES, updatedBy: user.username });
      else await tx.create("settings", { id: WPR_SETTINGS_ID, countedJobCardStatuses: statuses, knownJobCardStatuses: JOB_CARD_STATUSES, updatedBy: user.username });
      await audit(user, "update", "workshop report settings", WPR_SETTINGS_ID, `Counted job card statuses: ${before} → ${statuses.join(", ")}`, {}, tx);
    });
    return { ok: true, message: "Saved. Reports now count these statuses." };
  });
}
