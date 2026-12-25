import "server-only";
import { cert, getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type DocumentReference, type Firestore, type Query, type QuerySnapshot, type Transaction } from "firebase-admin/firestore";
import type { CollectionMap, CollectionName } from "@/lib/types";
import { collectionPath, docPath, idForNew, PARENT_ID_FIELDS, ownerOfId, ROOT_COLLECTIONS, splitId } from "./paths";
import type { DataStore, NewRecord, Where } from "./types";

/**
 * Cloud Firestore implementation of the DataStore contract.
 *
 * Runs only on the server with a service account (Firebase Admin SDK), so
 * browsers never talk to Firestore directly; the Firestore security rules
 * deny all client access. Records are stored in the dealer > branch
 * hierarchy described in ./paths.ts.
 */

const APP_NAME = "adv-dms";

export function firebaseApp(): App {
  if (getApps().some((a) => a.name === APP_NAME)) return getApp(APP_NAME);
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  // Env files and Vercel store the key with literal "\n"; restore real newlines.
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error("Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY (see .env.example).");
  }
  return initializeApp({ credential: cert({ projectId, clientEmail, privateKey }), projectId }, APP_NAME);
}

function db(): Firestore {
  const firestore = getFirestore(firebaseApp());
  if (!globalThis.__advFirestoreConfigured) {
    firestore.settings({ ignoreUndefinedProperties: true });
    globalThis.__advFirestoreConfigured = true;
  }
  return firestore;
}

declare global {
  var __advFirestoreConfigured: boolean | undefined;
}

type AnyWhere = Record<string, unknown>;

function matchesWhere(row: unknown, where?: AnyWhere): boolean {
  if (!where) return true;
  const r = row as Record<string, unknown>;
  return Object.entries(where).every(([k, v]) => v === undefined || r[k] === v);
}

function withEquality(query: Query, where: AnyWhere): Query {
  let q = query;
  for (const [field, value] of Object.entries(where)) if (value !== undefined) q = q.where(field, "==", value);
  return q;
}

function refOf(collection: CollectionName, id: string): DocumentReference | null {
  const path = docPath(collection, id);
  return path ? db().doc(path) : null;
}

function refsOf(collection: CollectionName, ids: string[]): DocumentReference[] {
  return [...new Set(ids)].map((id) => refOf(collection, id)).filter((r): r is DocumentReference => r !== null);
}

/**
 * Turns a list() call into Firestore queries:
 *  - branchId given             -> that branch's collection
 *  - dealerId + branchId ""     -> the dealer-level collection only
 *  - dealerId only              -> dealer level + every branch of the dealer
 *  - sourceVehicleId            -> every branch of that vehicle's dealer (its Service Tracker may be at another branch)
 *  - a parent id (vehicleId...) -> the folder of that parent
 *  - nothing                    -> collection group (all dealers; Super Admin views)
 * Remaining equality filters run in Firestore for direct collections and in
 * memory for collection-group scans (avoids extra indexes).
 */
