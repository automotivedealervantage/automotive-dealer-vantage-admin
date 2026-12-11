import "server-only";

export const QUOTA_MESSAGE = "The database has reached its usage limit, so the system is temporarily unavailable. Please try again later.";

/** Firestore RESOURCE_EXHAUSTED: the project's read/write quota is used up. */
export function isQuotaError(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: unknown }).code === 8;
}
