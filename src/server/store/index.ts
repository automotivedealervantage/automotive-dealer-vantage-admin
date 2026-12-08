import "server-only";
import { createFirestoreStore } from "./firestore";
import type { DataStore } from "./types";

declare global {
  var __advStore: DataStore | undefined;
}

/** Single Cloud Firestore store per server process. There is no demo or pre-built data. */
export function getStore(): DataStore {
  if (!globalThis.__advStore) globalThis.__advStore = createFirestoreStore();
  return globalThis.__advStore;
}

export type { DataStore } from "./types";
