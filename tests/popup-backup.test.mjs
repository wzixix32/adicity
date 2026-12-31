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
globalThis.browser = { storage: { local, session }, runtime: { getManifest: () => ({ version: "1.3.2" }) } };

function element() {
  return {
    addEventListener() {},
    removeEventListener() {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return true;
      },
    },
    setAttribute() {},
    removeAttribute() {},
    getAttribute() {
      return null;
    },
    textContent: "",
    value: "",
    checked: false,
    disabled: false,
    open: false,
    close() {},
    showModal() {},
    focus() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
}

globalThis.document = {
  getElementById: () => element(),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  documentElement: { lang: "en", dataset: {} },
  body: { appendChild() {} },
  createElement: () => element(),
  createTreeWalker() {
    return { nextNode: () => null };
  },
};
globalThis.window = { addEventListener() {} };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const preferences = new Map();
globalThis.localStorage = {
  getItem: (key) => (preferences.has(key) ? preferences.get(key) : null),
  setItem: (key, value) => preferences.set(key, String(value)),
  removeItem: (key) => preferences.delete(key),
};

const directory = mkdtempSync(join(tmpdir(), "adicity-popup-backup-test-"));
const walletOutfile = join(directory, "wallet.cjs");
const backupOutfile = join(directory, "backup.cjs");
const commonBuild = { bundle: true, format: "cjs", platform: "node", logLevel: "silent", plugins: [argon2TestPlugin()] };
await build({ ...commonBuild, entryPoints: ["src/wallet.ts"], outfile: walletOutfile });
await build({ ...commonBuild, entryPoints: ["src/popup/backup.ts"], outfile: backupOutfile });
const require = createRequire(import.meta.url);
const wallet = require(walletOutfile);
const backup = require(backupOutfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const PASSWORD = "Testpass123!";
const WRONG = "Wrongpass123!";
const PRIVATE_KEY = "11".repeat(32) + "01";
const MAINNET_TOKEN = "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token";
const TESTNET_TOKEN = "SN3VMHXEN64ZZF71JQ5VESXDWTR301XTTXGF4J8F1.sbtc-token::sbtc-token";
const TESTNET_CONTRACT = "SN3VMHXEN64ZZF71JQ5VESXDWTR301XTTXGF4J8F1.custom-token";

async function reset() {
  await local.clear();
  await session.clear();
  preferences.clear();
}

async function createFixtureVault() {
  await reset();
  const phrase = wallet.newMnemonic();
  const summary = await wallet.createVault(phrase, PASSWORD, "testnet", "Backup Wallet");
  const imported = await wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Imported Key", PASSWORD);
  await wallet.selectWallet(summary.id);
  const bookEntry = {
    id: "book-1",
    name: "Treasury",
    address: summary.activeAddress,
    network: "testnet",
  };
  await local.set({
    "adicity.addressBook": [bookEntry],
    "adicity.addressBookImportedIds": { version: 1, importedPrivateAccountIds: [imported.id] },
    "adicity.tokens": { mainnet: [MAINNET_TOKEN], testnet: [TESTNET_TOKEN, TESTNET_CONTRACT + "::custom"] },
    "adicity.nftcollections": { mainnet: [], testnet: [TESTNET_CONTRACT + "::nft"] },
    "adicity.rpc": { mainnet: "https://api.hiro.so", testnet: "http://127.0.0.1:3999" },
    "adicity.gateways": { ipfs: "https://ipfs.io", arweave: "https://arweave.net" },
    "adicity.autolockMinutes": 30,
  });
  preferences.set("adicity.theme", "light");
  return { phrase, summary, imported, bookEntry };
}

test("optional app data selection controls what is collected", async () => {
  const { bookEntry, imported } = await createFixtureVault();
  assert.equal(await backup.collectBackupAppData({ settings: false, addressBook: false, assets: false }), undefined);

  const settingsOnly = await backup.collectBackupAppData({ settings: true, addressBook: false, assets: false });
  assert.deepEqual(Object.keys(settingsOnly), ["settings"]);
  assert.equal(settingsOnly.settings.language, "en");
  assert.equal(settingsOnly.settings.theme, "light");
  assert.equal(settingsOnly.settings.autoLockMinutes, 30);
  assert.equal(settingsOnly.settings.rpc.testnet, "http://127.0.0.1:3999");

  const bookOnly = await backup.collectBackupAppData({ settings: false, addressBook: true, assets: false });
  assert.deepEqual(bookOnly, {
    addressBook: { entries: [bookEntry], importedPrivateAccountIds: [imported.id] },
  });
});

test("app data parsing validates settings, address book, and asset lists", async () => {
  const valid = {
    settings: {
      language: "zh",
      theme: "light",
      autoLockMinutes: 15,
      rpc: { mainnet: "https://api.hiro.so/", testnet: "http://localhost:3999/" },
      gateways: { ipfs: "https://ipfs.io/", arweave: "https://arweave.net" },
    },
    addressBook: {
      entries: [
        { id: "a", name: "Alice", address: "ST3JEA5ZE0YC4MG00SNXG1JYBAHCH3HA1RKF4S49Y", network: "testnet" },
        { id: "bad", name: "Bad", address: "not-an-address", network: "testnet" },
      ],
      importedPrivateAccountIds: ["x", "x", 7],
    },
    assets: {
      tokens: {
        mainnet: [MAINNET_TOKEN, "not-a-contract::asset"],
        testnet: [TESTNET_TOKEN, TESTNET_TOKEN],
      },
      collectibles: { mainnet: [], testnet: [TESTNET_CONTRACT + "::nft", "bad"] },
    },
  };
  const parsed = backup.parseBackupAppData(valid);
  assert.deepEqual(parsed.settings.rpc, { mainnet: "https://api.hiro.so", testnet: "http://localhost:3999" });
  assert.equal(parsed.settings.gateways.ipfs, "https://ipfs.io");
  assert.equal(parsed.addressBook.entries.length, 1);
  assert.deepEqual(parsed.addressBook.importedPrivateAccountIds, ["x"]);
  assert.deepEqual(parsed.assets.tokens, { mainnet: [MAINNET_TOKEN], testnet: [TESTNET_TOKEN] });
  assert.deepEqual(parsed.assets.collectibles, { mainnet: [], testnet: [TESTNET_CONTRACT + "::nft"] });
  assert.equal(backup.parseBackupAppData(undefined), undefined);
  assert.equal(backup.parseBackupAppData({}), undefined);
  assert.deepEqual(backup.backupSections(parsed), ["settings", "addressBook", "assets"]);

  const invalidCases = [
    [{ unknown: true }, /Unsupported app data in backup/],
    [{ settings: { language: "fr", theme: "light", autoLockMinutes: 15, rpc: {}, gateways: {} } }, /Invalid settings in backup/],
    [{ settings: { language: "en", theme: "blue", autoLockMinutes: 15, rpc: {}, gateways: {} } }, /Invalid settings in backup/],
    [{ settings: { language: "en", theme: "light", autoLockMinutes: 7, rpc: {}, gateways: {} } }, /Invalid settings in backup/],
    [
      {
        settings: {
          language: "en",
          theme: "light",
          autoLockMinutes: 15,
          rpc: { mainnet: "", testnet: "https://api.testnet.hiro.so" },
          gateways: { ipfs: "https://ipfs.io", arweave: "https://arweave.net" },
        },
      },
      /Invalid settings in backup/,
    ],
    [
      {
        settings: {
          language: "en",
          theme: "light",
          autoLockMinutes: 15,
          rpc: { mainnet: "https://user:pass@api.hiro.so", testnet: "https://api.testnet.hiro.so" },
          gateways: { ipfs: "https://ipfs.io", arweave: "https://arweave.net" },
        },
      },
      /Invalid settings in backup/,
    ],
    [
      {
        settings: {
          language: "en",
          theme: "light",
          autoLockMinutes: 15,
          rpc: { mainnet: "https://api.hiro.so", testnet: "https://api.testnet.hiro.so" },
          gateways: { ipfs: "http://ipfs.io", arweave: "https://arweave.net" },
        },
      },
      /Invalid settings in backup/,
    ],
    [{ addressBook: { entries: "no" } }, /Invalid address book in backup/],
    [{ addressBook: { entries: [], importedPrivateAccountIds: "x" } }, /Invalid address book in backup/],
    [{ assets: { tokens: [], collectibles: {} } }, /Invalid assets in backup/],
  ];
  for (const [input, pattern] of invalidCases) {
    assert.throws(() => backup.parseBackupAppData(input), pattern);
  }
});

test("applying optional app data writes settings, address book, and asset lists", async () => {
  await reset();
  preferences.set("adicity.theme", "dark");
  preferences.set("adicity.lang", "en");
  const appData = backup.parseBackupAppData({
    settings: {
      language: "zh",
      theme: "light",
      autoLockMinutes: 30,
      rpc: { mainnet: "https://api.hiro.so", testnet: "http://127.0.0.1:3999" },
      gateways: { ipfs: "https://ipfs.io", arweave: "https://arweave.net" },
    },
    addressBook: {
      entries: [{ id: "a", name: "Alice", address: "ST3JEA5ZE0YC4MG00SNXG1JYBAHCH3HA1RKF4S49Y", network: "testnet" }],
      importedPrivateAccountIds: ["p1"],
    },
    assets: {
      tokens: { mainnet: [MAINNET_TOKEN], testnet: [TESTNET_TOKEN] },
      collectibles: { mainnet: [], testnet: [TESTNET_CONTRACT + "::nft"] },
    },
  });
  await backup.applyBackupAppData(appData);
  assert.deepEqual(local.data.get("adicity.rpc"), { mainnet: "https://api.hiro.so", testnet: "http://127.0.0.1:3999" });
  assert.deepEqual(local.data.get("adicity.gateways"), { ipfs: "https://ipfs.io", arweave: "https://arweave.net" });
  assert.equal(local.data.get("adicity.autolockMinutes"), 30);
  assert.equal(preferences.get("adicity.theme"), "light");
  assert.equal(preferences.get("adicity.lang"), "zh");
  assert.equal(local.data.get("adicity.addressBook").length, 1);
  assert.deepEqual(local.data.get("adicity.addressBookImportedIds"), { version: 1, importedPrivateAccountIds: ["p1"] });
  assert.deepEqual(local.data.get("adicity.tokens"), { mainnet: [MAINNET_TOKEN], testnet: [TESTNET_TOKEN] });
  assert.deepEqual(local.data.get("adicity.nftcollections"), { mainnet: [], testnet: [TESTNET_CONTRACT + "::nft"] });
  await backup.applyBackupAppData(undefined);
});

test("backup export and restore round-trip the vault and selected app data", async () => {
  const { phrase, summary, imported } = await createFixtureVault();
  const selection = { settings: true, addressBook: true, assets: true };
  const { filename, json } = await backup.exportBackup(selection, "1.3.2");
  assert.match(filename, /^adicity-vault-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const raw = JSON.parse(json);
  assert.equal(raw.format, "adicity-vault-backup");
  assert.equal(raw.formatVersion, 1);
  assert.equal(raw.appVersion, "1.3.2");
  assert.deepEqual(Object.keys(raw.appData), ["settings", "addressBook", "assets"]);
  assert.ok(!json.includes(phrase));
  assert.ok(!json.includes(PRIVATE_KEY));
  assert.ok(!json.includes(PASSWORD));

  await reset();
  preferences.set("adicity.lang", "en");
  const prepared = await backup.prepareBackupImport(json);
  assert.deepEqual(prepared.sections, ["settings", "addressBook", "assets"]);
  await assert.rejects(() => backup.restoreBackup(prepared, ""), /Enter password/);
  await assert.rejects(() => backup.restoreBackup(prepared, WRONG, { replaceExisting: false }), /Incorrect password/);
  assert.equal(local.data.get("adicity.vault"), undefined);

  await backup.restoreBackup(prepared, PASSWORD, { replaceExisting: false });
  const restored = await wallet.getVaultView();
  assert.equal(restored.wallets[0].name, "Backup Wallet");
  assert.equal(restored.privateAccounts[0].id, imported.id);
  assert.equal(await wallet.exportPrivateKey(PASSWORD, imported.id), PRIVATE_KEY);
  assert.equal(await wallet.exportMnemonic(PASSWORD), phrase);
  assert.equal(local.data.get("adicity.autolockMinutes"), 30);
  assert.equal(preferences.get("adicity.theme"), "light");
  assert.equal(preferences.get("adicity.lang"), "en");
  assert.equal(local.data.get("adicity.addressBook")[0].name, "Treasury");
  assert.equal(local.data.get("adicity.addressBookImportedIds").importedPrivateAccountIds[0], imported.id);
  assert.deepEqual(local.data.get("adicity.tokens"), { mainnet: [MAINNET_TOKEN], testnet: [TESTNET_TOKEN, TESTNET_CONTRACT + "::custom"] });
  assert.deepEqual(local.data.get("adicity.nftcollections"), { mainnet: [], testnet: [TESTNET_CONTRACT + "::nft"] });
  assert.equal([...session.data.keys()].sort().join(","), ["adicity.session.expiresAt", "adicity.session.metadataKey"].sort().join(","));
  assert.ok(
    session.data.get("adicity.session.expiresAt") > Date.now() + 28 * 60 * 1000,
    "session should use the restored 30-minute auto-lock"
  );
  assert.equal(summary.id, restored.wallets[0].id);
});
