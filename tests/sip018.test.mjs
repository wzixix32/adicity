import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { argon2TestPlugin } from "./argon2-test-stub.mjs";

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

const directory = mkdtempSync(join(tmpdir(), "adicity-sip018-test-"));
const walletFile = join(directory, "wallet.cjs");
const sip018File = join(directory, "sip018.cjs");
await build({
  entryPoints: ["src/wallet.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile: walletFile,
  logLevel: "silent",
  plugins: [argon2TestPlugin()],
});
await build({
  entryPoints: ["src/sip018.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile: sip018File,
  logLevel: "silent",
  plugins: [argon2TestPlugin()],
});
const wallet = createRequire(import.meta.url)(walletFile);
const sip018 = createRequire(import.meta.url)(sip018File);
after(() => rmSync(directory, { recursive: true, force: true }));

const PASSWORD = "Testpass123!";
const MESSAGE_HEX = "0x0d0000000568656c6c6f";
const LOGIN_HEX = "0x0d000000056c6f67696e";

test("signs SIP-018 input with active-network chain-id and supports additional domain fields", async () => {
  await wallet.createVault(wallet.newMnemonic(), PASSWORD, "testnet", "Test Wallet");
  const base = { name: "Adicity", version: "1.0.0", message: MESSAGE_HEX };
  const plain = await sip018.signSip018Input(PASSWORD, base);
  assert.match(plain.signature, /^[0-9a-f]{130}$/i);
  assert.match(plain.publicKey, /^[0-9a-f]{66}$/i);
  assert.equal(plain.encoded.length, 140);
  assert.equal(plain.address, (await wallet.getActiveAccount()).address);

  const withExtra = await sip018.signSip018Input(PASSWORD, {
    ...base,
    additionalFields: JSON.stringify({ purpose: LOGIN_HEX }),
  });
  assert.match(withExtra.signature, /^[0-9a-f]{130}$/i);
  assert.notEqual(withExtra.signature, plain.signature);

  await assert.rejects(() => sip018.signSip018Input(PASSWORD, { ...base, name: "" }), /Domain name is required/);
  await assert.rejects(() => sip018.signSip018Input(PASSWORD, { ...base, message: "nothex" }), /hex-encoded Clarity data/);
  await assert.rejects(
    () => sip018.signSip018Input(PASSWORD, { ...base, additionalFields: JSON.stringify({ "chain-id": "0x01" }) }),
    /reserved/
  );
});
