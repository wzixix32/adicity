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

const directory = mkdtempSync(join(tmpdir(), "adicity-vault-backup-test-"));
const walletOutfile = join(directory, "wallet.cjs");
const backupOutfile = join(directory, "vault-backup.cjs");
const commonBuild = { bundle: true, format: "cjs", platform: "node", logLevel: "silent", plugins: [argon2TestPlugin()] };
await build({ ...commonBuild, entryPoints: ["src/wallet.ts"], outfile: walletOutfile });
await build({ ...commonBuild, entryPoints: ["src/vault-backup.ts"], outfile: backupOutfile });
const require = createRequire(import.meta.url);
const wallet = require(walletOutfile);
const backup = require(backupOutfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const PASSWORD = "Testpass123!";
const WRONG = "Wrongpass123!";
const PRIVATE_KEY = "11".repeat(32) + "01";

async function resetStorage() {
  await local.clear();
  await session.clear();
}

function storedVault() {
  return local.data.get("adicity.vault");
}

async function newVault(name = "Test Wallet") {
  await resetStorage();
  const phrase = wallet.newMnemonic();
  const summary = await wallet.createVault(phrase, PASSWORD, "testnet", name);
  return { phrase, summary, walletId: summary.id, account: await wallet.getActiveAccount() };
}

async function backupJsonFor(vault, appData) {
  const { json } = await backup.createVaultBackupJson({
    vault,
    ...(appData !== undefined ? { appData } : {}),
    appVersion: "1.3.2",
    createdAt: "2026-12-30T00:00:00.000Z",
  });
  return json;
}

async function validEncryptedVault() {
  const previous = globalThis.browser;
  const tempLocal = memoryArea();
  const tempSession = memoryArea();
  globalThis.browser = { storage: { local: tempLocal, session: tempSession } };
  try {
    await wallet.createVault(wallet.newMnemonic(), PASSWORD, "testnet", "Temp Vault");
    return await wallet.exportEncryptedVault();
  } finally {
    globalThis.browser = previous;
  }
}

const metadataEncoder = new TextEncoder();
const metadataDecoder = new TextDecoder();
const METADATA_AAD = "adicity:v3:metadata";

async function readEncryptedMetadata() {
  const envelope = structuredClone(local.data.get("adicity.vault"));
  const metadataKey = session.data.get("adicity.session.metadataKey");
  const key = await crypto.subtle.importKey("raw", new Uint8Array(Buffer.from(metadataKey, "base64")), { name: "AES-GCM" }, false, [
    "decrypt",
    "encrypt",
  ]);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(Buffer.from(envelope.metadata.iv, "base64")),
      additionalData: metadataEncoder.encode(METADATA_AAD),
    },
    key,
    new Uint8Array(Buffer.from(envelope.metadata.ciphertext, "base64"))
  );
  return { envelope, key, payload: JSON.parse(metadataDecoder.decode(plaintext)) };
}

async function writeEncryptedMetadata(envelope, key, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: metadataEncoder.encode(METADATA_AAD) },
    key,
    metadataEncoder.encode(JSON.stringify(payload))
  );
  envelope.metadata = {
    iv: Buffer.from(iv).toString("base64"),
    ciphertext: Buffer.from(new Uint8Array(ciphertext)).toString("base64"),
  };
  local.data.set("adicity.vault", envelope);
}

test("backup files round-trip the encrypted vault and optional app data without secrets", async () => {
  const { phrase } = await newVault("Round Trip");
  const imported = await wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Imported", PASSWORD);
  await wallet.lockVault();
  const encrypted = await wallet.exportEncryptedVault();
  assert.equal(encrypted.version, 3);
  assert.equal(encrypted.wallets, undefined);
  assert.deepEqual([...session.data.keys()], []);

  const appData = {
    settings: {
      language: "zh",
      theme: "light",
      autoLockMinutes: 30,
      rpc: { mainnet: "https://api.hiro.so", testnet: "https://api.testnet.hiro.so" },
      gateways: { ipfs: "https://ipfs.io", arweave: "https://arweave.net" },
    },
    addressBook: { entries: [], importedPrivateAccountIds: [] },
    assets: { tokens: { mainnet: [], testnet: [] }, collectibles: { mainnet: [], testnet: [] } },
  };
  const json = await backupJsonFor(encrypted, appData);
  assert.ok(!json.includes(PASSWORD));
  assert.ok(!json.includes(phrase));
  assert.ok(!json.includes(PRIVATE_KEY));
  assert.ok(!json.includes(imported.address));

  const parsed = await backup.parseVaultBackupJson(json);
  assert.deepEqual(parsed.vault, encrypted);
  assert.deepEqual(parsed.appData, appData);
  assert.equal(parsed.appVersion, "1.3.2");
  assert.equal(parsed.createdAt, "2026-12-30T00:00:00.000Z");

  const reformatted = JSON.stringify(JSON.parse(json), null, 4);
  assert.deepEqual((await backup.parseVaultBackupJson(reformatted)).vault, encrypted);

  const vaultOnlyJson = await backupJsonFor(encrypted);
  const vaultOnly = await backup.parseVaultBackupJson(vaultOnlyJson);
  assert.deepEqual(vaultOnly.vault, encrypted);
  assert.equal("appData" in vaultOnly, false);
});

