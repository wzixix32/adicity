import type { Network } from "./wallet";

// Persistent cache of contract code and related Clarity VFS files used by
// local simulation. It does not store simulation results.
// The database name is retained for compatibility with existing cached data.
export const CLARITY_CACHE_DB = "adicity.simulation";
export const CLARITY_CACHE_MAX_BYTES = 8 * 1024 * 1024;

const META_STORE = "meta";
const FILE_STORE = "files";
const SOURCE_STORE = "sources";
const REMOTE_CACHE_MARKER = "/.cache/datastore/";
const TIP_SUFFIX = /_([0-9a-f]{64})\.json$/i;
const SOURCE_SUFFIX = /_contract-src_[0-9a-f]{64}\.json$/i;

type CacheFileRecord = {
  key: string;
  namespace: string;
  path: string;
  content: string;
  bytes: number;
  cachedAt: number;
  lastUsedAt: number;
};

type CacheSourceRecord = {
  key: string;
  namespace: string;
  basePath: string;
  content: string;
  bytes: number;
  cachedAt: number;
  lastUsedAt: number;
};

type MetaRecord = { key: string; value: string };

export type ClarityCacheStats = { bytes: number; entries: number; files: number; sources: number };

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Cache request failed"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Cache transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Cache transaction aborted"));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    const request = indexedDB.open(CLARITY_CACHE_DB);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILE_STORE)) {
        const store = db.createObjectStore(FILE_STORE, { keyPath: "key" });
        store.createIndex("namespace", "namespace", { unique: false });
      }
      if (!db.objectStoreNames.contains(SOURCE_STORE)) {
        const store = db.createObjectStore(SOURCE_STORE, { keyPath: "key" });
        store.createIndex("namespace", "namespace", { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to open cache"));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function newGeneration(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random()}`;
  }
}

async function readGeneration(db: IDBDatabase): Promise<string | undefined> {
  const transaction = db.transaction([META_STORE], "readonly");
  const store = transaction.objectStore(META_STORE);
  const record = await requestResult<MetaRecord | undefined>(store.get("generation"));
  return record?.value;
}

async function resetCache(db: IDBDatabase): Promise<string> {
  const generation = newGeneration();
  const transaction = db.transaction([META_STORE, FILE_STORE, SOURCE_STORE], "readwrite");
  const files = transaction.objectStore(FILE_STORE);
  const sources = transaction.objectStore(SOURCE_STORE);
  const meta = transaction.objectStore(META_STORE);
  files.clear();
  sources.clear();
  meta.put({ key: "generation", value: generation } satisfies MetaRecord);
  await transactionDone(transaction);
  return generation;
}

async function ensureGeneration(db: IDBDatabase): Promise<string> {
  const generation = await readGeneration(db);
  if (generation) return generation;
  const next = newGeneration();
  const transaction = db.transaction([META_STORE], "readwrite");
  transaction.objectStore(META_STORE).put({ key: "generation", value: next } satisfies MetaRecord);
  await transactionDone(transaction);
  return next;
}

async function getAllRecords<T>(db: IDBDatabase, storeName: string, namespace?: string): Promise<T[]> {
  const transaction = db.transaction([storeName], "readonly");
  const store = transaction.objectStore(storeName);
  const request = namespace === undefined ? store.getAll() : store.index("namespace").getAll(namespace);
  const done = transactionDone(transaction);
  const records = await requestResult<T[]>(request);
  await done;
  return records;
}

export function clarityCacheNamespace(network: Network, apiUrl: string): string {
  return `${network}|${String(apiUrl || "").replace(/\/+$/, "")}`;
}

function cacheFilePathTip(path: string): string | null {
  return path.match(TIP_SUFFIX)?.[1] ?? null;
}

function sourceBasePath(path: string): string | null {
  if (!SOURCE_SUFFIX.test(path)) return null;
  return path.replace(TIP_SUFFIX, "");
}

function isRemoteCachePath(path: string): boolean {
  return path.includes(REMOTE_CACHE_MARKER) && path.endsWith(".json");
}

function contentToString(content: ArrayLike<number> | string | null | undefined): string {
  if (typeof content === "string") return content;
  if (!content) return "";
  const bytes = content instanceof Uint8Array ? content : Uint8Array.from(content);
  let text = "";
  for (let index = 0; index < bytes.length; index += 8192) {
    text += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return text;
}

function fileRecordKey(namespace: string, path: string): string {
  return `${namespace}\u0000${path}`;
}

function sourceRecordKey(namespace: string, basePath: string): string {
  return `${namespace}\u0000${basePath}`;
}

export class ClarityVfsCache {
  private readonly files = new Map<string, CacheFileRecord>();
  private readonly sources = new Map<string, CacheSourceRecord>();
  private readonly ephemeralFiles = new Map<string, string>();
  private readonly dirtyFiles = new Set<string>();
  private readonly dirtySources = new Set<string>();

  constructor(
    private readonly db: IDBDatabase,
    private readonly namespace: string,
    private readonly generation: string,
    files: CacheFileRecord[],
    sources: CacheSourceRecord[]
  ) {
    for (const record of files) this.files.set(record.path, record);
    for (const record of sources) this.sources.set(record.basePath, record);
  }

  get vfs(): (action: string, data: unknown) => unknown {
    return (action, data) => this.handleVfs(action, data);
  }

  private read(path: string): string | null {
    const sourceBase = sourceBasePath(path);
    if (isRemoteCachePath(path)) {
      const file = this.files.get(path);
      if (file) {
        file.lastUsedAt = Date.now();
        this.dirtyFiles.add(file.key);
        return file.content;
      }
      if (sourceBase) {
        const source = this.sources.get(sourceBase);
        if (source) {
          source.lastUsedAt = Date.now();
          this.dirtySources.add(source.key);
          return source.content;
        }
      }
      return null;
    }
    return this.ephemeralFiles.get(path) ?? null;
  }

  private exists(path: string): boolean {
    const sourceBase = sourceBasePath(path);
    if (isRemoteCachePath(path)) {
      if (this.files.has(path)) return true;
      return Boolean(sourceBase && this.sources.has(sourceBase));
    }
    return this.ephemeralFiles.has(path);
  }

  private write(path: string, content: string): void {
    if (!isRemoteCachePath(path)) {
      this.ephemeralFiles.set(path, content);
      return;
    }
    const sourceBase = sourceBasePath(path);
    const tip = cacheFilePathTip(path);
    if (sourceBase) {
      const key = sourceRecordKey(this.namespace, sourceBase);
      const now = Date.now();
      const existing = this.sources.get(sourceBase);
      this.sources.set(sourceBase, {
        key,
        namespace: this.namespace,
        basePath: sourceBase,
        content,
        bytes: content.length,
        cachedAt: existing?.cachedAt ?? now,
        lastUsedAt: now,
      });
      this.dirtySources.add(key);
      return;
    }
    if (!tip) return;
    const key = fileRecordKey(this.namespace, path);
    const now = Date.now();
    const existing = this.files.get(path);
    this.files.set(path, {
      key,
      namespace: this.namespace,
      path,
      content,
      bytes: content.length,
      cachedAt: existing?.cachedAt ?? now,
      lastUsedAt: now,
    });
    this.dirtyFiles.add(key);
  }

  private handleVfs(action: string, data: unknown): unknown {
    if (action === "vfs/exists") {
      const path = (data as { path?: unknown })?.path;
      if (typeof path !== "string") throw new Error("invalid read event");
      return this.exists(path);
    }
    if (action === "vfs/readFile") {
      const path = (data as { path?: unknown })?.path;
      if (typeof path !== "string") throw new Error("invalid read event");
      return this.read(path);
    }
    if (action === "vfs/readFiles") {
      const paths = (data as { paths?: unknown })?.paths;
      if (!Array.isArray(paths) || !paths.every((path) => typeof path === "string")) throw new Error("invalid read event");
      const found: Record<string, string> = {};
      for (const path of paths) {
        const content = this.read(path);
        if (content !== null) found[path] = content;
      }
      return found;
    }
    if (action === "vfs/writeFile") {
      const event = data as { path?: unknown; content?: ArrayLike<number> | string | null };
      if (
        typeof event?.path !== "string" ||
        (!Array.isArray(event.content) && !(event.content instanceof Uint8Array) && typeof event.content !== "string")
      ) {
        throw new Error("invalid write event");
      }
      this.write(event.path, contentToString(event.content));
      return undefined;
    }
    throw new Error("invalid vfs action");
  }

  async flush(): Promise<void> {
    try {
      if ((await readGeneration(this.db)) !== this.generation) return;
      const putFiles = [...this.files.values()].filter((record) => this.dirtyFiles.has(record.key));
      const putSources = [...this.sources.values()].filter((record) => this.dirtySources.has(record.key));
      if (putFiles.length || putSources.length) {
        const transaction = this.db.transaction([FILE_STORE, SOURCE_STORE], "readwrite");
        const files = transaction.objectStore(FILE_STORE);
        const sources = transaction.objectStore(SOURCE_STORE);
        for (const record of putFiles) files.put(record);
        for (const record of putSources) sources.put(record);
        await transactionDone(transaction);
      }
      this.dirtyFiles.clear();
      this.dirtySources.clear();
      await enforceCacheLimits(this.db, this.generation);
    } catch {
      // Cache failures must not affect the simulation result.
    }
  }
}

async function enforceCacheLimits(db: IDBDatabase, generation: string): Promise<void> {
  if ((await readGeneration(db)) !== generation) return;
  const files = await getAllRecords<CacheFileRecord>(db, FILE_STORE);
  const sources = await getAllRecords<CacheSourceRecord>(db, SOURCE_STORE);
  const all = [
    ...files.map((record) => ({ store: FILE_STORE, key: record.key, bytes: record.bytes, lastUsedAt: record.lastUsedAt })),
    ...sources.map((record) => ({ store: SOURCE_STORE, key: record.key, bytes: record.bytes, lastUsedAt: record.lastUsedAt })),
  ];
  let total = all.reduce((sum, record) => sum + record.bytes, 0);
  const evict = [...all].sort((left, right) => left.lastUsedAt - right.lastUsedAt);
  const evictFiles: string[] = [];
  const evictSources: string[] = [];
  while (total > CLARITY_CACHE_MAX_BYTES && evict.length) {
    const record = evict.shift()!;
    total -= record.bytes;
    if (record.store === FILE_STORE) evictFiles.push(record.key);
    else evictSources.push(record.key);
  }
  if (!evictFiles.length && !evictSources.length) return;
  const transaction = db.transaction([FILE_STORE, SOURCE_STORE], "readwrite");
  const filesStore = transaction.objectStore(FILE_STORE);
  const sourcesStore = transaction.objectStore(SOURCE_STORE);
  for (const key of evictFiles) filesStore.delete(key);
  for (const key of evictSources) sourcesStore.delete(key);
  await transactionDone(transaction);
}

export async function loadClarityCache(network: Network, apiUrl: string): Promise<ClarityVfsCache> {
  const db = await openDatabase();
  const generation = await ensureGeneration(db);
  const namespace = clarityCacheNamespace(network, apiUrl);
  const [files, sources] = await Promise.all([
    getAllRecords<CacheFileRecord>(db, FILE_STORE, namespace),
    getAllRecords<CacheSourceRecord>(db, SOURCE_STORE, namespace),
  ]);
  return new ClarityVfsCache(db, namespace, generation, files, sources);
}

export async function getClarityCacheStats(): Promise<ClarityCacheStats> {
  const db = await openDatabase();
  try {
    await ensureGeneration(db);
    const [files, sources] = await Promise.all([
      getAllRecords<CacheFileRecord>(db, FILE_STORE),
      getAllRecords<CacheSourceRecord>(db, SOURCE_STORE),
    ]);
    return {
      bytes: files.reduce((sum, record) => sum + record.bytes, 0) + sources.reduce((sum, record) => sum + record.bytes, 0),
      entries: files.length + sources.length,
      files: files.length,
      sources: sources.length,
    };
  } finally {
    db.close();
  }
}

export async function clearClarityCache(): Promise<void> {
  const db = await openDatabase();
  try {
    await ensureGeneration(db);
    await resetCache(db);
  } finally {
    db.close();
  }
}
