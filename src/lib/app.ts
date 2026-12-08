import type { Role } from "./types";

/**
 * Which app this codebase is. The DMS is deployed as two apps that share the
 * same Firestore data and the same module code:
 *
 *   "dealer"  main website + Dealer and Branch logins       (this repo: website)
 *   "admin"   Super Admin panel on its own subdomain         (admin repo)
 *
 * Each app accepts only its own roles and uses its own session cookie and
 * token audience, so a session from one app is never valid in the other.
 */
export type AppKind = "admin" | "dealer";

export const APP_KIND = "admin" as AppKind;

export const APP_ROLES: readonly Role[] = APP_KIND === "admin" ? ["SUPER_ADMIN"] : ["DEALER", "BRANCH"];

export const SESSION_COOKIE = APP_KIND === "admin" ? "adv_admin_session" : "adv_session";

export const SESSION_AUDIENCE = APP_KIND === "admin" ? "adv-admin" : "adv-dms";

export function roleAllowedHere(role: string | null | undefined): role is Role {
  return !!role && (APP_ROLES as readonly string[]).includes(role);
}
