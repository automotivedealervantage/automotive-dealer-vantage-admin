import "server-only";
import { canAccess, type SessionUser } from "@/lib/permissions";
import type { UploadSpec } from "@/lib/uploads";
import { AccessError } from "@/server/auth/dal";

/** Same permission rule for the upload page, the template download and the upload itself. */
export function canUpload(user: SessionUser | null, spec: Pick<UploadSpec, "module" | "superAdminOnly">): boolean {
  if (!user) return false;
  if (spec.superAdminOnly && user.role !== "SUPER_ADMIN") return false;
  return canAccess(user, spec.module);
}

export function assertCanUpload(user: SessionUser | null, spec: UploadSpec): SessionUser {
  if (!user) throw new AccessError("Your session has expired. Please log in again.");
  if (!canUpload(user, spec)) throw new AccessError(spec.superAdminOnly ? "Only Super Admin can use this bulk upload." : "You do not have access to this module.");
  return user;
}
