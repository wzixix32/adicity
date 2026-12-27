import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STACKS_TESTNET } from "@stacks/network";
import { getAddressFromPrivateKey, makeUnsignedSTXTokenTransfer, privateKeyToPublic, publicKeyToHex } from "@stacks/transactions";

const directory = mkdtempSync(join(tmpdir(), "adicity-fee-validation-test-"));
const outfile = join(directory, "tx.cjs");
await build({ entryPoints: ["src/tx.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const txModule = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const privateKey = "11".repeat(32) + "01";
const recipient = getAddressFromPrivateKey(privateKey, "testnet");
const transaction = await makeUnsignedSTXTokenTransfer({
  recipient,
  amount: 1n,
  fee: 0n,
  nonce: 0n,
  publicKey: publicKeyToHex(privateKeyToPublic(privateKey)),
  network: STACKS_TESTNET,
});

function feeResponse(estimations) {
  return new Response(JSON.stringify({ estimations }), { status: 200, headers: { "content-type": "application/json" } });
}

test("malformed fee estimates are revalidated through the fallback request", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    if (!String(url).includes("/v2/fees/transaction")) throw new Error("Unexpected fee endpoint");
    calls += 1;
    return calls === 1
      ? feeResponse([{ fee: "-5" }, { fee: "-5" }, { fee: "-5" }])
      : feeResponse([{ fee: 1000 }, { fee: 2000 }, { fee: 3000 }]);
  };
  try {
    assert.equal(await txModule.estimateTransactionFee(transaction, STACKS_TESTNET, "standard"), 2000n);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("malformed fee estimates fail when the fallback is also invalid", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => feeResponse([{ fee: "not-a-fee" }, { fee: "not-a-fee" }, { fee: "not-a-fee" }]);
  try {
    await assert.rejects(() => txModule.estimateTransactionFee(transaction, STACKS_TESTNET, "low"), /Invalid fee estimate/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
