// Persistent cache for remote image blobs, backed by IndexedDB. Images supplied as
// data URIs are not duplicated here because they are already part of their metadata.
import { MAX_REMOTE_IMAGE_BYTES } from "./limits";

export const IMAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
export const IMAGE_CACHE_MAX_ENTRY_BYTES = MAX_REMOTE_IMAGE_BYTES;

const IMAGE_CACHE_DB = "adicity.images";
const META_STORE = "meta";
const BLOB_STORE = "blobs";

export interface ImageCacheEntry {
  source: string;
  bytes: number;
  fetchedAt: number;
}

export interface ImageCacheStats {
  bytes: number;
  entries: number;
}

interface ImageBlobRecord {
  source: string;
  blob: Blob;
}

let databasePromise: Promise<IDBDatabase> | null = null;

function isImageCacheEntry(value: unknown): value is ImageCacheEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<ImageCacheEntry>;
  return typeof entry.source === "string" && Number.isFinite(entry.bytes) && Number.isFinite(entry.fetchedAt);
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Image cache request failed"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Image cache transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Image cache transaction aborted"));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Image cache storage is unavailable"));
      return;
    }
    const request = indexedDB.open(IMAGE_CACHE_DB, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(META_STORE)) {
        database.createObjectStore(META_STORE, { keyPath: "source" });
      }
      if (!database.objectStoreNames.contains(BLOB_STORE)) {
        database.createObjectStore(BLOB_STORE, { keyPath: "source" });
      }
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to open image cache"));
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
  });
  databasePromise.catch(() => {
    databasePromise = null;
  });
  return databasePromise;
}

export function planImageCacheEvictions(
  entries: ImageCacheEntry[],
  incomingSource: string,
  incomingBytes: number,
  maxBytes = IMAGE_CACHE_MAX_BYTES
): string[] {
  const others = entries
    .filter((entry) => entry.source !== incomingSource && entry.bytes > 0)
    .map((entry) => ({ ...entry }))
    .sort((left, right) => left.fetchedAt - right.fetchedAt || left.source.localeCompare(right.source));
  let projected = others.reduce((sum, entry) => sum + entry.bytes, 0) + Math.max(0, incomingBytes);
  if (projected <= maxBytes) return [];
  const evicted: string[] = [];
  for (const entry of others) {
    if (projected <= maxBytes) break;
    evicted.push(entry.source);
    projected -= entry.bytes;
  }
  return evicted;
}

export async function getImageBlob(source: string): Promise<Blob | null> {
  const key = String(source ?? "").trim();
  if (!key) return null;
  const database = await openDatabase();
  const transaction = database.transaction(BLOB_STORE, "readonly");
  const request = transaction.objectStore(BLOB_STORE).get(key);
  const done = transactionDone(transaction);
  const record = await requestResult<ImageBlobRecord | undefined>(request);
  await done;
  return record && record.blob instanceof Blob && record.blob.size > 0 ? record.blob : null;
}

export async function storeImageBlob(source: string, blob: Blob): Promise<void> {
  const key = String(source ?? "").trim();
  if (!key || !(blob instanceof Blob)) return;
  const bytes = blob.size;
  if (
    !Number.isFinite(bytes) ||
    bytes <= 0 ||
    bytes > IMAGE_CACHE_MAX_ENTRY_BYTES ||
    bytes > IMAGE_CACHE_MAX_BYTES
  ) {
    return;
  }
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction([META_STORE, BLOB_STORE], "readwrite");
    const meta = transaction.objectStore(META_STORE);
    const blobs = transaction.objectStore(BLOB_STORE);
    const request = meta.getAll();
    request.onsuccess = () => {
      const records = Array.isArray(request.result) ? request.result.filter(isImageCacheEntry) : [];
      const evictions = planImageCacheEvictions(records, key, bytes);
      for (const evicted of evictions) {
        meta.delete(evicted);
        blobs.delete(evicted);
      }
      meta.put({ source: key, bytes, fetchedAt: Date.now() } satisfies ImageCacheEntry);
      blobs.put({ source: key, blob } satisfies ImageBlobRecord);
    };
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Image cache write failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Image cache write aborted"));
  });
}

export async function deleteImages(sources: string[]): Promise<void> {
  const keys = [...new Set(sources.map((source) => String(source ?? "").trim()).filter(Boolean))];
  if (!keys.length) return;
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction([META_STORE, BLOB_STORE], "readwrite");
    const meta = transaction.objectStore(META_STORE);
    const blobs = transaction.objectStore(BLOB_STORE);
    for (const key of keys) {
      meta.delete(key);
      blobs.delete(key);
    }
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Image cache removal failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Image cache removal aborted"));
  });
}

export async function clearImageStore(): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction([META_STORE, BLOB_STORE], "readwrite");
    transaction.objectStore(META_STORE).clear();
    transaction.objectStore(BLOB_STORE).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to clear image cache"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Image cache clear aborted"));
  });
}

export async function getImageStoreStats(): Promise<ImageCacheStats> {
  const database = await openDatabase();
  const transaction = database.transaction(META_STORE, "readonly");
  const request = transaction.objectStore(META_STORE).getAll();
  const done = transactionDone(transaction);
  const records = await requestResult<unknown[]>(request);
  await done;
  let bytes = 0;
  let entries = 0;
  for (const record of records) {
    if (!isImageCacheEntry(record) || record.bytes <= 0) continue;
    bytes += record.bytes;
    entries += 1;
  }
  return { bytes, entries };
}
