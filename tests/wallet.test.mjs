import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddressFromPrivateKey, privateKeyToPublic, publicKeyToHex } from "@stacks/transactions";
import { base58check } from "@scure/base";
import { sha256 } from "@noble/hashes/sha256";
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
    async clear() { data.clear(); },
  };
}

const local = memoryArea();
const session = memoryArea();
globalThis.browser = { storage: { local, session } };

const directory = mkdtempSync(join(tmpdir(), "adicity-wallet-test-"));
const outfile = join(directory, "wallet.cjs");
await build({ entryPoints: ["src/wallet.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent", plugins: [argon2TestPlugin()] });
const wallet = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const PASSWORD = "Testpass123!";
const WRONG = "Wrongpass123!";
const NEW_PASSWORD = "Newpass456!";
const DEFAULT_PATH = "m/44'/5757'/0'/0/0";
const PRIVATE_SECRET = "11".repeat(32);
const PRIVATE_KEY = `${PRIVATE_SECRET}01`;
const PRIVATE_ADDRESS = getAddressFromPrivateKey(PRIVATE_KEY, "testnet");
const UNCOMPRESSED_PRIVATE_ADDRESS = getAddressFromPrivateKey(PRIVATE_SECRET, "testnet");

function wifFor(privateKey, version, compressed) {
  const secret = Uint8Array.from(Buffer.from(privateKey.slice(0, 64), "hex"));
  const payload = new Uint8Array(secret.length + 1 + (compressed ? 1 : 0));
  payload[0] = version;
  payload.set(secret, 1);
  if (compressed) payload[payload.length - 1] = 1;
  return base58check(sha256).encode(payload);
}

async function resetStorage() {
  await local.clear();
  await session.clear();
}

function storedVault() {
  return local.data.get("adicity.vault");
}

async function newMnemonicVault() {
  await resetStorage();
  const phrase = wallet.newMnemonic();
  const summary = await wallet.createVault(phrase, PASSWORD, "testnet", "Test Wallet");
  return { phrase, summary, walletId: summary.id, account: await wallet.getActiveAccount() };
}

const metadataEncoder = new TextEncoder();
const metadataDecoder = new TextDecoder();
const METADATA_AAD = "adicity:v3:metadata";

function bytesToBase64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

function base64ToBytes(value) {
  return new Uint8Array(Buffer.from(value, "base64"));
}

async function readEncryptedMetadata() {
  const envelope = structuredClone(local.data.get("adicity.vault"));
  const metadataKey = session.data.get("adicity.session.metadataKey");
  const key = await crypto.subtle.importKey(
    "raw",
    base64ToBytes(metadataKey),
    { name: "AES-GCM" },
    false,
    ["decrypt", "encrypt"]
  );
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64ToBytes(envelope.metadata.iv),
      additionalData: metadataEncoder.encode(METADATA_AAD),
    },
    key,
    base64ToBytes(envelope.metadata.ciphertext)
  );
  return { envelope, key, payload: JSON.parse(metadataDecoder.decode(plaintext)) };
}

async function writeEncryptedMetadata(envelope, key, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: metadataEncoder.encode(METADATA_AAD),
    },
    key,
    metadataEncoder.encode(JSON.stringify(payload))
  );
  envelope.metadata = { iv: bytesToBase64(iv), ciphertext: bytesToBase64(ciphertext) };
  local.data.set("adicity.vault", envelope);
}

