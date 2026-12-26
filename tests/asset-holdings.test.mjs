import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

globalThis.browser = {
  storage: {
    local: {
      async get() {
        return {};
      },
    },
  },
};
const realFetch = globalThis.fetch;
const directory = mkdtempSync(join(tmpdir(), "adicity-asset-holdings-test-"));
const outfile = join(directory, "asset-holdings.cjs");
await build({
  entryPoints: ["src/asset-holdings.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile,
  logLevel: "silent",
});
const holdings = createRequire(import.meta.url)(outfile);
after(() => {
  globalThis.fetch = realFetch;
  rmSync(directory, { recursive: true, force: true });
});

const OWNER = "ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5";
const MAINNET_OWNER = "SP3FBR2AGK5H9QBDH3EEN6DF8EK8JY7RX8QJ5SVTE";

test("discovers positive held tokens and collections for an address", async () => {
  let requested = "";
  globalThis.fetch = async (url) => {
    requested = String(url);
    return new Response(
      JSON.stringify({
        fungible_tokens: {
          [`${OWNER}.sample-token::zeta`]: { balance: "42" },
          [`${OWNER}.other-token::alpha`]: { balance: "0007" },
          [`${OWNER}.sample-token::zero`]: { balance: "0" },
          [`${OWNER}.sample-token::empty`]: {},
          [`${OWNER}.sample-token::`]: { balance: "9" },
          ["not-a-contract::asset"]: { balance: "1" },
          [`${MAINNET_OWNER}.sample-token::sample-token`]: { balance: "1" },
        },
        non_fungible_tokens: {
          [`${OWNER}.sample-collection::sample-collection`]: { count: "3" },
          [`${OWNER}.other-collection::alpha`]: { count: "2" },
          [`${OWNER}.sample-collection::zero`]: { count: "0" },
          ["not-a-contract::asset"]: { count: "1" },
          [`${MAINNET_OWNER}.sample-collection::sample-collection`]: { count: "1" },
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  const result = await holdings.getAddressAssetHoldings(OWNER, "testnet");
  assert.equal(requested, `https://api.testnet.hiro.so/extended/v1/address/${OWNER}/balances`);
  assert.deepEqual(result.fungibleTokens, [
    { contract: `${OWNER}.other-token`, assetName: "alpha", balance: "7" },
    { contract: `${OWNER}.sample-token`, assetName: "zeta", balance: "42" },
  ]);
  assert.deepEqual(result.nftCollections, [
    { contract: `${OWNER}.other-collection`, assetName: "alpha", count: "2" },
    { contract: `${OWNER}.sample-collection`, assetName: "sample-collection", count: "3" },
  ]);
});

test("rejects failed holdings requests and invalid owners", async () => {
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  await assert.rejects(() => holdings.getAddressAssetHoldings(OWNER, "testnet"), /Address holdings HTTP 503/);

  let fetched = false;
  globalThis.fetch = async () => {
    fetched = true;
    return new Response("{}", { status: 200 });
  };
  await assert.rejects(() => holdings.getAddressAssetHoldings(MAINNET_OWNER, "testnet"), /Invalid owner address/);
  assert.equal(fetched, false);
});
