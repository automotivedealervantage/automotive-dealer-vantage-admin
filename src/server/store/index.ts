import "server-only";
import { createLocalStore } from "./local";
import { seedDemoData } from "./seed";
import type { DataStore } from "./types";

declare global {
  var __advStore: DataStore | undefined;
}

function createStore(): DataStore {
  const kind = (process.env.DATA_STORE ?? "local").toLowerCase();
  if (kind === "firebase") {
    // The Firestore adapter is added when the Firebase project credentials
    // are provided. Failing loudly is safer than silently using demo data.
    throw new Error("DATA_STORE=firebase is not configured yet. Use DATA_STORE=local until Firebase is connected.");
  }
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
