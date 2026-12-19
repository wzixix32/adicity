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
    async clear() { data.clear(); },
  };
}

const local = memoryArea();
const session = memoryArea();
globalThis.browser = { storage: { local, session } };

const directory = mkdtempSync(join(tmpdir(), "adicity-metadata-test-"));
const outfile = join(directory, "metadata.cjs");
await build({ entryPoints: ["src/metadata.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const metadata = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("readJsonWithLimit parses a bounded response", async () => {
  const response = new Response(JSON.stringify({ ok: true }));
  assert.deepEqual(await metadata.readJsonWithLimit(response, 1024), { ok: true });
});

test("readJsonWithLimit cancels an oversized streaming response", async () => {
  let canceled = false;
  const chunk = new TextEncoder().encode("x".repeat(64));
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(chunk);
    },
    cancel() {
      canceled = true;
    },
  });
  const response = new Response(stream);
  await assert.rejects(() => metadata.readJsonWithLimit(response, 128), /exceeds size limit/);
  assert.equal(canceled, true);
});

test("deleting a token evicts its metadata and token-info caches", async () => {
  await local.clear();
  const contract = "ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-token";
  await local.set({
    [`adicity.metacache.testnet.${contract}`]: { fetchedAt: 1 },
    [`adicity.tokeninfo.testnet.${contract}`]: { fetchedAt: 1 },
    "adicity.metacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.other-token": { fetchedAt: 1 },
    "adicity.vault": { keep: true },
  });
  await metadata.deleteTokenCaches(contract, "testnet");
  assert.equal(local.data.has(`adicity.metacache.testnet.${contract}`), false);
  assert.equal(local.data.has(`adicity.tokeninfo.testnet.${contract}`), false);
  assert.equal(local.data.has("adicity.metacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.other-token"), true);
  assert.deepEqual(local.data.get("adicity.vault"), { keep: true });
});
