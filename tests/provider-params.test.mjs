import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cl, getAddressFromPrivateKey, serializeCV } from "@stacks/transactions";

const directory = mkdtempSync(join(tmpdir(), "adicity-provider-params-test-"));
const outfile = join(directory, "provider-params.cjs");
await build({
  entryPoints: ["src/provider-params.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile,
  logLevel: "silent",
});
const { parseProviderRequest } = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const recipient = getAddressFromPrivateKey("11".repeat(32) + "01", "testnet");
const contract = `${recipient}.preview-contract`;
const validArg = serializeCV(Cl.uint(1));

test("valid provider requests are accepted and keep the raw params object", () => {
  const cases = [
    ["stx_transferStx", { recipient, amount: "100", fee: "1000", feePriority: "standard", nonce: "1", network: "testnet", memo: "hello" }],
    ["stx_transferStx", { recipient, amount: "100", fee: "1000", feePriority: "custom", nonce: "1", network: "testnet" }],
    ["stx_transferStx", { recipient, amount: "100", fee: "1000", feePriority: "medium", nonce: "1", network: "testnet" }],
    ["stx_transferSip10Ft", { asset: `${recipient}.token::token`, recipient, amount: "100" }],
    ["stx_transferSip9Nft", { asset: `${recipient}.nft::item`, assetId: "u1", recipient }],
    [
      "stx_callContract",
      { contract, functionName: "hello", functionArgs: [validArg], postConditions: [], postConditionMode: "originator" },
    ],
    ["stx_deployContract", { name: "preview-contract", clarityCode: "(define-public (hello) (ok true))" }],
    ["stx_signMessage", { message: "" }],
    ["stx_signStructuredMessage", { domain: validArg, message: validArg }],
    ["stx_signTransaction", { transaction: "0x00" }],
    ["stx_signTransaction", { txHex: "0x00", network: "testnet" }],
    ["stx_sponsorTransaction", { transaction: "0x00", fee: "1000" }],
    ["stx_sponsorTransaction", { handoff: { type: "adicity-sponsored-transaction", version: 1, network: "testnet", txHex: "0x00" } }],
    ["stx_signHash", { hash: "ab".repeat(32) }],
    ["stx_signHash", { hash: `0x${"CD".repeat(32)}` }],
  ];
  for (const [method, raw] of cases) {
    const request = parseProviderRequest(method, raw);
    assert.equal(request.method, method);
    assert.equal(request.params, raw);
  }
  for (const method of ["getInfo", "getAddresses", "stx_getAddresses"]) {
    assert.deepEqual(parseProviderRequest(method, undefined), { method, params: {} });
  }
  assert.deepEqual(
    parseProviderRequest("stx_callContract", {
      contract,
      functionName: "hello",
      postConditionMode: 3,
    }).params.postConditionMode,
    3
  );
});

test("missing or invalid field types are rejected", () => {
  const bad = [
    ["stx_transferStx", { recipient: "nope", amount: "1" }, /Invalid Stacks recipient address/],
    ["stx_transferStx", { recipient, amount: "abc" }, /Invalid amount/],
    ["stx_transferStx", { recipient, amount: -1 }, /Invalid amount/],
    ["stx_transferStx", { recipient, amount: "1", memo: 1 }, /Invalid memo/],
    ["stx_transferStx", { recipient, amount: "1", fee: "abc" }, /Invalid fee/],
    ["stx_transferStx", { recipient, amount: "1", fee: "0" }, /Fee must be greater than zero/],
    ["stx_transferStx", { recipient, amount: "1", nonce: "abc" }, /Nonce must be a non-negative integer/],
    ["stx_transferStx", { recipient, amount: "1", network: "devnet" }, /Invalid network/],
    ["stx_callContract", { contract: "bad", functionName: "hello" }, /Invalid contract format/],
    ["stx_callContract", { contract, functionName: "" }, /Invalid function name/],
    ["stx_callContract", { contract, functionName: "hello", functionArgs: "nope" }, /Invalid function arguments/],
    ["stx_callContract", { contract, functionName: "hello", functionArgs: ["zz"] }, /Invalid function arguments/],
    ["stx_callContract", { contract, functionName: "hello", postConditions: "nope" }, /Invalid request parameters/],
    ["stx_callContract", { contract, functionName: "hello", postConditions: ["zz"] }, /post-condition/],
    [
      "stx_callContract",
      { contract, functionName: "hello", postConditionMode: "bogus" },
      /Post-condition mode must be allow, deny, or originator/,
    ],
    ["stx_deployContract", { name: "", clarityCode: "(ok true)" }, /Contract name and code are required/],
    ["stx_deployContract", { name: "1bad", clarityCode: "(ok true)" }, /Invalid contract name/],
    ["stx_signMessage", { message: 1 }, /Invalid message/],
    ["stx_signMessage", {}, /Invalid message/],
    ["stx_signStructuredMessage", { message: "0x00" }, /Structured message and domain are required/],
    ["stx_signTransaction", {}, /Missing transaction/],
    ["stx_signTransaction", { transaction: 1 }, /Missing transaction/],
    ["stx_sponsorTransaction", {}, /Transaction is missing/],
    [
      "stx_sponsorTransaction",
      { handoff: { type: "other", version: 1, network: "testnet", txHex: "0x00" } },
      /Unsupported sponsorship handoff type/,
    ],
    ["stx_signHash", { hash: "abcd" }, /Hash must be 32 bytes of hexadecimal/],
    ["stx_signHash", {}, /Hash must be 32 bytes of hexadecimal/],
  ];
  for (const [method, params, pattern] of bad) {
    assert.throws(() => parseProviderRequest(method, params), pattern, method);
  }
});

test("unknown methods and non-object params are rejected", () => {
  assert.throws(() => parseProviderRequest("stx_unknown", {}), /Unsupported method: stx_unknown/);
  assert.throws(() => parseProviderRequest("stx_transferStx", "nope"), /Invalid request parameters/);
  assert.throws(() => parseProviderRequest("stx_signMessage", [1]), /Invalid request parameters/);
  assert.throws(() => parseProviderRequest("stx_signMessage", null), /Invalid message/);
});

test("provider request errors carry protocol codes", () => {
  assert.throws(
    () => parseProviderRequest("stx_transferStx", { recipient: "bad", amount: "1" }),
    (error) => error.code === -32602 && /Invalid Stacks recipient address/.test(error.message)
  );
  assert.throws(
    () => parseProviderRequest("stx_unknown", {}),
    (error) => error.code === -32601 && /Unsupported method: stx_unknown/.test(error.message)
  );
  assert.throws(
    () => parseProviderRequest("stx_callContract", { contract, functionName: "hello", postConditionMode: "bogus" }),
    (error) => error.code === -32602 && /Post-condition mode must be allow, deny, or originator/.test(error.message)
  );
});
