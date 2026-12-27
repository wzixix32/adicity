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

test("metadata parsing tolerates a BOM and rejects non-object JSON", () => {
  assert.deepEqual(metadata.parseMetadataText('\uFEFF {"name":"Token"}'), { name: "Token" });
  assert.throws(() => metadata.parseMetadataText("[]"), /JSON object/);
  assert.throws(() => metadata.parseMetadataText("not json"), /valid JSON/);
});

test("metadata image extraction supports common field variants", () => {
  assert.equal(metadata.resolveMetadataImage({ image: "ipfs://QmImage" }).image, "https://ipfs.io/ipfs/QmImage");
  assert.equal(metadata.resolveMetadataImage({ image: { url: "https://cdn.example/icon.png" } }).image, "https://cdn.example/icon.png");
  assert.equal(
    metadata.resolveMetadataImage({ properties: { icon: "https://cdn.example/property.png" } }).image,
    "https://cdn.example/property.png"
  );
  assert.equal(
    metadata.resolveMetadataImage({ image: "javascript:alert(1)", cached_image: "https://cdn.example/cached.png" }).image,
    "https://cdn.example/cached.png"
  );
  assert.equal(metadata.resolveMetadataImage({ image: "javascript:alert(1)" }).image, null);
});

test("gateway resolution accepts case-insensitive IPFS and Arweave schemes", () => {
  assert.equal(metadata.resolveGatewayUrl("IPFS://QmImage"), "https://ipfs.io/ipfs/QmImage");
  assert.equal(metadata.resolveGatewayUrl("AR://txid"), "https://arweave.net/txid");
});

test("metadata merges fill missing fields without replacing primary values", () => {
  const merged = metadata.mergeMetadataObjects(
    { name: "Primary", image: "", properties: { symbol: "", decimals: 6 } },
    { name: "Fallback", symbol: "TOKEN", image: "ipfs://QmFallback", properties: { symbol: "TOKEN", decimals: 8 } }
  );
  assert.equal(merged.name, "Primary");
  assert.equal(merged.symbol, "TOKEN");
  assert.equal(merged.image, "ipfs://QmFallback");
  assert.equal(merged.properties.decimals, 6);
  assert.equal(merged.properties.symbol, "TOKEN");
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

test("account balance parsing accepts decimal and hex responses and rejects malformed ones", async () => {
  const originalFetch = globalThis.fetch;
  const address = "ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5";
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ balance: "12abc" }), { status: 200 });
    await assert.rejects(() => metadata.getStxBalance(address, "testnet"), /invalid balance/);
    globalThis.fetch = async () => new Response(JSON.stringify({ balance: "-5" }), { status: 200 });
    await assert.rejects(() => metadata.getStxBalance(address, "testnet"), /invalid balance/);
    globalThis.fetch = async () => new Response(JSON.stringify({ balance: "0x" }), { status: 200 });
    await assert.rejects(() => metadata.getStxBalance(address, "testnet"), /invalid balance/);
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ balance: "0x00000000000000000000000000010988", locked: "0x00", unlock_height: 0, nonce: 1 }), {
        status: 200,
      });
    assert.equal((await metadata.getStxBalance(address, "testnet")).microStx, "67976");
    globalThis.fetch = async () => new Response(JSON.stringify({ balance: "0x2a" }), { status: 200 });
    assert.equal((await metadata.getStxBalance(address, "testnet")).microStx, "42");
    globalThis.fetch = async () => new Response(JSON.stringify({ balance: "42" }), { status: 200 });
    assert.equal((await metadata.getStxBalance(address, "testnet")).microStx, "42");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("token amount formatting keeps full precision and marks actual truncation", () => {
  assert.equal(metadata.formatTokenAmount("1234567890123456789", 18), "1.234567890123456789");
  assert.equal(metadata.formatTokenAmount("1200000000000000000", 18), "1.2");
  assert.equal(metadata.formatTokenAmount("0", 18), "0");
  assert.equal(metadata.formatTokenAmount("12345678901234567890", 0, { groupSeparator: true }), "12,345,678,901,234,567,890");
  assert.equal(metadata.formatTokenAmount("1234567890123456789", 18, { maxFractionDigits: 6 }), "~1.234567");
  assert.equal(metadata.formatTokenAmount("-1234567890123456789", 18, { maxFractionDigits: 6 }), "~-1.234567");
  assert.equal(metadata.formatTokenAmount("1234567000000000000", 18, { maxFractionDigits: 6 }), "1.234567");
});
