import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import "fake-indexeddb/auto";
import { build } from "esbuild";

const tempDir = await mkdtemp(join(tmpdir(), "adicity-clarity-cache-"));
const outfile = join(tempDir, "cache.mjs");
await build({
  entryPoints: [new URL("../src/clarity-cache.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
});
const cacheModule = await import(pathToFileURL(outfile).href);
const {
  CLARITY_CACHE_MAX_BYTES,
  clearClarityCache,
  getClarityCacheStats,
  loadClarityCache,
} = cacheModule;

const API = "https://api.testnet.hiro.so";
const ADDRESS = "ST33JPS5HYPZA45RYAW2K33R9GT1RQBDYQ9S0SNH2";
const TIP_1 = "a".repeat(64);
const TIP_2 = "b".repeat(64);
const filePath = (key, tip) => `./.cache/datastore/${ADDRESS}_polyadic-token_${key}_${tip}.json`;
const sourcePath = (tip) => filePath("vm-metadata__9__contract-src", tip);
const bytes = (text) => Uint8Array.from(text, (character) => character.charCodeAt(0));
const write = (cache, path, content) => cache.vfs("vfs/writeFile", { path, content: bytes(content) });
const read = (cache, path) => cache.vfs("vfs/readFile", { path });

async function reset() {
  await clearClarityCache();
}

test("keeps per-tip metadata and reuses contract source across tips", async () => {
  await reset();
  const first = await loadClarityCache("testnet", API);
  write(first, filePath("analysis", TIP_1), "meta-tip-1");
  write(first, sourcePath(TIP_1), "contract-source");
  await first.flush();
  let stats = await getClarityCacheStats();
  assert.equal(stats.files, 1);
  assert.equal(stats.sources, 1);

  const second = await loadClarityCache("testnet", API);
  assert.equal(read(second, filePath("analysis", TIP_1)), "meta-tip-1");
  assert.equal(read(second, sourcePath(TIP_2)), "contract-source");
  write(second, filePath("analysis", TIP_2), "meta-tip-2");
  await second.flush();

  const third = await loadClarityCache("testnet", API);
  assert.equal(read(third, filePath("analysis", TIP_1)), "meta-tip-1");
  assert.equal(read(third, filePath("analysis", TIP_2)), "meta-tip-2");
  assert.equal(read(third, sourcePath(TIP_1)), "contract-source");
  assert.equal(read(third, sourcePath(TIP_2)), "contract-source");
  stats = await getClarityCacheStats();
  assert.equal(stats.files, 2);
  assert.equal(stats.sources, 1);

  const otherNetwork = await loadClarityCache("mainnet", API);
  assert.equal(read(otherNetwork, filePath("analysis", TIP_2)), null);
});

test("an explicit clear invalidates in-flight cache writes", async () => {
  await reset();
  const pending = await loadClarityCache("testnet", API);
  write(pending, filePath("analysis", TIP_1), "meta-tip-1");
  write(pending, sourcePath(TIP_1), "contract-source");
  await clearClarityCache();
  await pending.flush();
  assert.equal((await getClarityCacheStats()).entries, 0);
});

test("evicts the oldest entries to keep the cache under its byte limit", async () => {
  await reset();
  const cache = await loadClarityCache("testnet", API);
  const largeContent = "a".repeat(3_000_000);
  for (let index = 0; index < 3; index += 1) {
    write(cache, filePath(`analysis-${index}`, TIP_1), largeContent);
  }
  await cache.flush();
  const stats = await getClarityCacheStats();
  assert.ok(stats.bytes <= CLARITY_CACHE_MAX_BYTES, `${stats.bytes} exceeds ${CLARITY_CACHE_MAX_BYTES}`);
  assert.equal(stats.entries, 2);
});

test.after(async () => {
  await rm(tempDir, { recursive: true, force: true });
});
