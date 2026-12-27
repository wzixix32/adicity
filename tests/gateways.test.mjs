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

const directory = mkdtempSync(join(tmpdir(), "adicity-gateways-test-"));
const outfile = join(directory, "gateways.cjs");
await build({ entryPoints: ["src/gateways.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const gateways = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("gateway config defaults, validates HTTPS, and supports custom bases", async () => {
  await local.clear();
  assert.deepEqual(await gateways.getGatewayConfig(), { ipfs: "https://ipfs.io", arweave: "https://arweave.net" });
  const configured = await gateways.setGatewayConfig({
    ipfs: "https://gateway.example/ipfs",
    arweave: "https://ar.example/",
  });
  assert.deepEqual(configured, { ipfs: "https://gateway.example/ipfs", arweave: "https://ar.example" });
  assert.deepEqual(await gateways.refreshGatewayCache(), configured);
  await assert.rejects(() => gateways.setGatewayConfig({ ipfs: "http://gateway.example" }), /valid HTTPS URL/);
  await assert.rejects(() => gateways.setGatewayConfig({ arweave: "https://user:pass@ar.example" }), /valid HTTPS URL/);
  const reset = await gateways.setGatewayConfig({ ipfs: "", arweave: "" });
  assert.deepEqual(reset, { ipfs: "https://ipfs.io", arweave: "https://arweave.net" });
});
