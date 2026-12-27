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

const directory = mkdtempSync(join(tmpdir(), "adicity-site-permissions-test-"));
const outfile = join(directory, "site-permissions.cjs");
await build({ entryPoints: ["src/site-permissions.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const permissions = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const ORIGIN_A = "https://app.example";
const ORIGIN_B = "https://other.example";
const ACCOUNT_A = { address: "ST1ACCOUNT", network: "testnet" };
const ACCOUNT_B = { address: "ST2ACCOUNT", network: "testnet" };
const ACCOUNT_MAINNET = { address: "SP1ACCOUNT", network: "mainnet" };

test("invalid grants are ignored and permissions are scoped to account and network", async () => {
  await local.clear();
  local.data.set("adicity.connectedSites", [ORIGIN_B]);
  assert.deepEqual(await permissions.listConnectedSitePermissions(), []);

  await permissions.addConnectedSitePermission(ORIGIN_A, ACCOUNT_A);
  await permissions.addConnectedSitePermission(ORIGIN_A, ACCOUNT_A);
  assert.equal((await permissions.listConnectedSitePermissions()).length, 1);
  assert.equal(await permissions.hasConnectedSitePermission(ORIGIN_A, ACCOUNT_A), true);
  assert.equal(await permissions.hasConnectedSitePermission(ORIGIN_A, ACCOUNT_B), false);
  assert.equal(await permissions.hasConnectedSitePermission(ORIGIN_A, ACCOUNT_MAINNET), false);
  assert.equal(await permissions.hasConnectedSitePermission(ORIGIN_B, ACCOUNT_A), false);

  await permissions.addConnectedSitePermission(ORIGIN_A, ACCOUNT_B);
  const afterSecond = await permissions.listConnectedSitePermissions();
  assert.equal(afterSecond.length, 2);
  assert.deepEqual(afterSecond.map((item) => item.address).sort(), [ACCOUNT_A.address, ACCOUNT_B.address]);

  await permissions.removeConnectedSitePermission(ORIGIN_A, ACCOUNT_A.address, ACCOUNT_A.network);
  const afterRemove = await permissions.listConnectedSitePermissions();
  assert.equal(afterRemove.length, 1);
  assert.equal(afterRemove[0].address, ACCOUNT_B.address);
  assert.equal(await permissions.hasConnectedSitePermission(ORIGIN_A, ACCOUNT_A), false);
  assert.equal(await permissions.hasConnectedSitePermission(ORIGIN_A, ACCOUNT_B), true);
});

test("stored permissions are sanitized and deduplicated", () => {
  const parsed = permissions.parseConnectedSitePermissions([
    { origin: ORIGIN_A, address: ACCOUNT_A.address, network: ACCOUNT_A.network, connectedAt: 100 },
    { origin: ORIGIN_A, address: ACCOUNT_A.address, network: ACCOUNT_A.network, connectedAt: 200 },
    { origin: ORIGIN_A, address: "", network: "testnet" },
    { origin: ORIGIN_A, address: ACCOUNT_B.address, network: "devnet" },
    { origin: ORIGIN_B, address: ACCOUNT_B.address, network: "mainnet" },
    { origin: ORIGIN_A, address: ACCOUNT_B.address, network: "testnet", connectedAt: "bad" },
    "invalid",
    null,
  ]);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0], { origin: ORIGIN_A, address: ACCOUNT_A.address, network: ACCOUNT_A.network, connectedAt: 100 });
  assert.equal(parsed[1].origin, ORIGIN_B);
  assert.equal(parsed[2].connectedAt, 0);
});

test("bulk account cleanup removes matching permissions", async () => {
  await local.clear();
  await permissions.addConnectedSitePermission(ORIGIN_A, ACCOUNT_A);
  await permissions.addConnectedSitePermission(ORIGIN_B, ACCOUNT_B);
  await permissions.addConnectedSitePermission(ORIGIN_A, ACCOUNT_B);
  await permissions.removeConnectedSitePermissionsForAccounts([ACCOUNT_A]);
  const remaining = await permissions.listConnectedSitePermissions();
  assert.equal(remaining.length, 2);
  assert.equal(
    remaining.every((item) => item.address === ACCOUNT_B.address),
    true
  );
  await permissions.removeConnectedSitePermissionsForAccounts([ACCOUNT_B, ACCOUNT_MAINNET]);
  assert.deepEqual(await permissions.listConnectedSitePermissions(), []);
});
