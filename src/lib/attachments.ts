/**
 * File attachments (photos and documents) on records. Files are uploaded by
 * the browser straight to Cloudinary with a short-lived signature from our
 * server, stored privately ("authenticated"), and opened only through
 * /api/attachments, which checks the user's access each time.
 */

import { canSeeComplaint } from "./complaints";
import type { ModuleKey, SessionUser } from "./permissions";
import type { Complaint } from "./types";

export type AttachmentEntity = "supportTickets" | "accidentClaims" | "motorChassis" | "vehicleAlerts" | "complaints";

interface AttachmentRule {
  module: ModuleKey;
  label: string;
  folder: string;
  href: (id: string) => string;
  locked?: (record: { status?: string }) => string;
  /** extra check on top of module and dealer / branch */
  visible?: (user: SessionUser, record: object) => boolean;
}

export const ATTACHMENT_ENTITIES: Record<AttachmentEntity, AttachmentRule> = {
  supportTickets: { module: "support", label: "support ticket", folder: "support", href: (id) => `/support/${id}` },
  accidentClaims: { module: "accident", label: "accident claim", folder: "accident", href: (id) => `/accident-claims/${id}` },
  motorChassis: { module: "motorChassis", label: "motor & chassis case", folder: "motor-chassis", href: (id) => `/motor-chassis/${id}` },
  // proof of resolution: attached while the alert is Active, part of its history afterwards
  vehicleAlerts: {
    module: "vehicleAlerts",
    label: "customer vehicle alert",
    folder: "vehicle-alerts",
    href: (id) => `/vehicle-alerts/${id}`,
    locked: (r) => (r.status === "Active" ? "" : "This alert is already resolved. Its proof files can no longer be changed."),
  },
  complaints: {
    module: "complaints",
    label: "customer complaint",
    folder: "complaints",
    href: (id) => `/complaints/${id}`,
    locked: () => "The customer's files are part of the complaint and cannot be changed.",
    visible: (user, r) => canSeeComplaint(user, r as Complaint),
  },
};

export function isAttachmentEntity(v: string): v is AttachmentEntity {
  return Object.prototype.hasOwnProperty.call(ATTACHMENT_ENTITIES, v);
}

export const MAX_ATTACHMENTS = 15;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_FORMATS = ["jpg", "jpeg", "png", "webp", "heic", "pdf"];
export const ATTACHMENT_ACCEPT = ".jpg,.jpeg,.png,.webp,.heic,.pdf,image/jpeg,image/png,image/webp,image/heic,application/pdf";
