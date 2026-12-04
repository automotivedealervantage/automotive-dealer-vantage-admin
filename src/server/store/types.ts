import type { CollectionMap, CollectionName } from "@/lib/types";

/** Equality filters on top-level fields. Maps directly to Firestore `where(field, "==", value)`. */
export type Where<T> = Partial<{ [K in keyof T]: T[K] }>;

export type NewRecord<T> = Omit<T, "id" | "createdAt" | "updatedAt"> & { id?: string };

/**
 * Storage contract used by every module. The local JSON implementation is
 * for development/demo; a Firestore implementation will satisfy the same
 * contract so no module code changes when Firebase is connected.
 */
export interface DataStore {
  readonly kind: "local" | "firebase";
  list<C extends CollectionName>(collection: C, where?: Where<CollectionMap[C]>): Promise<CollectionMap[C][]>;
  get<C extends CollectionName>(collection: C, id: string): Promise<CollectionMap[C] | null>;
  create<C extends CollectionName>(collection: C, data: NewRecord<CollectionMap[C]>): Promise<CollectionMap[C]>;
  update<C extends CollectionName>(
    collection: C,
    id: string,
    patch: Partial<Omit<CollectionMap[C], "id" | "createdAt">>,
  ): Promise<CollectionMap[C]>;
  remove<C extends CollectionName>(collection: C, id: string): Promise<void>;
  /** Run several writes as one unit. Local store: serialized; Firestore: transaction. */
  transaction<R>(fn: (tx: DataStore) => Promise<R>): Promise<R>;
}
