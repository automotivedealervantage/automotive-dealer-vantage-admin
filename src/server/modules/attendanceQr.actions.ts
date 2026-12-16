"use server";

import { headers } from "next/headers";
import QRCode from "qrcode";
import { APP_KIND } from "@/lib/app";
import { qrPayload } from "@/lib/attendance";
import { assertModule } from "@/server/auth/dal";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { branchAttendance, currentQrWindow, QR_WINDOW_SECONDS, qrCodeFor } from "./attendance";

export interface BranchQr {
  ok: boolean;
  error?: string;
  code?: string;
  image?: string;
  /** ms until the next code */
  nextInMs?: number;
}

/** Address of the website, where the employee app is ("" = not known: the QR then holds only the code). */
async function websiteUrl(): Promise<string> {
  if (APP_KIND === "admin") return /^https:\/\/[^/]+/.exec(process.env.NEXT_PUBLIC_WEBSITE_URL ?? "")?.[0] ?? "";
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  return host ? `${h.get("x-forwarded-proto") ?? "https"}://${host}` : "";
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
  const code = await qrCodeFor(branch.id, w);
  const image = await QRCode.toDataURL(qrPayload(code, await websiteUrl()), { errorCorrectionLevel: "M", margin: 2, width: 420 });
  return { ok: true, code, image, nextInMs: (w + 1) * QR_WINDOW_SECONDS * 1000 - now };
}
