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
const directory = mkdtempSync(join(tmpdir(), "adicity-wallet-kdf-test-"));
const outfile = join(directory, "wallet.cjs");
await build({ entryPoints: ["src/wallet.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const wallet = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("v3 vaults derive and decrypt with Argon2id", async () => {
  const password = "Testpass123!";
  const phrase = wallet.newMnemonic();
  const created = await wallet.createVault(phrase, password, "testnet", "Argon2 Wallet");
  const envelope = local.data.get("adicity.vault");
  assert.equal(envelope.version, 3);
  assert.equal(envelope.kdf.algorithm, "Argon2id");
  assert.equal(envelope.kdf.memoryKiB, 64 * 1024);
  assert.equal(envelope.kdf.iterations, 3);
  assert.equal(envelope.kdf.parallelism, 1);
  assert.equal(Buffer.from(envelope.kdf.salt, "base64").length, 16);
  await wallet.lockVault();
  const unlocked = await wallet.unlockVault(password);
  assert.equal(unlocked.id, created.id);
  assert.equal((await wallet.getActiveWalletSummary()).id, created.id);
});
