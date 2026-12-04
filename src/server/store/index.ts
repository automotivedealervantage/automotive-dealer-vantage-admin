import "server-only";
import { createFirestoreStore } from "./firestore";
import { createLocalStore } from "./local";
import { seedDemoData } from "./seed";
import type { DataStore } from "./types";

declare global {
  var __advStore: DataStore | undefined;
}

function createStore(): DataStore {
  const kind = (process.env.DATA_STORE ?? "local").toLowerCase();
  // Firebase: real data, never seeded with demo records. Dealers, branches
  // and their logins are created by Super Admin.
  if (kind === "firebase") return createFirestoreStore();
  if (kind !== "local") throw new Error(`Unknown DATA_STORE "${kind}". Use "local" or "firebase".`);
  const store = createLocalStore();
  store.onEmpty = seedDemoData;
  return store;
}

/** Single store instance per server process. */
export function getStore(): DataStore {
  if (!globalThis.__advStore) globalThis.__advStore = createStore();
  return globalThis.__advStore;
}

export function isDemoStore(): boolean {
  return getStore().kind === "local";
}

export type { DataStore } from "./types";
