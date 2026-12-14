import "server-only";
import { notFound } from "next/navigation";
import type { SessionUser } from "@/lib/permissions";
import type { Branch, Dealer } from "@/lib/types";
import { getStore } from "@/server/store";

/**
 * Data scope, ported from the client's scope.py:
 *  - SUPER_ADMIN: all data; may narrow to a dealer, then a branch of it.
 *  - DEALER: own dealer only; may narrow to one of its branches.
 *  - BRANCH: own branch only (filters in the URL are ignored).
 * A branch filter that does not belong to the dealer yields no data.
 */

export interface ViewScope {
  dealerId: string | null;
  branchId: string | null;
  /** true when the requested filter is invalid -> show nothing */
  empty: boolean;
}

export async function resolveViewScope(user: SessionUser, params: { dealer?: string; branch?: string }): Promise<ViewScope> {
  const store = getStore();
  const dealerParam = (params.dealer ?? "").trim();
  const branchParam = (params.branch ?? "").trim();

  if (user.role === "BRANCH") {
    return { dealerId: user.dealerId, branchId: user.branchId, empty: !user.dealerId || !user.branchId };
  }

  let dealerId: string | null = null;
  if (user.role === "DEALER") {
    dealerId = user.dealerId;
    if (!dealerId) return { dealerId: null, branchId: null, empty: true };
  } else if (dealerParam) {
    const dealer = await store.get("dealers", dealerParam);
    if (!dealer) return { dealerId: null, branchId: null, empty: true };
    dealerId = dealer.id;
  } else if (branchParam) {
    return { dealerId: null, branchId: null, empty: true };
  }

  if (!branchParam) return { dealerId, branchId: null, empty: false };
  const branch = await store.get("branches", branchParam);
  if (!branch || branch.dealerId !== dealerId) return { dealerId, branchId: null, empty: true };
  return { dealerId, branchId: branch.id, empty: false };
}

export function inScope(scope: ViewScope, row: { dealerId: string; branchId: string }): boolean {
  if (scope.empty) return false;
  if (scope.dealerId && row.dealerId !== scope.dealerId) return false;
  if (scope.branchId && row.branchId !== scope.branchId) return false;
  return true;
}

/** True if the user may see/change this record at all. */
export function userCanSee(user: SessionUser, row: { dealerId: string; branchId: string }): boolean {
  if (user.role === "SUPER_ADMIN") return true;
  if (user.role === "DEALER") return row.dealerId === user.dealerId;
  return row.dealerId === user.dealerId && row.branchId === user.branchId;
}

/** Loads a record by id and 404s if it does not exist or is outside the user's scope. */
export function ensureVisible<T extends { dealerId: string; branchId: string }>(user: SessionUser, row: T | null): T {
  if (!row || !userCanSee(user, row)) notFound();
  return row;
}

export class ScopeError extends Error {}

/**
 * Dealer + branch for a NEW record. Branch users always write to their own
 * branch; dealers must pick one of their active branches; Super Admin must
 * pick an active dealer and one of its active branches.
 */
export async function resolveWriteScope(
  user: SessionUser,
  input: { dealerId?: string | null; branchId?: string | null },
): Promise<{ dealer: Dealer; branch: Branch }> {
  const store = getStore();
  const dealerId = user.role === "SUPER_ADMIN" ? (input.dealerId ?? "").trim() : user.dealerId ?? "";
  const branchId = user.role === "BRANCH" ? user.branchId ?? "" : (input.branchId ?? "").trim();
  if (!dealerId) throw new ScopeError("Select a dealer.");
  if (!branchId) throw new ScopeError("Select a branch.");
  const dealer = await store.get("dealers", dealerId);
  if (!dealer || !dealer.active) throw new ScopeError("Selected dealer is not active.");
  const branch = await store.get("branches", branchId);
  if (!branch || !branch.active || branch.dealerId !== dealer.id) throw new ScopeError("Selected branch does not belong to the dealer or is inactive.");
  return { dealer, branch };
}

/** Dealers and branches the user may pick from (for scope filters and forms). */
export async function scopeOptions(user: SessionUser, opts: { includeInactive?: boolean } = {}) {
  const store = getStore();
  const [dealers, branches] = await Promise.all([store.list("dealers"), store.list("branches")]);
  const activeOnly = !opts.includeInactive;
  const visibleDealers = dealers
    .filter((d) => (user.role === "SUPER_ADMIN" ? true : d.id === user.dealerId))
    .filter((d) => !activeOnly || d.active)
    .sort((a, b) => a.name.localeCompare(b.name));
  const dealerIds = new Set(visibleDealers.map((d) => d.id));
  const visibleBranches = branches
    .filter((b) => dealerIds.has(b.dealerId))
    .filter((b) => (user.role === "BRANCH" ? b.id === user.branchId : true))
    .filter((b) => !activeOnly || b.active)
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    dealers: visibleDealers.map((d) => ({ id: d.id, code: d.code, name: d.name })),
    branches: visibleBranches.map((b) => ({ id: b.id, dealerId: b.dealerId, code: b.code, name: b.name })),
  };
}

export type ScopeOptions = Awaited<ReturnType<typeof scopeOptions>>;

/** id -> name lookup for table display. */
export async function nameMaps() {
  const store = getStore();
  const [dealers, branches] = await Promise.all([store.list("dealers"), store.list("branches")]);
  return {
    dealer: new Map(dealers.map((d) => [d.id, d.name])),
    dealerCode: new Map(dealers.map((d) => [d.id, d.code])),
    branch: new Map(branches.map((b) => [b.id, b.name])),
    branchCode: new Map(branches.map((b) => [b.id, b.code])),
  };
}
