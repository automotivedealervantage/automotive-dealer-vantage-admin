import type { CollectionMap, CollectionName } from "@/lib/types";

/** Equality filters on top-level fields. Maps directly to Firestore `where(field, "==", value)`. */
export type Where<T> = Partial<{ [K in keyof T]: T[K] }>;

export type NewRecord<T> = Omit<T, "id" | "createdAt" | "updatedAt"> & { id?: string };

/**
 * Storage contract used by every module, implemented by Cloud Firestore
 * (./firestore.ts). Records are stored in the dealer > branch hierarchy
 * described in ./paths.ts.
 */
export interface DataStore {
  readonly kind: "firebase";
  /** `fields`: read only these fields (plus id / owner fields), for large documents. Ignored inside transactions. */
  list<C extends CollectionName>(collection: C, where?: Where<CollectionMap[C]>, opts?: { fields?: (keyof CollectionMap[C] & string)[] }): Promise<CollectionMap[C][]>;
  /**
   * Newest records (by createdAt) of one folder: a branch, a dealer's own level, or the root
   * when both are "". Reads at most `limit` documents. `from` / `to` are dates (YYYY-MM-DD).
   */
  latest<C extends CollectionName>(collection: C, owner: { dealerId: string; branchId: string }, opts: { limit: number; from?: string; to?: string }): Promise<CollectionMap[C][]>;
  get<C extends CollectionName>(collection: C, id: string): Promise<CollectionMap[C] | null>;
  /** Several records by id in one round trip (missing or invalid ids are left out). */
  getMany<C extends CollectionName>(collection: C, ids: string[]): Promise<Map<string, CollectionMap[C]>>;
  create<C extends CollectionName>(collection: C, data: NewRecord<CollectionMap[C]>): Promise<CollectionMap[C]>;
  update<C extends CollectionName>(
    collection: C,
    id: string,
    patch: Partial<Omit<CollectionMap[C], "id" | "createdAt">>,
  ): Promise<CollectionMap[C]>;
  remove<C extends CollectionName>(collection: C, id: string): Promise<void>;
  /** Run several writes as one unit. Firestore transaction; writes are applied together at the end. */
  transaction<R>(fn: (tx: DataStore) => Promise<R>): Promise<R>;
}