test("backup checksums reject edited fields and envelope validation rejects malformed files", async () => {
  await newVault();
  const encrypted = await wallet.exportEncryptedVault();
  const json = await backupJsonFor(encrypted, { settings: { nested: true } });
  const file = JSON.parse(json);
  const reencode = (value) => JSON.stringify(value, null, 2);

  for (const mutate of [
    (entry) => {
      entry.createdAt = "2026-12-31T00:00:00.000Z";
    },
    (entry) => {
      entry.appData.settings.nested = false;
    },
    (entry) => {
      entry.vault.metadata.ciphertext = "AAAA";
    },
    (entry) => {
      entry.checksum = "sha256:" + "0".repeat(64);
    },
  ]) {
    const copy = structuredClone(file);
    mutate(copy);
    await assert.rejects(() => backup.parseVaultBackupJson(reencode(copy)), /corrupted or was modified/);
  }

  await assert.rejects(() => backup.parseVaultBackupJson("not json"), /Invalid backup file/);
  await assert.rejects(() => backup.parseVaultBackupJson(" ".repeat(backup.VAULT_BACKUP_MAX_BYTES + 1)), /too large/);
  await assert.rejects(() => backup.parseVaultBackupJson(null), /Invalid backup file/);
  await assert.rejects(() => backup.parseVaultBackupJson(JSON.stringify({ ...file, format: "other" })), /Not an Adicity backup file/);
  await assert.rejects(
    () => backup.parseVaultBackupJson(JSON.stringify({ ...file, formatVersion: 2 })),
    /Unsupported backup format version/
  );
  await assert.rejects(
    () => backup.parseVaultBackupJson(JSON.stringify({ ...file, vaultVersion: 2 })),
    /Unsupported vault version in backup/
  );
  await assert.rejects(() => backup.parseVaultBackupJson(JSON.stringify({ ...file, createdAt: "" })), /Invalid backup metadata/);
  await assert.rejects(
    () => backup.parseVaultBackupJson(JSON.stringify({ ...file, vault: { ...file.vault, version: 2 } })),
    /Invalid vault data in backup/
  );
  await assert.rejects(() => backup.parseVaultBackupJson(JSON.stringify({ ...file, appData: [] })), /Invalid app data in backup/);

  await assert.rejects(() => backup.createVaultBackupJson({ vault: { version: 2 } }), /Invalid vault data in backup/);
  await assert.rejects(
    () => backup.createVaultBackupJson({ vault: encrypted, appData: "x".repeat(backup.VAULT_BACKUP_MAX_BYTES) }),
    /Backup file is too large/
  );
});

test("importing a backup restores the full vault and starts a session", async () => {
  const { phrase, summary } = await newVault("Vault A");
  const imported = await wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Imported A", PASSWORD);
  const encrypted = await wallet.exportEncryptedVault();
  await resetStorage();

  await assert.rejects(() => wallet.importEncryptedVault(encrypted, WRONG), /Incorrect password/);
  assert.equal(await wallet.hasVault(), false);
  assert.equal(session.data.size, 0);

  const restored = await wallet.importEncryptedVault(encrypted, PASSWORD);
  assert.equal(restored, undefined);
  assert.deepEqual(storedVault(), encrypted);
  assert.deepEqual([...session.data.keys()].sort(), ["adicity.session.expiresAt", "adicity.session.metadataKey"].sort());
  const view = await wallet.getVaultView();
  assert.equal(view.wallets.length, 1);
  assert.equal(view.wallets[0].accounts[0].address, summary.activeAddress);
  assert.equal(view.privateAccounts.length, 1);
  assert.equal(view.privateAccounts[0].id, imported.id);
  await wallet.selectWallet(summary.id);
  assert.equal(await wallet.exportMnemonic(PASSWORD), phrase);
  assert.equal(await wallet.exportPrivateKey(PASSWORD, imported.id), PRIVATE_KEY);
});

