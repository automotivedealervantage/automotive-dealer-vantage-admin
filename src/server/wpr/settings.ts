import "server-only";
import { DEFAULT_COUNTED_STATUSES, JOB_CARD_STATUSES, PRE_WORKFLOW_STATUSES } from "@/lib/wpr";
import { getStore } from "@/server/store";

export const WPR_SETTINGS_ID = "workshopReport";

export interface WprSettings {
  countedStatuses: string[];
  /** true until Super Admin saves the rule (owner decision pending) */
  isDefault: boolean;
  updatedAt: string;
  updatedBy: string;
}

/** Workshop report rules (Super Admin setting). */
export async function wprSettings(): Promise<WprSettings> {
  const s = await getStore().get("settings", WPR_SETTINGS_ID);
  const saved = (s?.countedJobCardStatuses ?? []).filter((x) => JOB_CARD_STATUSES.includes(x));
  // statuses added after the rule was saved are counted (except Cancelled) until Super Admin decides
  const known = s?.knownJobCardStatuses ?? PRE_WORKFLOW_STATUSES;
  const added = JOB_CARD_STATUSES.filter((x) => !known.includes(x) && x !== "Cancelled" && !saved.includes(x));
  return {
    countedStatuses: saved.length ? JOB_CARD_STATUSES.filter((x) => saved.includes(x) || added.includes(x)) : DEFAULT_COUNTED_STATUSES,
    isDefault: !saved.length,
    updatedAt: s?.updatedAt ?? "",
    updatedBy: s?.updatedBy ?? "",
  };
}
