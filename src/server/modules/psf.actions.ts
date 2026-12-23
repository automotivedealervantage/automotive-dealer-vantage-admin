"use server";

import type { ActionState } from "@/lib/action-state";
import { assertModule } from "@/server/auth/dal";
import { guarded } from "@/server/common";
import { savePsf } from "./psfWork";

export async function updatePsfAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => savePsf(await assertModule("psf"), id, formData));
}