test("vault unlock stores only the session expiry and metadata key, never seed or vault key", async () => {
  const { phrase, account } = await newMnemonicVault();
  assert.equal(storedVault().version, 3);
  assert.equal(storedVault().kdf.algorithm, "Argon2id");
  assert.equal(storedVault().kdf.memoryKiB, 64 * 1024);
  assert.equal(storedVault().kdf.iterations, 3);
  assert.equal(storedVault().kdf.parallelism, 1);
  assert.equal(storedVault().wallets, undefined);
  assert.ok(!JSON.stringify(storedVault()).includes(account.address));
  assert.deepEqual([...session.data.keys()].sort(), ["adicity.session.expiresAt", "adicity.session.metadataKey"].sort());
  assert.ok(!JSON.stringify([...local.data.values()]).includes(phrase));
  await wallet.lockVault();
  assert.equal(session.data.size, 0);
  await wallet.unlockVault(PASSWORD);
  assert.deepEqual([...session.data.keys()].sort(), ["adicity.session.expiresAt", "adicity.session.metadataKey"].sort());
  await wallet.lockVault();
  await assert.rejects(() => wallet.unlockVault(WRONG), /Incorrect password/);
});

test("v3 refuses weakened Argon2id parameters", async () => {
  await newMnemonicVault();
  const envelope = structuredClone(storedVault());
  envelope.kdf.iterations = 2;
  local.data.set("adicity.vault", envelope);
  assert.equal(await wallet.hasVault(), true);
  await assert.rejects(() => wallet.unlockVault(PASSWORD), /Unsupported vault format/);
  assert.deepEqual(storedVault(), envelope);
  await resetStorage();
});

test("creating over an existing vault never replaces it", async () => {
  await newMnemonicVault();
  const before = structuredClone(storedVault());
  await assert.rejects(() => wallet.createVault(wallet.newMnemonic(), PASSWORD, "testnet"), /A vault already exists/);
  await assert.rejects(() => wallet.createVaultFromPrivateKey(PRIVATE_KEY, PASSWORD, "testnet"), /A vault already exists/);
  assert.deepEqual(storedVault(), before);
});

test("new and changed passwords must meet the UTF-8 bit-length floor", async () => {
  await resetStorage();
  await assert.rejects(
    () => wallet.createVault(wallet.newMnemonic(), "1234567", "testnet", "Too Short"),
    /at least 64 bits when encoded as UTF-8/
  );
  await assert.rejects(
    () => wallet.createVaultFromPrivateKey(PRIVATE_KEY, "😀", "testnet", "Too Short"),
    /at least 64 bits when encoded as UTF-8/
  );
  await wallet.createVault(wallet.newMnemonic(), PASSWORD, "testnet", "Test Wallet");
  await assert.rejects(
    () => wallet.changePassword(PASSWORD, "ééé"),
    /at least 64 bits when encoded as UTF-8/
  );
  await wallet.changePassword(PASSWORD, NEW_PASSWORD);
  await wallet.verifyVaultPassword(NEW_PASSWORD);
});

test("unsupported stored vaults are never treated as absent", async () => {
  await resetStorage();
  const existing = { version: 2, kdf: { algorithm: "PBKDF2-SHA256", salt: "c2FsdA==", iterations: 600000 } };
  local.data.set("adicity.vault", structuredClone(existing));
  assert.equal(await wallet.hasVault(), true);
  await assert.rejects(() => wallet.unlockVault(PASSWORD), /Unsupported vault format/);
  await assert.rejects(() => wallet.createVault(wallet.newMnemonic(), PASSWORD, "testnet"), /Unsupported vault format/);
  await assert.rejects(() => wallet.createVaultFromPrivateKey(PRIVATE_KEY, PASSWORD, "testnet"), /Unsupported vault format/);
  assert.deepEqual(local.data.get("adicity.vault"), existing);
  await resetStorage();
});

test("signing uses the active context and requires the password", async () => {
  const { account } = await newMnemonicVault();
  await assert.rejects(() => wallet.verifyVaultPassword(WRONG), /Incorrect password/);
  await wallet.verifyVaultPassword(PASSWORD);
  await assert.rejects(() => wallet.getSigningCredentials(WRONG), /Incorrect password/);
  const credentials = await wallet.getSigningCredentials(PASSWORD);
  assert.equal(credentials.address, account.address);
  assert.match(credentials.privateKey, /^[0-9a-f]{64}(01)?$/);
});

