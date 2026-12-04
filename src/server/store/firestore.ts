import "server-only";
import { randomUUID } from "node:crypto";
import { cert, getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type DocumentReference, type Firestore, type Query } from "firebase-admin/firestore";
import type { CollectionMap, CollectionName } from "@/lib/types";
import type { DataStore, NewRecord, Where } from "./types";

/**
 * Firestore implementation of the DataStore contract (DATA_STORE=firebase).
 *
 * Runs only on the server with a service account (Firebase Admin SDK), so
 * browsers never talk to Firestore directly; Firestore security rules should
 * deny all client access. Each record is one document whose id equals the
 * record's `id` field.
 */

const APP_NAME = "adv-dms";

function firebaseApp(): App {
  if (getApps().some((a) => a.name === APP_NAME)) return getApp(APP_NAME);
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  // Env files and Vercel store the key with literal "\n"; restore real newlines.
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error("DATA_STORE=firebase needs FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.");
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

function applyWhere<T>(query: Query, where?: Where<T>): Query {
  let q = query;
  if (!where) return q;
  for (const [field, value] of Object.entries(where)) {
    if (value !== undefined) q = q.where(field, "==", value);
  }
  return q;
}

function matchesWhere<T>(row: T, where?: Where<T>): boolean {
  if (!where) return true;
  return (Object.keys(where) as (keyof T)[]).every((k) => where[k] === undefined || row[k] === where[k]);
}

function newRecord<C extends CollectionName>(input: NewRecord<CollectionMap[C]>): CollectionMap[C] {
  const now = new Date().toISOString();
  return { ...input, id: input.id ?? randomUUID(), createdAt: now, updatedAt: now } as CollectionMap[C];
}

class FirestoreStore implements DataStore {
  readonly kind = "firebase" as const;

  private ref(collection: CollectionName, id: string): DocumentReference {
    return db().collection(collection).doc(id);
  }

  async list<C extends CollectionName>(collection: C, where?: Where<CollectionMap[C]>) {
    const snap = await applyWhere(db().collection(collection), where).get();
    return snap.docs.map((d) => d.data() as CollectionMap[C]);
  }

  async get<C extends CollectionName>(collection: C, id: string) {
    if (!id) return null;
    const snap = await this.ref(collection, id).get();
    return snap.exists ? (snap.data() as CollectionMap[C]) : null;
  }

  async create<C extends CollectionName>(collection: C, input: NewRecord<CollectionMap[C]>) {
    const record = newRecord<C>(input);
    // create() fails if the id already exists (same as the local store).
    await this.ref(collection, record.id).create(record);
    return record;
  }

  async update<C extends CollectionName>(collection: C, id: string, patch: Partial<Omit<CollectionMap[C], "id" | "createdAt">>) {
    const ref = this.ref(collection, id);
    return db().runTransaction(async (t) => {
      const snap = await t.get(ref);
      if (!snap.exists) throw new Error(`Record not found in ${collection}`);
      const updated = { ...(snap.data() as CollectionMap[C]), ...patch, id, updatedAt: new Date().toISOString() } as CollectionMap[C];
      t.set(ref, updated);
      return updated;
    });
  }

  async remove<C extends CollectionName>(collection: C, id: string) {
    await this.ref(collection, id).delete();
  }

  /**
   * Firestore transactions require every read before any write, while module
   * code reads and writes in any order. Writes are therefore buffered (and
   * visible to later reads in the same transaction) and applied together at
   * the end. Firestore retries the whole function if the data it read was
   * changed by someone else meanwhile, so duplicate checks and running
   * numbers stay correct across servers.
   */
  transaction<R>(fn: (tx: DataStore) => Promise<R>): Promise<R> {
    return db().runTransaction(async (t) => {
      const buffer = new Map<string, { collection: CollectionName; id: string; record: unknown | null; isNew: boolean }>();
      const key = (c: CollectionName, id: string) => `${c}/${id}`;
      const refOf = (c: CollectionName, id: string) => this.ref(c, id);

      async function readOne<C extends CollectionName>(c: C, id: string): Promise<CollectionMap[C] | null> {
        const buffered = buffer.get(key(c, id));
        if (buffered) return (buffered.record as CollectionMap[C] | null) ?? null;
        if (!id) return null;
        const snap = await t.get(refOf(c, id));
        return snap.exists ? (snap.data() as CollectionMap[C]) : null;
      }

      const tx: DataStore = {
        kind: "firebase",
        async list(c, where) {
          const snap = await t.get(applyWhere(db().collection(c), where));
          const rows = new Map(snap.docs.map((d) => [d.id, d.data()]));
          for (const entry of buffer.values()) {
            if (entry.collection !== c) continue;
            if (entry.record === null || !matchesWhere(entry.record, where as Where<unknown>)) rows.delete(entry.id);
            else rows.set(entry.id, entry.record as never);
          }
          return [...rows.values()] as never;
        },
        get: (c, id) => readOne(c, id) as never,
        async create(c, input) {
          const record = newRecord(input as never) as { id: string };
          const existing = await readOne(c, record.id);
          if (existing) throw new Error(`Duplicate id in ${c}`);
          buffer.set(key(c, record.id), { collection: c, id: record.id, record, isNew: true });
          return record as never;
        },
        async update(c, id, patch) {
          const current = await readOne(c, id);
          if (!current) throw new Error(`Record not found in ${c}`);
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
        const ref = refOf(entry.collection, entry.id);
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
