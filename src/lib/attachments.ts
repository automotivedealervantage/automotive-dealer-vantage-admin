/**
 * File attachments (photos and documents) on records. Files are uploaded by
 * the browser straight to Cloudinary with a short-lived signature from our
 * server, stored privately ("authenticated"), and opened only through
 * /api/attachments, which checks the user's access each time.
 */

import type { ModuleKey } from "./permissions";

export type AttachmentEntity = "supportTickets" | "accidentClaims" | "motorChassis";

export const ATTACHMENT_ENTITIES: Record<AttachmentEntity, { module: ModuleKey; label: string; folder: string; href: (id: string) => string }> = {
  supportTickets: { module: "support", label: "support ticket", folder: "support", href: (id) => `/support/${id}` },
  accidentClaims: { module: "accident", label: "accident claim", folder: "accident", href: (id) => `/accident-claims/${id}` },
  motorChassis: { module: "motorChassis", label: "motor & chassis case", folder: "motor-chassis", href: (id) => `/motor-chassis/${id}` },
};

export function isAttachmentEntity(v: string): v is AttachmentEntity {
  return Object.prototype.hasOwnProperty.call(ATTACHMENT_ENTITIES, v);
}

export const MAX_ATTACHMENTS = 15;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_FORMATS = ["jpg", "jpeg", "png", "webp", "heic", "pdf"];
export const ATTACHMENT_ACCEPT = ".jpg,.jpeg,.png,.webp,.heic,.pdf,image/jpeg,image/png,image/webp,image/heic,application/pdf";
