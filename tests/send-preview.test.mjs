import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddressFromPrivateKey, privateKeyToPublic, publicKeyToHex } from "@stacks/transactions";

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

globalThis.browser = { storage: { local: memoryArea(), session: memoryArea() } };
const directory = mkdtempSync(join(tmpdir(), "adicity-send-preview-test-"));
const outfile = join(directory, "send.cjs");
await build({ entryPoints: ["src/send.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const send = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const privateKey = "11".repeat(32) + "01";
const address = getAddressFromPrivateKey(privateKey, "testnet");
const account = { address, publicKey: publicKeyToHex(privateKeyToPublic(privateKey)), network: "testnet" };

test("custom fees are previewed without network access", async () => {
  globalThis.fetch = () => {
    throw new Error("unexpected network access");
  };
  assert.equal(await send.previewStxTransfer(address, "1000", account, { fee: "1234" }), "1234");
  const contract = address + ".sbtc-token";
  assert.equal(await send.previewSip10Transfer(contract, address, "1000", "sbtc-token", account, { fee: "1234" }), "1234");
  assert.equal(await send.previewNftTransfer(contract, "sbtc-token", "1", address, account, { fee: "1234" }), "1234");
  await assert.rejects(() => send.previewStxTransfer("not-an-address", "1000", account, { fee: "1" }), /Invalid Stacks recipient address/);
});
