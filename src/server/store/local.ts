import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CollectionMap, CollectionName } from "@/lib/types";
import type { DataStore, NewRecord, Where } from "./types";

type Data = { [C in CollectionName]: CollectionMap[C][] };

const COLLECTIONS: CollectionName[] = [
  "dealers",
  "branches",
  "superAdmins",
  "loginGuards",
  "passwordResets",
  "customerTypes",
  "vehicles",
  "claims",
  "otherClaims",
  "accidentClaims",
  "tat",
  "serviceVehicles",
  "serviceEntries",
  "serviceCalls",
  "creditBills",
  "motorChassis",
  "supportTickets",
  "ticketActivity",
  "emailSettings",
  "emailLogs",
  "auditLogs",
];

function emptyData(): Data {
  return Object.fromEntries(COLLECTIONS.map((c) => [c, []])) as unknown as Data;
}

/** On Vercel only /tmp is writable; data there is temporary (demo only). */
export function localDataDir(): string {
  return process.env.VERCEL ? "/tmp/adv-dms" : path.join(process.cwd(), ".data");
}

function matches<T>(row: T, where?: Where<T>): boolean {
  if (!where) return true;
  for (const key of Object.keys(where) as (keyof T)[]) {
    if (row[key] !== where[key]) return false;
  }
  return true;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

class LocalStore implements DataStore {
  readonly kind = "local" as const;
  private data: Data | null = null;
  private loading: Promise<Data> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private txChain: Promise<unknown> = Promise.resolve();
  private readonly file = path.join(localDataDir(), "store.json");

  /** Hook so the seed can run once when the store is created for the first time. */
  onEmpty: ((store: DataStore) => Promise<void>) | null = null;

  private async load(): Promise<Data> {
    if (this.data) return this.data;
    if (!this.loading) {
      this.loading = (async () => {
        let seeded = false;
        try {
          const raw = await readFile(this.file, "utf8");
          const parsed = JSON.parse(raw) as Partial<Data>;
          this.data = { ...emptyData(), ...parsed } as Data;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
          this.data = emptyData();
          seeded = true;
        }
        if (seeded && this.onEmpty) {
          await this.onEmpty(this);
          await this.persist();
        }
        return this.data;
      })();
    }
    return this.loading;
  }

  private persist(): Promise<void> {
    this.writeChain = this.writeChain.then(async () => {
      if (!this.data) return;
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(this.data), "utf8");
      await rename(tmp, this.file);
    });
    return this.writeChain;
  }

  async list<C extends CollectionName>(collection: C, where?: Where<CollectionMap[C]>) {
    const data = await this.load();
    return clone((data[collection] as CollectionMap[C][]).filter((r) => matches(r, where)));
  }

  async get<C extends CollectionName>(collection: C, id: string) {
    const data = await this.load();
    const row = (data[collection] as CollectionMap[C][]).find((r) => r.id === id);
    return row ? clone(row) : null;
  }

  async create<C extends CollectionName>(collection: C, input: NewRecord<CollectionMap[C]>) {
    const data = await this.load();
    const now = new Date().toISOString();
    const record = { ...input, id: input.id ?? randomUUID(), createdAt: now, updatedAt: now } as CollectionMap[C];
    const rows = data[collection] as CollectionMap[C][];
    if (rows.some((r) => r.id === record.id)) throw new Error(`Duplicate id in ${collection}`);
    rows.push(clone(record));
    await this.persist();
    return clone(record);
  }

  async update<C extends CollectionName>(
    collection: C,
    id: string,
    patch: Partial<Omit<CollectionMap[C], "id" | "createdAt">>,
  ) {
    const data = await this.load();
    const rows = data[collection] as CollectionMap[C][];
    const index = rows.findIndex((r) => r.id === id);
    if (index === -1) throw new Error(`Record not found in ${collection}`);
    const updated = { ...rows[index], ...clone(patch), id, updatedAt: new Date().toISOString() } as CollectionMap[C];
    rows[index] = updated;
    await this.persist();
    return clone(updated);
  }

  async remove<C extends CollectionName>(collection: C, id: string) {
    const data = await this.load();
    const rows = data[collection] as CollectionMap[C][];
    const index = rows.findIndex((r) => r.id === id);
    if (index !== -1) {
      rows.splice(index, 1);
      await this.persist();
    }
  }

  /**
   * Serializes transactions so read-check-write sequences (duplicate checks,
   * running numbers) cannot interleave. On failure the in-memory data is
   * restored from the last snapshot.
   */
  transaction<R>(fn: (tx: DataStore) => Promise<R>): Promise<R> {
    const run = this.txChain.then(async () => {
      const data = await this.load();
      const snapshot = clone(data);
      // Nested transactions run inside the current one instead of queueing
      // behind it (which would deadlock).
      const tx: DataStore = {
        kind: "local",
        list: (c, w) => this.list(c, w),
        get: (c, id) => this.get(c, id),
        create: (c, d) => this.create(c, d),
        update: (c, id, p) => this.update(c, id, p),
        remove: (c, id) => this.remove(c, id),
        transaction: (inner) => inner(tx),
      };
      try {
        return await fn(tx);
      } catch (err) {
        this.data = snapshot;
        await this.persist();
        throw err;
      }
    });
    this.txChain = run.catch(() => undefined);
    return run;
  }
}

export function createLocalStore(): LocalStore {
  return new LocalStore();
}