test("network switching follows the active derived or private account", async () => {
  const { walletId, account } = await newMnemonicVault();
  const mainnet = await wallet.setNetwork("mainnet");
  assert.ok(mainnet[0].address.startsWith("SP"));
  assert.equal(mainnet[0].publicKey, account.publicKey);
  await wallet.setNetwork("testnet");
  assert.equal((await wallet.getActiveAccount()).address, account.address);

  const imported = await wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Imported", PASSWORD);
  assert.equal(imported.type, "private");
  const privateMainnet = await wallet.setNetwork("mainnet");
  assert.ok(privateMainnet[0].address.startsWith("SP"));
  const credentials = await wallet.getSigningCredentials(PASSWORD);
  assert.equal(credentials.network, "mainnet");
  assert.ok(credentials.address.startsWith("SP"));
  await wallet.selectWallet(walletId);
  assert.ok((await wallet.getActiveWalletSummary()).activeAddress.startsWith("ST"));
});

test("signing credentials stay bound to an approved address", async () => {
  const { walletId } = await newMnemonicVault();
  const approved = await wallet.getActiveAccount();
  const expected = await wallet.getSigningCredentials(PASSWORD);
  const imported = await wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Imported", PASSWORD);

  const forDerived = await wallet.getSigningCredentialsForAddress(PASSWORD, approved.address, approved.network);
  assert.equal(forDerived.privateKey, expected.privateKey);
  assert.equal(forDerived.address, approved.address);
  const forPrivate = await wallet.getSigningCredentialsForAddress(PASSWORD, imported.address, imported.network);
  assert.equal(forPrivate.privateKey, PRIVATE_KEY);
  await assert.rejects(
    () => wallet.getSigningCredentialsForAddress(WRONG, approved.address, approved.network),
    /Incorrect password/
  );
  await assert.rejects(
    () => wallet.getSigningCredentialsForAddress(PASSWORD, approved.address, "mainnet"),
    /Account not found/
  );

  await wallet.selectAccount(imported.id);
  const afterSwitch = await wallet.getSigningCredentialsForAddress(PASSWORD, approved.address, approved.network);
  assert.equal(afterSwitch.privateKey, expected.privateKey);
  assert.equal((await wallet.getActiveAccount()).id, imported.id);
  await wallet.selectWallet(walletId);
});

