
export const TOKEN_METADATA_CACHE_PREFIX = "adicity.metacache.";
export const TOKEN_INFO_CACHE_PREFIX = "adicity.tokeninfo.";
export const NFT_METADATA_CACHE_PREFIX = "adicity.nftmetacache.";
export const METADATA_CACHE_MAX_BYTES = 2 * 1024 * 1024;

const CACHE_PREFIXES = [TOKEN_METADATA_CACHE_PREFIX, TOKEN_INFO_CACHE_PREFIX, NFT_METADATA_CACHE_PREFIX];

function isMetadataCacheKey(key: string): boolean {
  return CACHE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function metadataCacheBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? 0 : new TextEncoder().encode(json).byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function cacheTimestamp(value: unknown): number {
  if (!value || typeof value !== "object" || !("fetchedAt" in value)) return 0;
  const timestamp = (value as { fetchedAt?: unknown }).fetchedAt;
  return typeof timestamp === "number" && Number.isFinite(timestamp) ? timestamp : 0;
}

export async function readCachedValue<T>(key: string): Promise<T | undefined> {
  try {
    const stored = (await browser.storage.local.get(key)) as Record<string, T>;
    return stored[key];
  } catch {
    return undefined;
  }
}

// Evicts the least recently fetched entries when the shared metadata cache budget is exceeded.
// Timestamps are deliberately not used as a TTL; entries only leave when storage is needed.
export async function writeCachedValue(
  key: string,
  value: unknown,
  maxBytes = METADATA_CACHE_MAX_BYTES
): Promise<void> {
  const newBytes = metadataCacheBytes(value);
  if (!Number.isFinite(newBytes) || newBytes > maxBytes) return;

  const stored = ((await browser.storage.local.get(null)) as Record<string, unknown>) || {};
  const entries: Array<{ key: string; bytes: number; fetchedAt: number }> = [];
  let existingBytes = 0;
  for (const [storedKey, storedValue] of Object.entries(stored)) {
    if (storedKey === key || !isMetadataCacheKey(storedKey)) continue;
    const bytes = metadataCacheBytes(storedValue);
    if (!Number.isFinite(bytes)) continue;
    existingBytes += bytes;
    entries.push({ key: storedKey, bytes, fetchedAt: cacheTimestamp(storedValue) });
  }

  entries.sort((a, b) => a.fetchedAt - b.fetchedAt);
  const evict: string[] = [];
  let projectedBytes = existingBytes + newBytes;
  for (const entry of entries) {
    if (projectedBytes <= maxBytes) break;
    evict.push(entry.key);
    projectedBytes -= entry.bytes;
  }
  if (projectedBytes > maxBytes) return;

  if (evict.length) await browser.storage.local.remove(evict);
  await browser.storage.local.set({ [key]: value });
}

export async function clearMetadataCaches(): Promise<void> {
  try {
    const stored = ((await browser.storage.local.get(null)) as Record<string, unknown>) || {};
    const keys = Object.keys(stored).filter(isMetadataCacheKey);
    if (keys.length) await browser.storage.local.remove(keys);
  } catch {
    // Clearing cache failures must never break settings changes.
  }
}

export async function removeCachedValues(keys: string[]): Promise<void> {
  if (!keys.length) return;
  try {
    await browser.storage.local.remove(keys);
  } catch {
    // Cache eviction failures must never break the action that triggered them.
  }
}

export async function removeCachedValuesByPrefix(prefix: string): Promise<void> {
  if (!prefix) return;
  try {
    const stored = ((await browser.storage.local.get(null)) as Record<string, unknown>) || {};
    const keys = Object.keys(stored).filter((key) => key.startsWith(prefix));
    if (keys.length) await browser.storage.local.remove(keys);
  } catch {
    // Cache eviction failures must never break the action that triggered them.
  }
}

export async function getMetadataCacheStats(): Promise<{ bytes: number; entries: number }> {
  try {
    const stored = ((await browser.storage.local.get(null)) as Record<string, unknown>) || {};
    let bytes = 0;
    let entries = 0;
    for (const [key, value] of Object.entries(stored)) {
      if (!isMetadataCacheKey(key)) continue;
      const size = metadataCacheBytes(value);
      if (!Number.isFinite(size)) continue;
      bytes += size;
      entries += 1;
    }
    return { bytes, entries };
  } catch {
    return { bytes: 0, entries: 0 };
  }
}
