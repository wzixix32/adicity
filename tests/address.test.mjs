import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-address-test-"));
const outfile = join(directory, "address.cjs");
await build({ entryPoints: ["src/address.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const address = createRequire(import.meta.url)(outfile);

after(() => rmSync(directory, { recursive: true, force: true }));

const TESTNET = "ST33JPS5HYPZA45RYAW2K33R9GT1RQBDYQ9S0SNH2";
const MAINNET = "SP3FBR2AGK5H9QBDH3EEN6DF8EK8JY7RX8QJ5SVTE";
const MAINNET_CONTRACT_ADDRESS = "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4";

test("accepts valid Stacks principals on the matching network", () => {
  assert.equal(address.isValidPrincipal(TESTNET, "testnet"), true);
  assert.equal(address.isValidPrincipal(MAINNET, "mainnet"), true);
  assert.equal(address.isValidPrincipal(MAINNET_CONTRACT_ADDRESS, "mainnet"), true);
  assert.equal(address.isValidPrincipal(TESTNET), true);
});

test("rejects bad checksums and network mismatches", () => {
  assert.equal(address.isValidPrincipal(TESTNET.slice(0, -1) + "3", "testnet"), false);
  assert.equal(address.isValidPrincipal(MAINNET, "testnet"), false);
  assert.equal(address.isValidPrincipal(TESTNET, "mainnet"), false);
  assert.equal(address.isValidPrincipal("not-an-address", "testnet"), false);
});

test("validates contract identifiers and their network", () => {
  assert.equal(address.isValidContractId(`${TESTNET}.test-token-b64`, "testnet"), true);
  assert.equal(address.isValidContractId(`${TESTNET}.test-token-b64`, "mainnet"), false);
  assert.equal(address.isValidContractId(`${TESTNET.slice(0, -1)}3.test-token-b64`, "testnet"), false);
  assert.equal(address.isValidContractId(`${TESTNET}.bad name`, "testnet"), false);
});

test("accepts contract principals only through the principal-or-contract helper", () => {
  const contract = `${MAINNET}.polyadic-token`;
  assert.equal(address.isValidPrincipalOrContract(contract, "mainnet"), true);
  assert.equal(address.isValidPrincipalOrContract(contract, "testnet"), false);
  assert.equal(address.isValidPrincipal(contract, "mainnet"), false);
});