test("replacing an existing vault requires explicit permission and leaves it untouched on failure", async () => {
  const { phrase: phraseA, summary: summaryA } = await newVault("Vault A");
  const encryptedA = await wallet.exportEncryptedVault();
  await resetStorage();
  const { phrase: phraseB, summary: summaryB } = await newVault("Vault B");
  const encryptedB = await wallet.exportEncryptedVault();
  await wallet.unlockVault(PASSWORD);

  await assert.rejects(() => wallet.importEncryptedVault(encryptedA, PASSWORD), /A vault already exists/);
  assert.deepEqual(storedVault(), encryptedB);
  assert.equal((await wallet.getVaultView()).wallets[0].name, "Vault B");

  await assert.rejects(() => wallet.importEncryptedVault(encryptedA, WRONG, { replaceExisting: true }), /Incorrect password/);
  assert.deepEqual(storedVault(), encryptedB);
  assert.equal((await wallet.getVaultView()).wallets[0].name, "Vault B");

  const restored = await wallet.importEncryptedVault(encryptedA, PASSWORD, { replaceExisting: true });
  assert.equal(restored.id, summaryA.id);
  assert.deepEqual(storedVault(), encryptedA);
  assert.equal((await wallet.getVaultView()).wallets[0].name, "Vault A");
  assert.equal(await wallet.exportMnemonic(PASSWORD), phraseA);
  assert.notEqual(phraseA, phraseB);
  assert.notEqual(summaryA.id, summaryB.id);
});

test("unsupported local vaults are never replaced by an import", async () => {
  const encrypted = await validEncryptedVault();
  await resetStorage();
  const unsupported = { version: 2, kdf: {}, metadata: {} };
  local.data.set("adicity.vault", unsupported);
  await assert.rejects(() => wallet.exportEncryptedVault(), /Unsupported vault format/);
  await assert.rejects(() => wallet.importEncryptedVault(encrypted, PASSWORD, { replaceExisting: true }), /Unsupported vault format/);
  assert.deepEqual(local.data.get("adicity.vault"), unsupported);
  assert.equal(session.data.size, 0);
});

test("imports verify every encrypted secret before replacing the vault", async () => {
  await resetStorage();
  await wallet.createVault(wallet.newMnemonic(), PASSWORD, "testnet", "First");
  await wallet.addWallet(wallet.newMnemonic(), "testnet", "Second", PASSWORD);
  const { envelope, key, payload } = await readEncryptedMetadata();
  const inactive = payload.wallets.find((entry) => entry.name === "First");
  inactive.ciphertext = inactive.ciphertext.slice(0, -1) + "A";
  await writeEncryptedMetadata(envelope, key, payload);
  const tampered = await wallet.exportEncryptedVault();
  const json = await backupJsonFor(tampered);
  const parsed = await backup.parseVaultBackupJson(json);

  await resetStorage();
  await wallet.createVault(wallet.newMnemonic(), PASSWORD, "testnet", "Vault B");
  const encryptedB = await wallet.exportEncryptedVault();
  await wallet.unlockVault(PASSWORD);
  await assert.rejects(() => wallet.importEncryptedVault(parsed.vault, PASSWORD, { replaceExisting: true }), /Vault data is corrupted/);
  assert.deepEqual(storedVault(), encryptedB);
  assert.equal((await wallet.getVaultView()).wallets[0].name, "Vault B");
});

test("private-key-only vaults can be exported and restored", async () => {
  await resetStorage();
  const created = await wallet.createVaultFromPrivateKey(PRIVATE_KEY, PASSWORD, "testnet", "Imported Only");
  const encrypted = await wallet.exportEncryptedVault();
  await resetStorage();
  const restored = await wallet.importEncryptedVault(encrypted, PASSWORD);
  assert.equal(restored, undefined);
  const view = await wallet.getVaultView();
  assert.equal(view.wallets.length, 0);
  assert.equal(view.privateAccounts.length, 1);
  assert.equal(view.privateAccounts[0].id, created.id);
  assert.equal(await wallet.exportPrivateKey(PASSWORD), PRIVATE_KEY);
});