async function plan(
  collection: CollectionName,
  where: AnyWhere | undefined,
  run: (q: Query) => Promise<QuerySnapshot>,
): Promise<{ queries: Query[]; memoryFilter: AnyWhere }> {
  const w: AnyWhere = { ...(where ?? {}) };
  for (const k of Object.keys(w)) if (w[k] === undefined) delete w[k];
  const col = (path: string) => db().collection(path);

  if (ROOT_COLLECTIONS.has(collection)) return { queries: [withEquality(col(collection), w)], memoryFilter: {} };

  const source = typeof w.sourceVehicleId === "string" && w.sourceVehicleId ? ownerOfId("vehicles", w.sourceVehicleId) : null;
  const dealerId = typeof w.dealerId === "string" ? w.dealerId : source?.dealerId || undefined;
  const branchId = typeof w.branchId === "string" ? w.branchId : undefined;

  if (collection === "branches") {
    if (dealerId) {
      if (splitId(dealerId)?.length !== 1) return { queries: [], memoryFilter: {} };
      delete w.dealerId;
      return { queries: [withEquality(col(collectionPath("branches", { dealerId, branchId: "" })), w)], memoryFilter: {} };
    }
    return { queries: [db().collectionGroup("branches")], memoryFilter: w };
  }

  if (branchId) {
    const owner = ownerOfId("branches", branchId);
    if (!owner || (dealerId && dealerId !== owner.dealerId)) return { queries: [], memoryFilter: {} };
    delete w.branchId;
    delete w.dealerId;
    return { queries: [withEquality(col(collectionPath(collection, { dealerId: owner.dealerId, branchId })), w)], memoryFilter: {} };
  }

  if (dealerId) {
    if (splitId(dealerId)?.length !== 1) return { queries: [], memoryFilter: {} };
    delete w.dealerId;
    const dealerOnly = branchId === "";
    delete w.branchId;
    const queries = [withEquality(col(collectionPath(collection, { dealerId, branchId: "" })), w)];
    if (!dealerOnly) {
      const branches = await run(col(collectionPath("branches", { dealerId, branchId: "" })).select());
      for (const b of branches.docs) queries.push(withEquality(col(collectionPath(collection, { dealerId, branchId: b.id })), w));
    }
    return { queries, memoryFilter: {} };
  }

  for (const field of PARENT_ID_FIELDS) {
    const parentId = w[field];
    if (typeof parentId !== "string" || !parentId) continue;
    const owner = ownerOfId("vehicles", parentId);
    if (!owner) return { queries: [], memoryFilter: {} };
    if (branchId === "" && owner.branchId) return { queries: [], memoryFilter: {} };
    delete w.branchId;
    return { queries: [withEquality(col(collectionPath(collection, owner)), w)], memoryFilter: {} };
  }

  return { queries: [db().collectionGroup(collection)], memoryFilter: w };
}

/** Keeps only documents stored where this layout expects them (ignores older flat test data). */
function rowsOf<C extends CollectionName>(collection: C, snaps: QuerySnapshot[], memoryFilter: AnyWhere): CollectionMap[C][] {
  const out: CollectionMap[C][] = [];
  for (const snap of snaps) {
    for (const d of snap.docs) {
      if (docPath(collection, d.id) !== d.ref.path) continue;
      const row = d.data() as CollectionMap[C];
      if (matchesWhere(row, memoryFilter)) out.push(row);
    }
  }
  return out;
}

function newRecord<C extends CollectionName>(collection: C, input: NewRecord<CollectionMap[C]>): CollectionMap[C] {
  const now = new Date().toISOString();
  const id = idForNew(collection, input as { id?: string; dealerId?: string; branchId?: string });
  return { ...input, id, createdAt: now, updatedAt: now } as CollectionMap[C];
}

/** Owner fields decide where a record is stored, so they can never be changed by an update. */
function checkOwnerUnchanged(collection: CollectionName, current: Record<string, unknown>, patch: Record<string, unknown>) {
  for (const k of ["dealerId", "branchId"]) {
    if (k in patch && patch[k] !== undefined && patch[k] !== current[k]) throw new Error(`${collection}: ${k} cannot be changed`);
  }
}

/**
 * Small read cache for reference lists that nearly every page reads (dealer
 * and branch names, scope pickers, customer types, settings). Entries live
 * for a few seconds per server instance and are dropped on any write to the
 * collection here, so a change is visible at once on this instance and
 * within CACHE_MS on others. Never used for operational data.
 */
const CACHED: ReadonlySet<CollectionName> = new Set<CollectionName>(["dealers", "branches", "customerTypes", "settings"]);
const CACHE_MS = 20_000;
declare global {
  var __advListCache: Map<string, { at: number; rows: Promise<unknown[]> }> | undefined;
}
const listCache = (globalThis.__advListCache ??= new Map());
function invalidate(collection: CollectionName) {
  if (!CACHED.has(collection)) return;
  for (const k of listCache.keys()) if (k.startsWith(`${collection}|`)) listCache.delete(k);
}

class FirestoreStore implements DataStore {
  readonly kind = "firebase" as const;