test("private-key accounts are isolated from mnemonic wallets", async () => {
  const { phrase, walletId, account } = await newMnemonicVault();
  await assert.rejects(() => wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Imported", WRONG), /Incorrect password/);
  const imported = await wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Imported", PASSWORD);
  assert.equal(imported.type, "private");
  assert.equal(await wallet.getActiveWalletSummary(), undefined);
  assert.equal((await wallet.getActiveAccount()).id, imported.id);
  await assert.rejects(() => wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Again", PASSWORD), /already exists/);
  await assert.rejects(() => wallet.exportMnemonic(PASSWORD), /mnemonic wallets/);
  await assert.rejects(() => wallet.addDerivedAccount(DEFAULT_PATH, "Nope", PASSWORD), /Wallet not found/);
  assert.equal(await wallet.exportPrivateKey(PASSWORD), PRIVATE_KEY);
  const credentials = await wallet.getSigningCredentials(PASSWORD);
  assert.equal(credentials.privateKey, PRIVATE_KEY);
  assert.equal(credentials.address, PRIVATE_ADDRESS);
  let view = await wallet.getVaultView();
  assert.equal(view.privateAccounts.length, 1);
  assert.equal(view.wallets[0].accounts.length, 1);

  await wallet.selectWallet(walletId);
  assert.equal(await wallet.exportMnemonic(PASSWORD), phrase);
  await wallet.removeAccount(imported.id, PASSWORD);
  assert.equal((await wallet.getActiveAccount()).id, account.id);
  view = await wallet.getVaultView();
  assert.equal(view.privateAccounts.length, 0);
});

test("private keys preserve compressed and uncompressed forms", async () => {
  assert.notEqual(PRIVATE_ADDRESS, UNCOMPRESSED_PRIVATE_ADDRESS);

  await resetStorage();
  const uncompressedHex = await wallet.createVaultFromPrivateKey(PRIVATE_SECRET, PASSWORD, "testnet", "Uncompressed Hex");
  assert.equal(uncompressedHex.address, UNCOMPRESSED_PRIVATE_ADDRESS);
  assert.equal(uncompressedHex.publicKey, publicKeyToHex(privateKeyToPublic(PRIVATE_SECRET)));
  assert.equal(await wallet.exportPrivateKey(PASSWORD), PRIVATE_SECRET);
  const credentials = await wallet.getSigningCredentials(PASSWORD);
  assert.equal(credentials.address, UNCOMPRESSED_PRIVATE_ADDRESS);
  assert.equal(credentials.privateKey, PRIVATE_SECRET);
  assert.equal(credentials.publicKey, publicKeyToHex(privateKeyToPublic(PRIVATE_SECRET)));

  await resetStorage();
  const compressedHex = await wallet.createVaultFromPrivateKey(PRIVATE_KEY, PASSWORD, "testnet", "Compressed Hex");
  assert.equal(compressedHex.address, PRIVATE_ADDRESS);
  assert.equal(await wallet.exportPrivateKey(PASSWORD), PRIVATE_KEY);

  for (const [version, compressed, expectedKey, expectedAddress] of [
    [0x80, true, PRIVATE_KEY, PRIVATE_ADDRESS],
    [0x80, false, PRIVATE_SECRET, UNCOMPRESSED_PRIVATE_ADDRESS],
    [0xef, true, PRIVATE_KEY, PRIVATE_ADDRESS],
    [0xef, false, PRIVATE_SECRET, UNCOMPRESSED_PRIVATE_ADDRESS],
  ]) {
    await resetStorage();
    const wif = wifFor(PRIVATE_KEY, version, compressed);
    const imported = await wallet.createVaultFromPrivateKey(wif, PASSWORD, "testnet", "Imported WIF");
    assert.equal(imported.address, expectedAddress);
    assert.equal(imported.publicKey, publicKeyToHex(privateKeyToPublic(expectedKey)));
    assert.equal(await wallet.exportPrivateKey(PASSWORD), expectedKey);
  }
  await resetStorage();
  const valid = wifFor(PRIVATE_KEY, 0x80, true);
  const bad = valid.slice(0, -1) + (valid.endsWith("1") ? "2" : "1");
  await assert.rejects(() => wallet.createVaultFromPrivateKey(bad, PASSWORD, "testnet", "Bad"), /Invalid Stacks private key/);
});

test("a private-key vault has no mnemonic wallet and can be extended later", async () => {
  await resetStorage();
  const created = await wallet.createVaultFromPrivateKey(PRIVATE_KEY, PASSWORD, "testnet", "Imported Only");
  assert.equal(created.type, "private");
  assert.equal(created.address, PRIVATE_ADDRESS);
  let view = await wallet.getVaultView();
  assert.equal(view.wallets.length, 0);
  assert.equal(view.privateAccounts.length, 1);
  assert.equal(await wallet.getActiveWalletSummary(), undefined);
  assert.equal(await wallet.exportPrivateKey(PASSWORD), PRIVATE_KEY);
  await assert.rejects(() => wallet.exportMnemonic(PASSWORD), /mnemonic wallets/);
  await assert.rejects(() => wallet.addDerivedAccount(DEFAULT_PATH, "Nope", PASSWORD), /Wallet not found/);
  await assert.rejects(() => wallet.removeAccount(created.id, PASSWORD), /last account cannot be removed/);

  const laterPhrase = wallet.newMnemonic();
  const laterWallet = await wallet.addWallet(laterPhrase, "testnet", "Later Wallet", PASSWORD);
  await wallet.selectWallet(laterWallet.id);
  assert.equal(await wallet.exportMnemonic(PASSWORD), laterPhrase);
  view = await wallet.getVaultView();
  assert.equal(view.privateAccounts.length, 1);
});

test("mnemonic wallets can delete every derived account and still export or derive", async () => {
  const { phrase, account, walletId } = await newMnemonicVault();
  await wallet.removeAccount(account.id, PASSWORD);
  assert.equal(await wallet.getActiveAccount(), undefined);
  assert.equal((await wallet.getActiveWalletSummary()).id, walletId);
  assert.equal((await wallet.getVaultView()).wallets[0].accounts.length, 0);
  assert.equal(await wallet.exportMnemonic(PASSWORD), phrase);
  const again = await wallet.addDerivedAccount(DEFAULT_PATH, "Again", PASSWORD);
  assert.equal((await wallet.getActiveAccount()).id, again.id);
});

test("adding and removing wallets requires the password", async () => {
  const { walletId } = await newMnemonicVault();
  const secondPhrase = wallet.newMnemonic();
  await assert.rejects(() => wallet.addWallet(secondPhrase, "testnet", "Second Wallet", WRONG), /Incorrect password/);
  const secondWallet = await wallet.addWallet(secondPhrase, "testnet", "Second Wallet", PASSWORD);
  assert.equal((await wallet.getActiveWalletSummary()).name, "Second Wallet");
  await wallet.selectWallet(walletId);
  assert.equal((await wallet.getActiveWalletSummary()).name, "Test Wallet");
  await assert.rejects(() => wallet.removeWallet(secondWallet.id, WRONG), /Incorrect password/);
  await wallet.removeWallet(secondWallet.id, PASSWORD);
  assert.equal((await wallet.getActiveWalletSummary()).name, "Test Wallet");
});

test("password changes re-encrypt both mnemonic wallets and private accounts", async () => {
  const { phrase, walletId } = await newMnemonicVault();
  const imported = await wallet.importPrivateAccount(PRIVATE_KEY, "testnet", "Imported", PASSWORD);
  await wallet.changePassword(PASSWORD, NEW_PASSWORD);
  assert.equal(session.data.has("adicity.session.expiresAt"), false);
  await assert.rejects(() => wallet.verifyVaultPassword(PASSWORD), /Incorrect password/);
  await wallet.verifyVaultPassword(NEW_PASSWORD);
  assert.equal((await wallet.getSigningCredentials(NEW_PASSWORD)).address, imported.address);
  assert.equal(await wallet.exportPrivateKey(NEW_PASSWORD), PRIVATE_KEY);
  await wallet.unlockVault(NEW_PASSWORD);
  await wallet.selectWallet(walletId);
  assert.equal(await wallet.exportMnemonic(NEW_PASSWORD), phrase);
  await assert.rejects(() => wallet.exportMnemonic(PASSWORD), /Incorrect password/);
});

test("AAD rejects swapped encrypted wallet records and tampered account metadata", async () => {
  await resetStorage();
  await wallet.createVault(wallet.newMnemonic(), PASSWORD, "testnet", "One");
  await wallet.addWallet(wallet.newMnemonic(), "testnet", "Two", PASSWORD);
  {
    const { envelope, key, payload } = await readEncryptedMetadata();
    const [first, second] = payload.wallets;
    payload.wallets = [
      { ...first, iv: second.iv, ciphertext: second.ciphertext },
      { ...second, iv: first.iv, ciphertext: first.ciphertext },
    ];
    await writeEncryptedMetadata(envelope, key, payload);
  }
  await assert.rejects(() => wallet.unlockVault(PASSWORD), /Incorrect password/);

  await resetStorage();
  await wallet.createVaultFromPrivateKey(PRIVATE_KEY, PASSWORD, "testnet", "Imported");
  {
    const { envelope, key, payload } = await readEncryptedMetadata();
    payload.privateAccounts[0].address = getAddressFromPrivateKey("22".repeat(32) + "01", "testnet");
    await writeEncryptedMetadata(envelope, key, payload);
  }
  await assert.rejects(() => wallet.getSigningCredentials(PASSWORD), /Stored account does not match/);
});
