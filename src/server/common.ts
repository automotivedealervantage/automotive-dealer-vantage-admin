import "server-only";
import { cache } from "react";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { inRange, todayIST } from "@/lib/dates";
import { validateForm, type FormSection, type FormValues, type Option } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import type { CollectionMap, CollectionName, ScopedRecord } from "@/lib/types";
import { AccessError, assertSuperAdmin } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { destroyFile } from "@/server/cloudinary";
import type { Attachment } from "@/lib/types";
import { inScope, resolveViewScope, resolveWriteScope, ScopeError, scopeOptions, userCanSee, type ViewScope } from "@/server/scope";
import { getStore } from "@/server/store";
import { isQuotaError, QUOTA_MESSAGE } from "@/server/store/quota";

export type SP = Record<string, string | undefined>;

export async function readSP(searchParams: Promise<Record<string, string | string[] | undefined>>): Promise<SP> {
  const raw = await searchParams;
  const out: SP = {};
  for (const [k, v] of Object.entries(raw)) {
    const val = Array.isArray(v) ? v[0] : v;
    if (typeof val === "string" && val.length <= 200) out[k] = val.trim();
  }
  return out;
}

export function scopeMode(user: SessionUser): "super" | "dealer" | "branch" {
  return user.role === "SUPER_ADMIN" ? "super" : user.role === "DEALER" ? "dealer" : "branch";
}

type Scoped = { [K in CollectionName]: CollectionMap[K] extends ScopedRecord ? K : never }[CollectionName];

/** One page often needs the same list in several sections: read it from the database once per page render. */
const listOncePerPage = cache((collection: Scoped, whereJson: string): Promise<unknown[]> => getStore().list(collection, JSON.parse(whereJson)));

/** Records of a collection within the user's (optionally narrowed) scope. */
export async function loadScoped<C extends Scoped>(
  user: SessionUser,
  collection: C,
  sp: SP = {},
  /** extra equality filters (run inside Firestore for a dealer / branch scope) */
  extra: Record<string, string> = {},
): Promise<{ rows: CollectionMap[C][]; scope: ViewScope }> {
  const scope = await resolveViewScope(user, { dealer: sp.dealer, branch: sp.branch });
  if (scope.empty) return { rows: [], scope };
  const where: Record<string, string> = { ...extra };
  if (scope.dealerId) where.dealerId = scope.dealerId;
  if (scope.branchId) where.branchId = scope.branchId;
  const shared = (await listOncePerPage(collection, JSON.stringify(where))) as CollectionMap[C][];
  const rows = shared.map((r) => ({ ...r }));
  return { rows: rows.filter((r) => inScope(scope, r as unknown as ScopedRecord)), scope };
}

/** Case-insensitive "contains" across several values. */
export function matches(q: string | undefined, ...values: (string | number | null | undefined)[]): boolean {
  const s = (q ?? "").trim().toLowerCase();
  if (!s) return true;
  return values.some((v) => String(v ?? "").toLowerCase().includes(s));
}

export function dateFilter(sp: SP, date: string | null | undefined): boolean {
  if (!sp.from && !sp.to) return true;
  return inRange(date ?? "", sp.from, sp.to);
}

/** Runs an action body and converts access/scope errors to a form error. */
export async function guarded(fn: () => Promise<ActionState>): Promise<ActionState> {
  try {
    const result = await fn();
    // pages read live data; refresh them after any successful change
    if (result.ok) revalidatePath("/", "layout");
    return result;
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof AccessError || e instanceof ScopeError || e instanceof RuleError) return { error: e.message };
    console.error(e);
    if (isQuotaError(e)) return { error: QUOTA_MESSAGE };
    return { error: "Something went wrong while saving. Please try again." };
  }
}

/** A business-rule violation that should be shown to the user. */
export class RuleError extends Error {}

/** Validates a form; returns an ActionState with field errors on failure. */
export function parseForm(sections: FormSection[], formData: FormData): { values: FormValues } | { state: ActionState } {
  const { values, fieldErrors } = validateForm(sections, formData, { today: todayIST() });
  if (Object.keys(fieldErrors).length) return { state: { error: "Please correct the highlighted fields.", fieldErrors } };
  return { values };
}

/** Dealer/branch for a new record, with field errors. */
export async function writeScope(user: SessionUser, formData: FormData) {
  return resolveWriteScope(user, { dealerId: String(formData.get("dealerId") ?? ""), branchId: String(formData.get("branchId") ?? "") });
}

/** Customer types grouped by branch (for dependent selects). */
export async function customerTypeOptions(user: SessionUser): Promise<Option[]> {
  const { rows } = await loadScoped(user, "customerTypes");
  return rows
    .filter((c) => c.active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({ value: c.name, label: c.name, group: c.branchId }));
}

export async function assertCustomerType(branchId: string, name: string): Promise<void> {
  if (!name) return;
  const list = await getStore().list("customerTypes", { branchId });
  if (!list.some((c) => c.active && c.name === name)) throw new RuleError(`Customer type "${name}" is not set up for this branch.`);
}

export async function formScope(user: SessionUser) {
  return { mode: scopeMode(user), options: await scopeOptions(user), fixedBranch: user.role === "BRANCH" ? user.branchId ?? "" : undefined };
}

/**
 * Super Admin bulk delete (client rule: only Super Admin deletes records).
 * `cascade` removes dependent records in the same transaction.
 */
export async function deleteRecords<C extends Scoped>(
  collection: C,
  ids: string[],
  entity: string,
  label: (row: CollectionMap[C]) => string,
  cascade?: (row: CollectionMap[C], tx: ReturnType<typeof getStore>) => Promise<void>,
): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const unique = [...new Set(ids.filter((id) => typeof id === "string" && id.length > 0 && id.length < 80))].slice(0, 500);
    if (!unique.length) return { error: "Select at least one record." };
    let removed = 0;
    const files: Attachment[] = [];
    await getStore().transaction(async (tx) => {
      files.length = 0;
      for (const id of unique) {
        const row = await tx.get(collection, id);
        if (!row) continue;
        files.push(...((row as { attachments?: Attachment[] }).attachments ?? []));
        if (cascade) await cascade(row, tx);
        await tx.remove(collection, id);
        await audit(user, "delete", entity, id, `Deleted ${entity} ${label(row)}`, { dealerId: (row as ScopedRecord).dealerId, branchId: (row as ScopedRecord).branchId }, tx);
        removed++;
      }
    });
    // their files in Cloudinary go too (best effort, after the records are gone)
    await Promise.all(files.map((f) => destroyFile(f)));
    return { ok: true, message: `${removed} ${entity} record(s) deleted.` };
  });
}

/** Loads a record the user is allowed to change (actions). */
export async function getOwned<C extends Scoped>(user: SessionUser, collection: C, id: string, store: ReturnType<typeof getStore> = getStore()): Promise<CollectionMap[C]> {
  const row = typeof id === "string" && id ? await store.get(collection, id) : null;
  if (!row || !userCanSee(user, row as unknown as ScopedRecord)) throw new RuleError("Record not found, or you do not have access to it.");
  return row;
}

export function fail(fieldErrors: Record<string, string>): ActionState {
  return { error: "Please correct the highlighted fields.", fieldErrors };
}