  async list<C extends CollectionName>(collection: C, where?: Where<CollectionMap[C]>, opts?: { fields?: string[] }): Promise<CollectionMap[C][]> {
    if (CACHED.has(collection)) {
      const key = `${collection}|${JSON.stringify(where ?? {})}|${(opts?.fields ?? []).join(",")}`;
      const hit = listCache.get(key);
      if (hit && Date.now() - hit.at < CACHE_MS) return ((await hit.rows) as CollectionMap[C][]).map((r) => ({ ...r }));
      const rows = this.listUncached(collection, where, opts);
      listCache.set(key, { at: Date.now(), rows });
      rows.catch(() => listCache.delete(key));
      return (await rows).map((r) => ({ ...r }));
    }
    return this.listUncached(collection, where, opts);
  }

  private async listUncached<C extends CollectionName>(collection: C, where?: Where<CollectionMap[C]>, opts?: { fields?: string[] }) {
    const { queries, memoryFilter } = await plan(collection, where as AnyWhere, (q) => q.get());
    const fields = opts?.fields?.length ? [...new Set(["id", "dealerId", "branchId", ...Object.keys(memoryFilter), ...opts.fields])] : null;
    const snaps = await Promise.all(queries.map((q) => (fields ? q.select(...fields) : q).get()));
    return rowsOf(collection, snaps, memoryFilter);
  }

  async latest<C extends CollectionName>(collection: C, owner: { dealerId: string; branchId: string }, opts: { limit: number; from?: string; to?: string }) {
    let q: Query = db().collection(collectionPath(collection, owner)).orderBy("createdAt", "desc");
    if (opts.from) q = q.where("createdAt", ">=", opts.from);
    if (opts.to) q = q.where("createdAt", "<=", `${opts.to}T23:59:59.999Z`);
    return rowsOf(collection, [await q.limit(opts.limit).get()], {});
  }

  async get<C extends CollectionName>(collection: C, id: string) {
    const ref = refOf(collection, id);
    if (!ref) return null;
    const snap = await ref.get();
    return snap.exists ? (snap.data() as CollectionMap[C]) : null;
  }

  async getMany<C extends CollectionName>(collection: C, ids: string[]) {
    const refs = refsOf(collection, ids);
    const out = new Map<string, CollectionMap[C]>();
    for (let i = 0; i < refs.length; i += 300) {
      const snaps = await db().getAll(...refs.slice(i, i + 300));
      for (const s of snaps) if (s.exists) out.set(s.id, s.data() as CollectionMap[C]);
    }
    return out;
  }

  async create<C extends CollectionName>(collection: C, input: NewRecord<CollectionMap[C]>) {
    const record = newRecord(collection, input);
    // create() fails if the id already exists.
    await refOf(collection, record.id)!.create(record);
    invalidate(collection);
    return record;
  }

  async update<C extends CollectionName>(collection: C, id: string, patch: Partial<Omit<CollectionMap[C], "id" | "createdAt">>) {
    const ref = refOf(collection, id);
    if (!ref) throw new Error(`Record not found in ${collection}`);
    invalidate(collection);
    return db().runTransaction(async (t) => {
      const snap = await t.get(ref);
      if (!snap.exists) throw new Error(`Record not found in ${collection}`);
      const current = snap.data() as Record<string, unknown>;
      checkOwnerUnchanged(collection, current, patch as Record<string, unknown>);
      const updated: Record<string, unknown> = { ...current, ...patch, id, updatedAt: new Date().toISOString() };
      t.set(ref, updated);
      return updated as unknown as CollectionMap[C];
    }).finally(() => invalidate(collection));
  }

  async remove<C extends CollectionName>(collection: C, id: string) {
    const ref = refOf(collection, id);
    if (ref) await ref.delete();
    invalidate(collection);
  }

  /**
   * Firestore transactions require every read before any write, while module
   * code reads and writes in any order. Writes are therefore buffered (and
   * visible to later reads in the same transaction) and applied together at
   * the end. Firestore retries the whole function if the data it read was
   * changed meanwhile, so duplicate checks and running numbers stay correct.
   */
  async transaction<R>(fn: (tx: DataStore) => Promise<R>): Promise<R> {
    const touched = new Set<CollectionName>();
    try {
      return await this.runTx(fn, touched);
    } finally {
      // drop again after the commit, so no read made during the transaction re-caches old data
      for (const c of touched) invalidate(c);
    }
  }

