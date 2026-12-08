import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Cloudinary (images and documents only; all data stays in Firestore).
 * Uses the REST API directly, signed with the API secret on the server:
 *  - uploads are signed for one folder and "authenticated" (private) delivery
 *  - every upload result is verified with Cloudinary's response signature
 *  - files are opened through short-lived signed download URLs
 * Env: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET.
 */

interface Config {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

function config(): Config | null {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret || !/^[a-z0-9_-]+$/i.test(cloudName)) return null;
  return { cloudName, apiKey, apiSecret };
}

export function cloudinaryReady(): boolean {
  return config() !== null;
}

function need(): Config {
  const c = config();
  if (!c) throw new Error("Cloudinary is not configured (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).");
  return c;
}

/** Cloudinary API signature: SHA-1 of the sorted params "a=1&b=2" followed by the API secret. */
function sign(params: Record<string, string | number>, secret: string): string {
  const base = Object.keys(params)
    .filter((k) => params[k] !== "" && params[k] !== undefined)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return createHash("sha1").update(base + secret).digest("hex");
}

export interface UploadTicket {
  url: string;
  fields: Record<string, string>;
}

/** Signed parameters for ONE browser upload into `folder` (valid for about an hour, per Cloudinary). */
export function uploadTicket(folder: string): UploadTicket {
  const c = need();
  const params = {
    folder,
    timestamp: Math.floor(Date.now() / 1000),
    type: "authenticated",
    allowed_formats: "jpg,jpeg,png,webp,heic,pdf",
  };
  return {
    url: `https://api.cloudinary.com/v1_1/${c.cloudName}/auto/upload`,
    fields: { ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: c.apiKey, signature: sign(params, c.apiSecret) },
  };
}

/** Confirms an upload result really came from Cloudinary for this account. */
export function verifyUpload(publicId: string, version: number, signature: string): boolean {
  const c = need();
  const expected = createHash("sha1").update(`public_id=${publicId}&version=${version}${c.apiSecret}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Short-lived link that downloads / shows a private file. */
export function privateUrl(file: { publicId: string; format: string; resourceType: string }, opts: { download?: boolean; seconds?: number } = {}): string {
  const c = need();
  const now = Math.floor(Date.now() / 1000);
  const params: Record<string, string | number> = {
    public_id: file.publicId,
    format: file.format,
    type: "authenticated",
    timestamp: now,
    expires_at: now + (opts.seconds ?? 300),
  };
  if (opts.download) params.attachment = "true";
  const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: c.apiKey, signature: sign(params, c.apiSecret) });
  const type = ["image", "raw", "video"].includes(file.resourceType) ? file.resourceType : "image";
  return `https://api.cloudinary.com/v1_1/${c.cloudName}/${type}/download?${q.toString()}`;
}

/** Deletes a file (best effort: a failure is logged, never shown as a save error). */
export async function destroyFile(file: { publicId: string; resourceType: string }): Promise<void> {
  const c = config();
  if (!c) return;
  const params = { public_id: file.publicId, timestamp: Math.floor(Date.now() / 1000), type: "authenticated", invalidate: "true" };
  const body = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: c.apiKey, signature: sign(params, c.apiSecret) });
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${c.cloudName}/${file.resourceType}/destroy`, { method: "POST", body });
    if (!res.ok) console.error("Cloudinary destroy failed", res.status);
  } catch (e) {
    console.error("Cloudinary destroy failed", e);
  }
}
