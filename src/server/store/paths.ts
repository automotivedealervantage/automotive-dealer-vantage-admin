import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { CollectionName } from "@/lib/types";

/**
 * Where every record lives in Firestore. Data is stored in a hierarchy that
 * mirrors who owns it, so a dealer's or branch's data can be read with one
 * direct query and is easy to browse in the Firebase console:
 *
 *   superAdmins/{id}                          Super Admin profile
 *   credentials/{LOGIN_ID}                    every login: role + password hashes
 *   loginGuards/{id}, passwordResets/{id}     login lockouts, OTP resets
 *   employeeLogins/{EMPLOYEE_ID}              employee app login (password hash)
 *   complaintNumbers/{CMP-2026-000001}        customer complaint number -> complaint
 *   settings/{id}                             app settings (e.g. workshop report rules)
 *   dealers/{dealerId}                        dealer profile
 *     branches/{branchId}                     branch profile
 *       vehicles|claims|tat|...               branch data
 *     emailSettings|auditLogs|...             dealer-level data (no branch)
 *   auditLogs/{id}                            Super Admin activity (no dealer)
 *
 * Record ids encode their parents so any record can be fetched directly:
 *   dealer  "<d>"            branch  "<d>_<b>"
 *   dealer-level record "<d>_<r>"    branch record "<d>_<b>_<r>"
 * where <d>, <b>, <r> are random 20-character keys.
 */

/** Collections stored at the root (never nested under a dealer). */
export const ROOT_COLLECTIONS: ReadonlySet<CollectionName> = new Set<CollectionName>([
  "superAdmins",
  "credentials",
  "loginGuards",
  "passwordResets",
  "settings",
  "dealers",
  "employeeLogins",
  "complaintNumbers",
]);

/** Fields that hold the id of a parent record in the same dealer/branch (used to find the right folder). */
export const PARENT_ID_FIELDS = ["vehicleId", "sourceVehicleId", "ticketId"] as const;

const KEY_RE = /^[A-Za-z0-9]{8,40}$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Random 20-character key (same shape as Firestore auto ids). */
export function newKey(): string {
  const bytes = randomBytes(20);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/**
 * Deterministic key for a source reference (invoice no., job card no.,
 * month...). The same reference always gives the same record id, so a
 * duplicate becomes an update of the same document instead of a new one.
 */
export function keyFor(kind: string, ref: string): string {
  const hash = createHash("sha256").update(`${kind}|${ref}`).digest("hex");
  return `${kind.replace(/[^A-Za-z0-9]/g, "").slice(0, 6)}${hash.slice(0, 26)}`;
}

/** Record id inside a branch for a source reference. */
export function branchRecordId(branchId: string, kind: string, ref: string): string {
  return `${branchId}_${keyFor(kind, ref)}`;
}

/** Splits a nested record id into its keys, or null when it is not a valid id. */
export function splitId(id: string): string[] | null {
  if (typeof id !== "string" || !id) return null;
  const parts = id.split("_");
  if (parts.length > 3 || !parts.every((p) => KEY_RE.test(p))) return null;
  return parts;
}

/** Root ids (credentials, guards, ...) may contain letters, digits and - : . but never a slash. */
export function validRootId(id: string): boolean {
  return typeof id === "string" && /^[A-Za-z0-9:._-]{1,120}$/.test(id);
}

export interface Owner {
  dealerId: string;
  branchId: string;
}

/** Firestore path of the collection that holds records owned by `owner`. */
export function collectionPath(collection: CollectionName, owner: Owner): string {
  if (ROOT_COLLECTIONS.has(collection)) return collection;
  if (collection === "branches") return `dealers/${owner.dealerId}/branches`;
  if (owner.branchId) return `dealers/${owner.dealerId}/branches/${owner.branchId}/${collection}`;
  if (owner.dealerId) return `dealers/${owner.dealerId}/${collection}`;
  return collection;
}

/** Owner (dealer / branch) encoded in a nested record id. */
export function ownerOfId(collection: CollectionName, id: string): Owner | null {
  const parts = splitId(id);
  if (!parts) return null;
  if (collection === "branches") return parts.length === 2 ? { dealerId: parts[0], branchId: "" } : null;
  if (parts.length === 3) return { dealerId: parts[0], branchId: `${parts[0]}_${parts[1]}` };
  if (parts.length === 2) return { dealerId: parts[0], branchId: "" };
  return { dealerId: "", branchId: "" };
}

/** Full document path for a record id, or null for an invalid id. */
export function docPath(collection: CollectionName, id: string): string | null {
  if (ROOT_COLLECTIONS.has(collection)) {
    if (collection === "dealers") return splitId(id)?.length === 1 ? `dealers/${id}` : null;
    return validRootId(id) ? `${collection}/${id}` : null;
  }
  const owner = ownerOfId(collection, id);
  return owner ? `${collectionPath(collection, owner)}/${id}` : null;
}

/** Checks the owner fields of a new record and returns its id (generated unless given for root collections). */
export function idForNew(collection: CollectionName, data: { id?: string; dealerId?: string; branchId?: string }): string {
  if (ROOT_COLLECTIONS.has(collection)) {
    if (collection === "dealers") return newKey();
    const id = data.id ?? newKey();
    if (!validRootId(id)) throw new Error(`Invalid id for ${collection}`);
    return id;
  }
  const dealerId = data.dealerId ?? "";
  const branchId = data.branchId ?? "";
  if (dealerId && splitId(dealerId)?.length !== 1) throw new Error(`Invalid dealerId for ${collection}`);
  if (data.id !== undefined && collection !== "branches") {
    // Deterministic ids (see keyFor) for records that must be unique by a source reference.
    const owner = ownerOfId(collection, data.id);
    if (!owner || owner.dealerId !== dealerId || owner.branchId !== branchId) throw new Error(`Invalid id for ${collection}`);
    return data.id;
  }
  if (collection === "branches") {
    if (!dealerId) throw new Error("A branch needs a dealer.");
    return `${dealerId}_${newKey()}`;
  }
  if (branchId) {
    const parts = splitId(branchId);
    if (parts?.length !== 2 || parts[0] !== dealerId) throw new Error(`Branch ${branchId} does not belong to dealer ${dealerId}`);
    return `${branchId}_${newKey()}`;
  }
  return dealerId ? `${dealerId}_${newKey()}` : newKey();
}

/** Whether an id read from Firestore was written by this layout (older flat test data is ignored). */
export function isCurrentId(collection: CollectionName, id: string): boolean {
  return docPath(collection, id) !== null;
}
