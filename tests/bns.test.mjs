import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-bns-test-"));
const outfile = join(directory, "bns.cjs");
await build({ entryPoints: ["src/bns.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const bns = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("parses and normalizes BNS names", () => {
  assert.deepEqual(bns.parseBnsName("Alice.BTC"), { name: "alice", namespace: "btc", fqdn: "alice.btc" });
  assert.deepEqual(bns.parseBnsName("  my-name_2.btc  "), { name: "my-name_2", namespace: "btc", fqdn: "my-name_2.btc" });
  assert.equal(bns.parseBnsName("sub.alice.btc"), null);
  assert.equal(bns.parseBnsName("alice"), null);
  assert.equal(bns.parseBnsName("alice..btc"), null);
  assert.equal(bns.parseBnsName("alice.b t c"), null);
  assert.deepEqual(bns.parseBnsName("-bad.btc"), { name: "-bad", namespace: "btc", fqdn: "-bad.btc" });
  assert.equal(bns.parseBnsName("bad!.btc"), null);
  assert.equal(bns.parseBnsName("a".repeat(49) + ".btc"), null);
  assert.equal(bns.parseBnsName("alice." + "b".repeat(21)), null);
});

test("identifies default BNS collections and asset identifiers", () => {
  assert.equal(bns.isBnsCollection(bns.BNS_V2_CONTRACTS.mainnet, bns.BNS_V2_ASSET_NAME), true);
  assert.equal(bns.isBnsCollection(bns.BNS_V2_CONTRACTS.testnet, bns.BNS_V2_ASSET_NAME), true);
  assert.equal(bns.isBnsCollection(bns.BNS_V2_CONTRACTS.mainnet, "other"), false);
  assert.equal(bns.isBnsCollection("SP000.other", bns.BNS_V2_ASSET_NAME), false);
  const defaults = bns.defaultBnsCollections();
  assert.deepEqual(defaults.mainnet, [bns.BNS_V2_CONTRACTS.mainnet + "::BNS-V2"]);
  assert.deepEqual(defaults.testnet, [bns.BNS_V2_CONTRACTS.testnet + "::BNS-V2"]);
});
