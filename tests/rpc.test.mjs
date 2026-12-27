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

const directory = mkdtempSync(join(tmpdir(), "adicity-rpc-test-"));
const outfile = join(directory, "rpc.cjs");
await build({ entryPoints: ["src/rpc.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const rpc = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("RPC configuration accepts HTTPS and loopback HTTP only", async () => {
  await local.clear();
  assert.deepEqual(await rpc.getRpcConfig(), {
    mainnet: "https://api.hiro.so",
    testnet: "https://api.testnet.hiro.so",
  });
  const config = await rpc.setRpcConfig({
    mainnet: "https://rpc.example/",
    testnet: "http://127.0.0.1:8898/proxy",
  });
  assert.deepEqual(config, { mainnet: "https://rpc.example", testnet: "http://127.0.0.1:8898/proxy" });
  await assert.rejects(() => rpc.setRpcConfig({ mainnet: "http://rpc.example", testnet: "" }), /http is only allowed/i);
  assert.deepEqual(
    rpc.sanitizeRpcConfig({
      mainnet: "http://rpc.example",
      testnet: "https://rpc.example",
    }),
    { mainnet: "https://api.hiro.so", testnet: "https://rpc.example" }
  );
  assert.deepEqual(await rpc.setRpcConfig({ mainnet: "", testnet: "" }), {
    mainnet: "https://api.hiro.so",
    testnet: "https://api.testnet.hiro.so",
  });
});
