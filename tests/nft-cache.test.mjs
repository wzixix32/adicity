import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cl, serializeCV } from "@stacks/transactions";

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
const remoteRequests = [];
let collectionMetadataImage = "ipfs://QmCollectionImage";
globalThis.browser = {
  storage: { local, session },
  runtime: {
    async sendMessage(message) {
      remoteRequests.push(message);
      if (message?.type === "SAFE_REMOTE_FETCH" && message.kind === "json" && message.url === "https://ipfs.io/ipfs/QmContractMetadata") {
        return {
          result: {
            kind: "json",
            contentType: "application/json",
            text: JSON.stringify({ sip: 16, name: "BNS V2", description: "Collection metadata", image: collectionMetadataImage }),
          },
        };
      }
      throw new Error("Unexpected remote request " + JSON.stringify(message));
    },
  },
};
const realFetch = globalThis.fetch;
const directory = mkdtempSync(join(tmpdir(), "adicity-nft-cache-test-"));
const outfile = join(directory, "nft.cjs");
await build({ entryPoints: ["src/nft.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const nft = createRequire(import.meta.url)(outfile);
after(() => {
  globalThis.fetch = realFetch;
  rmSync(directory, { recursive: true, force: true });
});

test("deleting a collection evicts its NFT metadata cache entries", async () => {
  const contract = "ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection";
  await local.clear();
  await local.set({
    "adicity.nftmetacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection::asset::1": { fetchedAt: 1 },
    "adicity.nftmetacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection::asset::2": { fetchedAt: 1 },
    "adicity.nftmetacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection::asset::uri::abc": { fetchedAt: 1 },
    "adicity.nftmetacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection::__contract_metadata__": { fetchedAt: 1 },
    "adicity.nftmetacache.testnet.ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection::other::1": { fetchedAt: 1 },
    "adicity.vault": { keep: true },
  });
  await nft.deleteNftCollectionCache(contract, "asset", "testnet");
  assert.equal(local.data.has(`adicity.nftmetacache.testnet.${contract}::asset::1`), false);
  assert.equal(local.data.has(`adicity.nftmetacache.testnet.${contract}::asset::2`), false);
  assert.equal(local.data.has(`adicity.nftmetacache.testnet.${contract}::asset::uri::abc`), false);
  assert.equal(local.data.has(`adicity.nftmetacache.testnet.${contract}::__contract_metadata__`), false);
  assert.equal(local.data.has(`adicity.nftmetacache.testnet.${contract}::other::1`), true);
  assert.deepEqual(local.data.get("adicity.vault"), { keep: true });
});

test("loads an icon from optional contract metadata and caches it", async () => {
  await local.clear();
  remoteRequests.length = 0;
  const contract = "ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.sample-collection";
  const contractUri = "ipfs://QmContractMetadata";
  const result = "0x" + serializeCV(Cl.ok(Cl.some(Cl.stringAscii(contractUri))));
  let contractReads = 0;
  globalThis.fetch = async () => {
    contractReads += 1;
    return new Response(JSON.stringify({ okay: true, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const first = await nft.getNftCollectionInfo(contract, "testnet");
  assert.equal(first.name, "BNS V2");
  assert.equal(first.description, "Collection metadata");
  assert.equal(first.image, "https://ipfs.io/ipfs/QmCollectionImage");
  assert.equal(first.uri, contractUri);

  const second = await nft.getNftCollectionInfo(contract, "testnet");
  assert.equal(second.image, first.image);
  assert.equal(contractReads, 1);
  assert.equal(remoteRequests.length, 1);
  assert.equal(remoteRequests[0].url, "https://ipfs.io/ipfs/QmContractMetadata");
  assert.equal(remoteRequests[0].noCache, false);

  collectionMetadataImage = "ipfs://QmRefreshedImage";
  const cached = await nft.getNftCollectionInfo(contract, "testnet");
  assert.equal(cached.image, first.image);
  assert.equal(contractReads, 1);
  assert.equal(remoteRequests.length, 1);

  const refreshed = await nft.getNftCollectionInfo(contract, "testnet", { refresh: true });
  assert.equal(refreshed.image, "https://ipfs.io/ipfs/QmRefreshedImage");
  assert.equal(contractReads, 2);
  assert.equal(remoteRequests.length, 2);
  assert.equal(remoteRequests[1].noCache, true);
});

test("ignores collection contracts without contract metadata", async () => {
  await local.clear();
  globalThis.fetch = async () => {
    throw new Error("Contract read failed");
  };
  const info = await nft.getNftCollectionInfo("ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5.no-metadata", "testnet");
  assert.equal(info.image, null);
  assert.equal(info.name, null);
});
