import "server-only";
import { getStorage } from "firebase-admin/storage";
import { headers } from "next/headers";
import { ATTACHMENT_FORMATS, MAX_ATTACHMENT_BYTES } from "@/lib/attachments";
import type { Attachment } from "@/lib/types";
import { destroyFile as destroyOldFile, privateUrl } from "@/server/cloudinary";
import { firebaseApp } from "@/server/store/firestore";
import { newKey } from "@/server/store/paths";

/**
 * Firebase Storage: every photo and document uploaded in the DMS and the website.
 *  - the bucket is closed to browsers (storage.rules); only our servers reach it
 *  - a browser gets permission to upload ONE file to ONE address chosen here
 *  - files are opened through signed links that expire
 * Files uploaded before 21 Dec 2026 stay in Cloudinary and are only opened / removed there.
 * Folders: adv/<dealer>/<branch>/<module>/<record>/<file>
 */

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", pdf: "application/pdf" };
/** A name is never used twice, so a copy in the browser is always good. */
const CACHE = "private, max-age=31536000, immutable";

export function storageReady(): boolean {
  return !!(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY);
}

const bucket = () => getStorage(firebaseApp()).bucket(process.env.FIREBASE_STORAGE_BUCKET?.trim() || `${process.env.FIREBASE_PROJECT_ID}.firebasestorage.app`);

export interface UploadTicket {
  /** one-time upload address */
  url: string;
  /** where the file will be; sent back to be checked and saved */
  path: string;
  contentType: string;
}

function formatOf(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (!ATTACHMENT_FORMATS.includes(ext)) return "";
  return ext === "jpeg" ? "jpg" : ext;
}

/** Permission for ONE browser upload into `folder`; null when the file type or size is not allowed. */
export async function uploadTicket(folder: string, name: string, bytes: number): Promise<UploadTicket | null> {
  const format = formatOf(name);
  if (!format || !Number.isInteger(bytes) || bytes <= 0 || bytes > MAX_ATTACHMENT_BYTES) return null;
  const path = `${folder}/${newKey()}.${format}`;
  const contentType = TYPES[format];
  const origin = (await headers()).get("origin") ?? undefined;
  const [url] = await bucket()
    .file(path)
    .createResumableUpload({ origin, metadata: { contentType, contentLength: bytes, cacheControl: CACHE } });
  return { url, path, contentType };
}

/** What the file really is, from its first bytes. */
function sniff(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 4).toString("hex") === "89504e47") return "png";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (/^ftyp(hei|hev|mif|msf)/.test(b.subarray(4, 12).toString("latin1"))) return "heic";
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  return "";
}

/** Checks a finished upload: in this folder, really there, right type and size. A wrong file is deleted; null = refused. */
export async function confirmUpload(folder: string, path: string): Promise<Pick<Attachment, "publicId" | "resourceType" | "format" | "version" | "bytes" | "store"> | null> {
  const name = path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : "";
  const named = /^[A-Za-z0-9]+\.[a-z]+$/.test(name) ? formatOf(name) : "";
  if (!named) return null;
  const file = bucket().file(path);
  const [exists] = await file.exists();
  if (!exists) return null;
  const [[meta], [head]] = await Promise.all([file.getMetadata(), file.download({ start: 0, end: 15 })]);
  const bytes = Number(meta.size) || 0;
  const format = sniff(head);
  if (!format || bytes > MAX_ATTACHMENT_BYTES) {
    await removeFile(path);
    return null;
  }
  if (format !== named) await file.setMetadata({ contentType: TYPES[format] }); // e.g. a PNG saved with a .jpg name
  return { publicId: path, resourceType: format === "pdf" ? "raw" : "image", format, version: 0, bytes, store: "firebase" };
}

/** Saves a photo taken in the app (JPEG only). Returns its address. */
export async function savePhoto(folder: string, name: string, jpeg: Buffer): Promise<string> {
  const path = `${folder}/${name}-${newKey()}.jpg`;
  await bucket().file(path).save(jpeg, { resumable: false, contentType: TYPES.jpg, metadata: { cacheControl: CACHE } });
  return path;
}

/** JPEG photo sent as a data URL; null when it is anything else or too large. */
export function readJpeg(dataUrl: unknown, maxBytes: number): Buffer | null {
  const m = typeof dataUrl === "string" && dataUrl.length < maxBytes * 1.4 ? /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl) : null;
  const b = m && Buffer.from(m[1], "base64");
  return b && b.length > 2000 && b.length <= maxBytes && sniff(b) === "jpg" ? b : null;
}

/**
 * Link to a stored file, good for 10 to 20 minutes. It is the same for everybody within
 * 10 minutes, so the browser shows a photo it already has instead of loading it again.
 */
export async function signedUrl(path: string, download?: string): Promise<string> {
  const step = 10 * 60_000;
  const from = Math.floor(Date.now() / step) * step;
  const [url] = await bucket()
    .file(path)
    .getSignedUrl({
      version: "v4",
      action: "read",
      accessibleAt: from,
      expires: from + 2 * step,
      ...(download ? { responseDisposition: `attachment; filename="${download.replace(/[^\w. -]/g, "_")}"` } : {}),
    });
  return url;
}

/** Link that opens (or downloads) an attachment, wherever it is stored. */
export async function attachmentUrl(file: Attachment, download: boolean): Promise<string> {
  return file.store === "firebase" ? signedUrl(file.publicId, download ? file.name : undefined) : privateUrl(file, { download });
}

/** Deletes a stored file (best effort: a failure is logged, never shown as a save error). */
export async function removeFile(path: string): Promise<void> {
  try {
    await bucket().file(path).delete({ ignoreNotFound: true });
  } catch (e) {
    console.error("Storage delete failed", e);
  }
}

export async function destroyFile(file: Attachment): Promise<void> {
  await (file.store === "firebase" ? removeFile(file.publicId) : destroyOldFile(file));
}
