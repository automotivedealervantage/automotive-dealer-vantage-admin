"use server";

import QRCode from "qrcode";
import { assertModule } from "@/server/auth/dal";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { branchAttendance, currentQrWindow, QR_WINDOW_SECONDS, qrCodeFor, qrPayload } from "./attendance";

export interface BranchQr {
  ok: boolean;
  error?: string;
  code?: string;
  image?: string;
  /** ms until the next code */
  nextInMs?: number;
}

/** Current branch QR for the screen at the branch (changes every 30 seconds). */
export async function branchQrAction(branchId: string): Promise<BranchQr> {
  const user = await assertModule("attendanceQr");
  const branch = typeof branchId === "string" && branchId ? await getStore().get("branches", branchId) : null;
  if (!branch || !branch.active || !userCanSee(user, { dealerId: branch.dealerId, branchId: branch.id })) return { ok: false, error: "Branch not found, or you do not have access to it." };
  const settings = await branchAttendance(branch.id);
  if (!settings.qrEnabled) return { ok: false, error: "Branch QR is switched off for this branch (Weekly Off & GPS settings)." };
  const now = Date.now();
  const w = currentQrWindow(now);
  const code = qrCodeFor(branch.id, w);
  const image = await QRCode.toDataURL(qrPayload(code), { errorCorrectionLevel: "M", margin: 2, width: 420 });
  return { ok: true, code, image, nextInMs: (w + 1) * QR_WINDOW_SECONDS * 1000 - now };
}
