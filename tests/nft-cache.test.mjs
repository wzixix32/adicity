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
const directory = mkdtempSync(join(tmpdir(), "adicity-nft-cache-test-"));
const outfile = join(directory, "nft.cjs");
await build({ entryPoints: ["src/nft.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const nft = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("deleting a collection evicts its NFT metadata cache entries", async () => {
  const contract = "ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection";
  await local.clear();
  await local.set({
    "adicity.nftmetacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection::asset::1": { fetchedAt: 1 },
    "adicity.nftmetacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection::asset::2": { fetchedAt: 1 },
    "adicity.nftmetacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection::other::1": { fetchedAt: 1 },
    "adicity.vault": { keep: true },
  });
  await nft.deleteNftCollectionCache(contract, "asset", "testnet");
  assert.equal(local.data.has(`adicity.nftmetacache.testnet.${contract}::asset::1`), false);
  assert.equal(local.data.has(`adicity.nftmetacache.testnet.${contract}::asset::2`), false);
  assert.equal(local.data.has(`adicity.nftmetacache.testnet.${contract}::other::1`), true);
  assert.deepEqual(local.data.get("adicity.vault"), { keep: true });
});
