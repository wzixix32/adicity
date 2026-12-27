import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STACKS_TESTNET } from "@stacks/network";
import {
  AuthType,
  deserializeTransaction,
  getAddressFromPrivateKey,
  makeUnsignedContractDeploy,
  makeUnsignedSTXTokenTransfer,
  privateKeyToPublic,
  publicKeyToHex,
  serializeTransaction,
} from "@stacks/transactions";

const directory = mkdtempSync(join(tmpdir(), "adicity-sponsored-test-"));
const outfile = join(directory, "sponsored.cjs");
const simulationFile = join(directory, "simulation.cjs");
await build({ entryPoints: ["src/sponsored.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
await build({
  entryPoints: ["src/simulation.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile: simulationFile,
  logLevel: "silent",
});
function storageArea() {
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
const local = storageArea();
const session = storageArea();
globalThis.browser = { storage: { local, session }, runtime: { getManifest: () => ({ version: "1.2.0" }) } };
const sponsored = createRequire(import.meta.url)(outfile);
const simulation = createRequire(import.meta.url)(simulationFile);
after(() => rmSync(directory, { recursive: true, force: true }));

const ORIGIN_KEY = "11".repeat(32) + "01";
const SPONSOR_KEY = "22".repeat(32) + "01";
const RECIPIENT = getAddressFromPrivateKey("33".repeat(32) + "01", "testnet");
const SPONSOR_ACCOUNT = {
  id: "sponsor",
  name: "Sponsor Account",
  type: "private",
  address: getAddressFromPrivateKey(SPONSOR_KEY, "testnet"),
  publicKey: publicKeyToHex(privateKeyToPublic(SPONSOR_KEY)),
  network: "testnet",
  index: 0,
  active: true,
};

async function unsignedSponsored() {
  const tx = await makeUnsignedSTXTokenTransfer({
    recipient: RECIPIENT,
    amount: 1000n,
    publicKey: publicKeyToHex(privateKeyToPublic(ORIGIN_KEY)),
    network: STACKS_TESTNET,
    fee: 0n,
    nonce: 0n,
    sponsored: true,
  });
  return { tx, raw: serializeTransaction(tx) };
}

test("origin signing produces a handoff and sponsor signing completes the transaction", async () => {
  const { tx, raw } = await unsignedSponsored();
  assert.equal(tx.auth.authType, AuthType.Sponsored);
  assert.equal(sponsored.hasSponsorSignature(tx), false);

  const origin = sponsored.signOriginTransaction(raw, ORIGIN_KEY);
  assert.equal(origin.sponsored, true);
  const handoff = sponsored.createSponsorHandoff(origin.txHex, "testnet");
  assert.deepEqual(handoff, {
    type: sponsored.SPONSOR_HANDOFF_TYPE,
    version: 1,
    network: "testnet",
    txHex: origin.txHex,
  });
  assert.equal(sponsored.readSponsorTransactionHex({ handoff }, "testnet"), origin.txHex);
  assert.equal(sponsored.readSponsorTransactionHex({ handoff, transaction: origin.txHex }, "testnet"), origin.txHex);
  assert.throws(() => sponsored.readSponsorTransactionHex({ handoff }, "mainnet"), /network/);
  assert.throws(() => sponsored.readSponsorTransactionHex({ handoff, transaction: "0xdead" }, "testnet"), /does not match/);

  const finalTxHex = await sponsored.signSponsorTransaction(origin.txHex, SPONSOR_KEY, 1234n, 5n, STACKS_TESTNET);
  const finalTx = deserializeTransaction(finalTxHex);
  assert.equal(finalTx.auth.authType, AuthType.Sponsored);
  assert.equal(sponsored.hasSponsorSignature(finalTx), true);
  assert.equal(BigInt(finalTx.auth.sponsorSpendingCondition.fee), 1234n);
  assert.equal(BigInt(finalTx.auth.sponsorSpendingCondition.nonce), 5n);
  finalTx.verifyOrigin();

  await assert.rejects(
    () => sponsored.signSponsorTransaction(finalTxHex, SPONSOR_KEY, 1234n, 6n, STACKS_TESTNET),
    /already has a sponsor signature/
  );
});

test("origin signing rejects a mismatched private key and sponsor signing rejects standard transactions", async () => {
  const { raw } = await unsignedSponsored();
  assert.throws(() => sponsored.signOriginTransaction(raw, SPONSOR_KEY), /does not match/);

  const standard = await makeUnsignedSTXTokenTransfer({
    recipient: RECIPIENT,
    amount: 1000n,
    publicKey: publicKeyToHex(privateKeyToPublic(ORIGIN_KEY)),
    network: STACKS_TESTNET,
    fee: 0n,
    nonce: 0n,
  });
  const origin = sponsored.signOriginTransaction(serializeTransaction(standard), ORIGIN_KEY);
  assert.equal(origin.sponsored, false);
  assert.equal(origin.handoff, undefined);
  await assert.rejects(
    () => sponsored.signSponsorTransaction(origin.txHex, SPONSOR_KEY, 1234n, 0n, STACKS_TESTNET),
    /not a sponsored transaction/
  );
});

test("sponsor preview shows the verified origin and sponsor fee", async () => {
  const { raw } = await unsignedSponsored();
  const origin = sponsored.signOriginTransaction(raw, ORIGIN_KEY);
  const preview = await simulation.buildTransactionPreview(
    "stx_sponsorTransaction",
    { transaction: origin.txHex },
    { account: SPONSOR_ACCOUNT, walletName: "Sponsor Wallet", fee: "1234" }
  );
  const fields = Object.fromEntries(preview.fields.map((item) => [item.label, item.value]));
  assert.equal(fields["Method"], "Sponsor transaction");
  assert.equal(fields["Origin signature"], "Verified");
  assert.equal(fields["Origin"], getAddressFromPrivateKey(ORIGIN_KEY, "testnet"));
  assert.equal(fields["Sponsor fee"], "0.001234 STX");
  assert.deepEqual(preview.sponsorFee, { amount: "1234", source: "custom" });
  assert.ok(preview.warnings.some((warning) => /sponsor signature/.test(warning)));
});

test("sponsor preview decodes versioned contract deployments", async () => {
  const code = "(define-public (hello) (ok true))";
  const unsigned = await makeUnsignedContractDeploy({
    contractName: "sponsored-versioned",
    codeBody: code,
    clarityVersion: 2,
    publicKey: publicKeyToHex(privateKeyToPublic(ORIGIN_KEY)),
    network: STACKS_TESTNET,
    fee: 0n,
    nonce: 0n,
    sponsored: true,
  });
  const origin = sponsored.signOriginTransaction(serializeTransaction(unsigned), ORIGIN_KEY);
  const preview = await simulation.buildTransactionPreview(
    "stx_sponsorTransaction",
    { transaction: origin.txHex },
    { account: SPONSOR_ACCOUNT, walletName: "Sponsor Wallet", fee: "1234" }
  );
  const fields = Object.fromEntries(preview.fields.map((item) => [item.label, item.value]));
  assert.equal(fields["Type"], "Contract deployment");
  assert.equal(fields["Contract Name"], "sponsored-versioned");
  assert.equal(fields["Clarity version"], "Clarity 2");
  assert.equal(fields["Contract code"], code);
  assert.ok(!preview.warnings.some((warning) => /Unsupported transaction type/.test(warning)));
});
