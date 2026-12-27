import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

function memoryArea() {
  const data = new Map();
  return {
    data,
    async get(keys) {
      if (keys == null) return Object.fromEntries(data);
      if (typeof keys === "string") return data.has(keys) ? { [keys]: data.get(keys) } : {};
      if (Array.isArray(keys)) return Object.fromEntries(keys.filter((key) => data.has(key)).map((key) => [key, data.get(key)]));
      return {};
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) data.delete(key);
    },
    async clear() {
      data.clear();
    },
  };
}

const local = memoryArea();
const session = memoryArea();
globalThis.browser = { storage: { local, session } };

const directory = mkdtempSync(join(tmpdir(), "adicity-metadata-cache-test-"));
const outfile = join(directory, "metadata-cache.cjs");
await build({ entryPoints: ["src/metadata-cache.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const cache = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

function entry(label, fetchedAt, payload = "x".repeat(120)) {
  return { label, fetchedAt, payload };
}

test("evicts the oldest metadata entries to stay within the cache budget", async () => {
  await local.clear();
  await local.set({ "adicity.vault": { keep: true }, "adicity.connectedSites": [] });
  const first = entry("first", 1);
  const second = entry("second", 2);
  const third = entry("third", 3);
  const cap = cache.metadataCacheBytes(first) + cache.metadataCacheBytes(second) + cache.metadataCacheBytes(third) - 1;
  await cache.writeCachedValue("adicity.metacache.first", first, cap);
  await cache.writeCachedValue("adicity.tokeninfo.second", second, cap);
  await cache.writeCachedValue("adicity.nftmetacache.third", third, cap);

  assert.equal(local.data.has("adicity.metacache.first"), false);
  assert.equal(local.data.has("adicity.tokeninfo.second"), true);
  assert.equal(local.data.has("adicity.nftmetacache.third"), true);
  const metadataBytes = [...local.data.entries()]
    .filter(([key]) => /^adicity\.(metacache|tokeninfo|nftmetacache)\./.test(key))
    .reduce((sum, [, value]) => sum + cache.metadataCacheBytes(value), 0);
  assert.ok(metadataBytes <= cap, { metadataBytes, cap });
  assert.deepEqual(local.data.get("adicity.vault"), { keep: true });
  assert.deepEqual(local.data.get("adicity.connectedSites"), []);
});

test("skips caching a new value that cannot fit by itself", async () => {
  await local.clear();
  await local.set({ "adicity.metacache.existing": entry("existing", 1) });
  const huge = entry("huge", 2, "y".repeat(200));
  await cache.writeCachedValue("adicity.metacache.huge", huge, 50);
  assert.equal(local.data.has("adicity.metacache.huge"), false);
  assert.equal(local.data.has("adicity.metacache.existing"), true);
});

test("treats entries without timestamps as the oldest and replaces updated keys in place", async () => {
  await local.clear();
  const stale = { payload: "stale" };
  const current = { ...entry("current", 10), fetchedAt: 10 };
  await local.set({ "adicity.tokeninfo.stale": stale, "adicity.tokeninfo.current": current });
  const expanded = { ...entry("current", 20, "z".repeat(400)), fetchedAt: 20 };
  const cap = cache.metadataCacheBytes(stale) + cache.metadataCacheBytes(expanded) - 1;
  await cache.writeCachedValue("adicity.tokeninfo.current", expanded, cap);
  assert.equal(local.data.has("adicity.tokeninfo.stale"), false);
  assert.equal(local.data.get("adicity.tokeninfo.current").fetchedAt, 20);
  const keys = [...local.data.keys()].filter((key) => key.startsWith("adicity.tokeninfo."));
  assert.deepEqual(keys, ["adicity.tokeninfo.current"]);
});

test("clears all metadata caches without touching unrelated storage", async () => {
  await local.clear();
  await local.set({
    "adicity.metacache.a": entry("a", 1),
    "adicity.tokeninfo.b": entry("b", 2),
    "adicity.nftmetacache.c": entry("c", 3),
    "adicity.vault": { keep: true },
  });
  await cache.clearMetadataCaches();
  assert.equal(local.data.has("adicity.metacache.a"), false);
  assert.equal(local.data.has("adicity.tokeninfo.b"), false);
  assert.equal(local.data.has("adicity.nftmetacache.c"), false);
  assert.deepEqual(local.data.get("adicity.vault"), { keep: true });
});

test("reports metadata cache bytes and entry counts", async () => {
  await local.clear();
  const first = entry("first", 1);
  const second = entry("second", 2);
  await local.set({
    "adicity.metacache.first": first,
    "adicity.nftmetacache.second": second,
    "adicity.vault": { keep: true },
  });
  const stats = await cache.getMetadataCacheStats();
  assert.equal(stats.entries, 2);
  assert.equal(stats.bytes, cache.metadataCacheBytes(first) + cache.metadataCacheBytes(second));
});

test("removes exact and prefix metadata cache entries", async () => {
  await local.clear();
  await local.set({
    "adicity.metacache.first": entry("first", 1),
    "adicity.tokeninfo.second": entry("second", 2),
    "adicity.nftmetacache.TestContract::asset::1": entry("nft-1", 3),
    "adicity.nftmetacache.TestContract::asset::2": entry("nft-2", 4),
    "adicity.vault": { keep: true },
  });
  await cache.removeCachedValues(["adicity.metacache.first", "adicity.tokeninfo.second"]);
  assert.equal(local.data.has("adicity.metacache.first"), false);
  assert.equal(local.data.has("adicity.tokeninfo.second"), false);
  await cache.removeCachedValuesByPrefix("adicity.nftmetacache.TestContract::asset::");
  assert.equal(local.data.has("adicity.nftmetacache.TestContract::asset::1"), false);
  assert.equal(local.data.has("adicity.nftmetacache.TestContract::asset::2"), false);
  assert.deepEqual(local.data.get("adicity.vault"), { keep: true });
});
