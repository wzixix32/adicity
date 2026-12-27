import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STACKS_TESTNET } from "@stacks/network";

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
  };
}

globalThis.browser = { storage: { local: memoryArea(), session: memoryArea() } };
const directory = mkdtempSync(join(tmpdir(), "adicity-nonce-test-"));
const outfile = join(directory, "nonce-manager.cjs");
await build({ entryPoints: ["src/nonce-manager.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const nonces = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const address = "ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5";

test("pending nonces are shared, increment, and roll back on failure", async () => {
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/nonces")) {
      return new Response(JSON.stringify({ next_nonce: "5" }), { headers: { "content-type": "application/json" } });
    }
    throw new Error("unexpected fetch: " + String(url));
  };
  const seen = [];
  const run = (fail = false) =>
    nonces.withPendingNonce(address, "testnet", STACKS_TESTNET, async (nonce) => {
      seen.push(nonce);
      if (fail) throw new Error("broadcast failed");
      return "ok";
    });
  assert.equal(await run(), "ok");
  assert.equal(await run(), "ok");
  await assert.rejects(() => run(true), /broadcast failed/);
  assert.equal(await run(), "ok");
  assert.deepEqual(seen, [5n, 6n, 7n, 7n]);
});
