import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STACKS_TESTNET } from "@stacks/network";
import {
  Cl,
  PostConditionMode,
  createPoisonPayload,
  getAddressFromPrivateKey,
  makeUnsignedContractDeploy,
  privateKeyToPublic,
  publicKeyToHex,
  serializeCV,
  serializeTransaction,
} from "@stacks/transactions";

function memoryArea() {
  const data = new Map();
  return {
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

globalThis.browser = {
  storage: { local: memoryArea(), session: memoryArea() },
  runtime: { getManifest: () => ({ version: "1.3.0" }) },
};

const directory = mkdtempSync(join(tmpdir(), "adicity-preview-safety-test-"));
const outfile = join(directory, "simulation.cjs");
await build({ entryPoints: ["src/simulation.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const simulation = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const privateKey = "11".repeat(32) + "01";
const address = getAddressFromPrivateKey(privateKey, "testnet");
const publicKey = publicKeyToHex(privateKeyToPublic(privateKey));
const account = {
  id: "preview-account",
  name: "Preview Account",
  type: "private",
  address,
  publicKey,
  network: "testnet",
  index: 0,
  active: true,
};

function jsonResponse(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const fetchCalls = [];
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  fetchCalls.push(url);
  if (url.includes("/extended/v3/principals/")) return jsonResponse({ next_nonce: 5 });
  if (url.includes("/v2/fees/transaction")) {
    return jsonResponse({ estimations: [{ fee: 1000 }, { fee: 2000 }, { fee: 3000 }] });
  }
  if (url.includes("/v2/accounts/")) return jsonResponse({ balance: "100000000", nonce: 6 });
  if (url.endsWith("/abi-contract")) {
    return jsonResponse({ functions: [{ name: "hello", args: [{ name: "count", type: "uint" }] }] });
  }
  if (url.endsWith("/malformed-abi")) return jsonResponse({ functions: [null] });
  throw new Error(`Unexpected request: ${url} ${init?.method || "GET"}`);
};

test("priority preview exposes the exact fee that approval will lock", async () => {
  const preview = await simulation.buildTransactionPreview(
    "stx_transferStx",
    { recipient: address, amount: "1000", nonce: "0x7", network: "testnet", feePriority: "low" },
    { account, walletName: "Preview Wallet", feePriority: "high" }
  );
  const fields = Object.fromEntries(preview.fields.map((item) => [item.label, item.value]));
  assert.equal(fields["Network fee"], "0.003 STX");
  assert.deepEqual(preview.fee, { amount: "3000", source: "priority", priority: "high" });
  assert.equal(fields["Nonce"], "7");
  assert.equal(preview.fields.find((item) => item.label === "Nonce").sub, "Provided by site");
});

test("custom-fee deployment preview includes the complete contract code", async () => {
  const code = "(define-public (hello) (ok true))";
  const preview = await simulation.buildTransactionPreview(
    "stx_deployContract",
    { name: "preview-contract", clarityCode: code, nonce: "3", network: "testnet" },
    { account, walletName: "Preview Wallet", fee: "1234" }
  );
  const fields = Object.fromEntries(preview.fields.map((item) => [item.label, item.value]));
  assert.equal(fields["Contract code"], code);
  assert.equal(fields["Nonce"], "3");
  assert.deepEqual(preview.fee, { amount: "1234", source: "custom" });
});

test("signing a hash displays a blind-signing warning", async () => {
  const preview = await simulation.buildTransactionPreview(
    "stx_signHash",
    { hash: "11".repeat(32), network: "testnet" },
    { account, walletName: "Preview Wallet" }
  );
  assert.ok(preview.warnings.some((warning) => /Blind signing/.test(warning)));
});

test("invalid site nonces are rejected before approval", async () => {
  await assert.rejects(
    () =>
      simulation.buildTransactionPreview(
        "stx_transferStx",
        { recipient: address, amount: "1000", nonce: "not-a-nonce", network: "testnet" },
        { account, walletName: "Preview Wallet" }
      ),
    /Nonce must be a non-negative integer/
  );
});

test("raw deployment previews also include the contract code", async () => {
  const code = "(define-public (hello) (ok true))";
  const tx = await makeUnsignedContractDeploy({
    contractName: "preview-contract",
    codeBody: code,
    publicKey,
    fee: 0n,
    nonce: 0n,
    network: STACKS_TESTNET,
  });
  const preview = await simulation.buildTransactionPreview(
    "stx_signTransaction",
    { transaction: serializeTransaction(tx), network: "testnet" },
    { account, walletName: "Preview Wallet" }
  );
  const fields = Object.fromEntries(preview.fields.map((item) => [item.label, item.value]));
  assert.equal(fields["Contract code"], code);
});

test("raw versioned deployment previews include the contract code", async () => {
  const code = "(define-public (hello) (ok true))";
  const tx = await makeUnsignedContractDeploy({
    contractName: "versioned-preview",
    codeBody: code,
    clarityVersion: 2,
    publicKey,
    fee: 0n,
    nonce: 0n,
    network: STACKS_TESTNET,
  });
  const preview = await simulation.buildTransactionPreview(
    "stx_signTransaction",
    { transaction: serializeTransaction(tx), network: "testnet" },
    { account, walletName: "Preview Wallet" }
  );
  const fields = Object.fromEntries(preview.fields.map((item) => [item.label, item.value]));
  assert.equal(fields["Type"], "Contract deployment");
  assert.equal(fields["Contract Name"], "versioned-preview");
  assert.equal(fields["Clarity version"], "Clarity 2");
  assert.equal(fields["Contract code"], code);
  assert.ok(!preview.warnings.some((warning) => /Unsupported transaction type|Blind signing/.test(warning)));
});

test("raw previews preserve Originator post-condition mode", async () => {
  const tx = await makeUnsignedContractDeploy({
    contractName: "originator-preview",
    codeBody: "(define-public (hello) (ok true))",
    publicKey,
    fee: 0n,
    nonce: 0n,
    network: STACKS_TESTNET,
    postConditionMode: PostConditionMode.Originator,
  });
  const preview = await simulation.buildTransactionPreview(
    "stx_signTransaction",
    { transaction: serializeTransaction(tx), network: "testnet" },
    { account, walletName: "Preview Wallet" }
  );
  const postConditions = preview.fields.find((item) => item.label === "Post-conditions");
  assert.equal(postConditions.sub, "Mode: Originator");
  assert.ok(preview.warnings.some((warning) => /asset transfers between principals other than the originator/.test(warning)));
});

test("unsupported raw transaction payloads produce a warning", async () => {
  const tx = await makeUnsignedContractDeploy({
    contractName: "unsupported-preview",
    codeBody: "(define-public (hello) (ok true))",
    publicKey,
    fee: 0n,
    nonce: 0n,
    network: STACKS_TESTNET,
  });
  tx.payload = createPoisonPayload();
  const preview = await simulation.buildTransactionPreview(
    "stx_signTransaction",
    { transaction: serializeTransaction(tx), network: "testnet" },
    { account, walletName: "Preview Wallet" }
  );
  const fields = Object.fromEntries(preview.fields.map((item) => [item.label, item.value]));
  assert.equal(fields["Type"], "Unsupported transaction");
  assert.ok(preview.warnings.some((warning) => /Unsupported transaction type/.test(warning)));
});

test("contract call previews preserve Originator post-condition mode", async () => {
  const preview = await simulation.buildTransactionPreview(
    "stx_callContract",
    {
      contract: `${address}.preview-contract`,
      functionName: "hello",
      postConditionMode: "originator",
      network: "testnet",
    },
    { account, walletName: "Preview Wallet" }
  );
  const postConditions = preview.fields.find((item) => item.label === "Post-conditions");
  assert.equal(postConditions.sub, "Mode: Originator");
  assert.ok(preview.warnings.some((warning) => /asset transfers between principals other than the originator/.test(warning)));
  assert.equal(preview.simulation?.postConditionMode, "originator");
});

test("invalid post-condition modes are rejected", async () => {
  await assert.rejects(
    () =>
      simulation.buildTransactionPreview(
        "stx_callContract",
        {
          contract: `${address}.preview-contract`,
          functionName: "hello",
          postConditionMode: "invalid",
          network: "testnet",
        },
        { account, walletName: "Preview Wallet" }
      ),
    /Post-condition mode must be allow, deny, or originator/
  );
});

test("contract call previews use ABI argument types when available", async () => {
  const preview = await simulation.buildTransactionPreview(
    "stx_callContract",
    {
      contract: `${address}.abi-contract`,
      functionName: "hello",
      functionArgs: [serializeCV(Cl.uint(1))],
      nonce: "1",
      network: "testnet",
    },
    { account, walletName: "Preview Wallet" }
  );
  const argsField = preview.fields.find((item) => item.label === "Arguments");
  assert.match(argsField.value, /count \(uint\): u1/);
});

test("contract call previews fall back when the ABI response is malformed", async () => {
  const preview = await simulation.buildTransactionPreview(
    "stx_callContract",
    {
      contract: `${address}.malformed-abi`,
      functionName: "hello",
      functionArgs: [serializeCV(Cl.uint(1))],
      nonce: "1",
      network: "testnet",
    },
    { account, walletName: "Preview Wallet" }
  );
  const argsField = preview.fields.find((item) => item.label === "Arguments");
  assert.match(argsField.value, /Argument 1 \(uint\): u1/);
});