  private runTx<R>(fn: (tx: DataStore) => Promise<R>, touched: Set<CollectionName>): Promise<R> {
    return db().runTransaction(async (t: Transaction) => {
      const buffer = new Map<string, { collection: CollectionName; id: string; record: unknown | null; isNew: boolean }>();
      const key = (c: CollectionName, id: string) => `${c}/${id}`;

      async function readOne<C extends CollectionName>(c: C, id: string): Promise<CollectionMap[C] | null> {
        const buffered = buffer.get(key(c, id));
        if (buffered) return (buffered.record as CollectionMap[C] | null) ?? null;
        const ref = refOf(c, id);
        if (!ref) return null;
        const snap = await t.get(ref);
        return snap.exists ? (snap.data() as CollectionMap[C]) : null;
      }

      const tx: DataStore = {
        kind: "firebase",
        async list(c, where) {
          const { queries, memoryFilter } = await plan(c, where as AnyWhere, (q) => t.get(q));
          const snaps: QuerySnapshot[] = [];
          for (const q of queries) snaps.push(await t.get(q));
          const rows = new Map(rowsOf(c, snaps, memoryFilter).map((r) => [(r as { id: string }).id, r]));
          for (const entry of buffer.values()) {
            if (entry.collection !== c) continue;
            if (entry.record === null || !matchesWhere(entry.record, where as AnyWhere)) rows.delete(entry.id);
            else rows.set(entry.id, entry.record as never);
          }
          return [...rows.values()] as never;
        },
        latest: (c, owner, opts) => this.latest(c, owner, opts),
        get: (c, id) => readOne(c, id) as never,
        async getMany(c, ids) {
          const out = new Map<string, never>();
          const unread: string[] = [];
          for (const id of new Set(ids)) {
            const buffered = buffer.get(key(c, id));
            if (buffered) {
              if (buffered.record) out.set(id, buffered.record as never);
            } else unread.push(id);
          }
          const refs = refsOf(c, unread);
          if (refs.length) {
            const snaps = await t.getAll(...refs);
            for (const s of snaps) if (s.exists) out.set(s.id, s.data() as never);
          }
          return out as never;
        },
        async create(c, input) {
          const record = newRecord(c, input as never) as { id: string };
          if (await readOne(c, record.id)) throw new Error(`Duplicate id in ${c}`);
          buffer.set(key(c, record.id), { collection: c, id: record.id, record, isNew: true });
          return record as never;
        },
        async update(c, id, patch) {
          const current = await readOne(c, id);
          if (!current) throw new Error(`Record not found in ${c}`);
          checkOwnerUnchanged(c, current as unknown as Record<string, unknown>, patch as Record<string, unknown>);
          const updated = { ...current, ...patch, id, updatedAt: new Date().toISOString() };
          const prev = buffer.get(key(c, id));
          buffer.set(key(c, id), { collection: c, id, record: updated, isNew: prev?.isNew ?? false });
          return updated as never;
        },
        async remove(c, id) {
          buffer.set(key(c, id), { collection: c, id, record: null, isNew: false });
        },
        // Nested transactions join the current one.
        transaction: (inner) => inner(tx),
      };

      const result = await fn(tx);
      for (const entry of buffer.values()) {
        touched.add(entry.collection);
        invalidate(entry.collection);
        const ref = refOf(entry.collection, entry.id);
        if (!ref) continue;
        if (entry.record === null) t.delete(ref);
        else if (entry.isNew) t.create(ref, entry.record as Record<string, unknown>);
        else t.set(ref, entry.record as Record<string, unknown>);
      }
      return result;
    }) as Promise<R>;
  }
}

export function createFirestoreStore(): DataStore {
  return new FirestoreStore();
}

/** Used by scripts/health checks: confirms the credentials can reach Firestore. */
export async function pingFirestore(): Promise<void> {
  await db().collection("superAdmins").limit(1).get();
}
