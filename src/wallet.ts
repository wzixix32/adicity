import { createStorageKey } from "./storage";
import { DEFAULT_SESSION_TTL_MS, MIN_PASSWORD_LENGTH, SESSION_EXPIRES_KEY, SESSION_METADATA_KEY } from "./constants";
import { mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { HDKey } from "@scure/bip32";
import { base58check } from "@scure/base";
import { argon2idAsync } from "@noble/hashes/argon2";
import { sha256 } from "@noble/hashes/sha256";
import { generateSecretKey } from "@stacks/wallet-sdk";
import {
  getAddressFromPrivateKey,
  getAddressFromPublicKey,
  privateKeyToPublic,
  publicKeyToHex,
} from "@stacks/transactions";

export type Network = "mainnet" | "testnet";
export const VAULT_VERSION = 3;

export type WalletErrorCode =
  | "NOT_INITIALIZED"
  | "LOCKED"
  | "INVALID_PASSWORD"
  | "INVALID_MNEMONIC"
  | "INVALID_PRIVATE_KEY"
  | "INVALID_PATH"
  | "DUPLICATE_ACCOUNT"
  | "NOT_FOUND"
  | "LAST_WALLET"
  | "LAST_ACCOUNT"
  | "VALIDATION_ERROR";

export class WalletError extends Error {
  constructor(
    public readonly code: WalletErrorCode,
    message: string
  ) {
    super(message);
    this.name = "WalletError";
  }
}

export interface AccountMeta {
  id: string;
  type: "derived";
  name: string;
  path?: string;
  account?: number;
  addressIndex?: number;
  change?: number;
  address: string;
  publicKey: string;
}

export interface WalletRecord {
  id: string;
  name: string;
  createdAt: number;
  network: Network;
  iv: string;
  ciphertext: string;
  activeAccountId: string | null;
  accounts: AccountMeta[];
}

export interface PrivateAccountRecord {
  id: string;
  type: "private";
  name: string;
  createdAt: number;
  network: Network;
  address: string;
  publicKey: string;
  iv: string;
  ciphertext: string;
}

interface VaultKdf {
  algorithm: "Argon2id";
  salt: string;
  memoryKiB: number;
  iterations: number;
  parallelism: number;
}

interface EncryptedPayload {
  iv: string;
  ciphertext: string;
}

// The vault is the single encrypted container for this extension install. One password
// protects every wallet, imported private-key account, and all of their metadata.
export interface StoredVault {
  version: typeof VAULT_VERSION;
  kdf: VaultKdf;
  wallets: WalletRecord[];
  privateAccounts: PrivateAccountRecord[];
  activeWalletId: string | null;
  activePrivateAccountId: string | null;
}

interface EncryptedVaultRecord {
  version: typeof VAULT_VERSION;
  kdf: VaultKdf;
  wrappedMetadataKey: EncryptedPayload;
  metadata: EncryptedPayload;
}

export interface WalletSummary {
  id: string;
  name: string;
  network: Network;
  activeAddress: string;
  accountCount: number;
  active: boolean;
}

export interface PublicAccount {
  id: string;
  name: string;
  type: "derived" | "private";
  path?: string;
  address: string;
  publicKey: string;
  network: Network;
  index: number;
  active: boolean;
}

export interface SigningCredentials {
  accountId: string;
  address: string;
  publicKey: string;
  privateKey: string;
  network: Network;
}

export interface ParsedDerivationPath {
  path: string;
  purpose: number;
  coinType: number;
  account: number;
  change: number;
  addressIndex: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function asCryptoBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

const DEFAULT_PATH = "m/44'/5757'/0'/0/0";
// v3 KDF baseline. Records weaker than this are rejected; stronger parameters
// remain readable, so a future cost increase does not require a format bump.
const ARGON2_MEMORY_KIB = 64 * 1024;
const ARGON2_ITERATIONS = 3;
const ARGON2_PARALLELISM = 1;
const KDF_SALT_BYTES = 16;
const KDF_KEY_BYTES = 32;
const MAX_KDF_MEMORY_KIB = 512 * 1024;
const MAX_KDF_ITERATIONS = 10;
const MAX_KDF_PARALLELISM = 4;
const VALID_MNEMONIC_WORD_COUNTS = new Set([12, 15, 18, 21, 24]);

const vaultStore = createStorageKey<EncryptedVaultRecord>("adicity.vault", "local");
const sessionExpiresStore = createStorageKey<number>(SESSION_EXPIRES_KEY, "session");
const sessionMetadataKeyStore = createStorageKey<string>(SESSION_METADATA_KEY, "session");

let vaultMutex: Promise<void> = Promise.resolve();
function withVaultLock<T>(task: () => Promise<T>): Promise<T> {
  const run = () => {
    const next = vaultMutex.then(task, task);
    vaultMutex = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks) return locks.request("adicity.vault", run) as Promise<T>;
  return run();
}

function withPasswordGuardedVault<T>(task: () => Promise<T>): Promise<T> {
  return withVaultLock(() => withPasswordAttemptGuard(task));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    throw new WalletError("VALIDATION_ERROR", "Corrupted encoded data");
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeMnemonicInput(mnemonic: string): string {
  const normalized = mnemonic.trim().toLowerCase().replace(/\s+/g, " ");
  const words = normalized ? normalized.split(" ") : [];
  if (!VALID_MNEMONIC_WORD_COUNTS.has(words.length) || !validateMnemonic(normalized, wordlist)) {
    throw new WalletError("INVALID_MNEMONIC", "Invalid BIP-39 recovery phrase");
  }
  return normalized;
}

function normalizeDisplayName(value: string, kind: string): string {
  const name = value.trim();
  if (!name) throw new WalletError("VALIDATION_ERROR", `${kind} name cannot be empty`);
  return name;
}

function assertValidPassword(password: string): void {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new WalletError(
      "VALIDATION_ERROR",
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters`
    );
  }
}

function newVaultKdf(): VaultKdf {
  return {
    algorithm: "Argon2id",
    salt: bytesToBase64(crypto.getRandomValues(new Uint8Array(KDF_SALT_BYTES))),
    memoryKiB: ARGON2_MEMORY_KIB,
    iterations: ARGON2_ITERATIONS,
    parallelism: ARGON2_PARALLELISM,
  };
}

async function derivePasswordKey(password: string, kdf: VaultKdf): Promise<CryptoKey> {
  if (!isKdf(kdf)) throw new WalletError("VALIDATION_ERROR", "Unsupported vault format");
  const salt = base64ToBytes(kdf.salt);
  const passwordBytes = enc.encode(password);
  let keyBytes: Uint8Array | undefined;
  try {
    keyBytes = await argon2idAsync(passwordBytes, salt, {
      m: kdf.memoryKiB,
      t: kdf.iterations,
      p: kdf.parallelism,
      dkLen: KDF_KEY_BYTES,
    });
    return await crypto.subtle.importKey(
      "raw",
      asCryptoBytes(keyBytes),
      { name: "AES-GCM" },
      false,
      ["encrypt", "decrypt"]
    );
  } finally {
    passwordBytes.fill(0);
    salt.fill(0);
    if (keyBytes) keyBytes.fill(0);
  }
}

function assertPathNumber(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0x7fffffff) {
    throw new WalletError("INVALID_PATH", `${label} must be between 0 and 2147483647`);
  }
}

export function parseDerivationPath(path: string): ParsedDerivationPath {
  const value = path.trim();
  const match = value.match(/^m\/(\d+)'\/(\d+)'\/(\d+)'\/(\d+)\/(\d+)$/);
  if (!match) {
    throw new WalletError("INVALID_PATH", "Use m/44'/5757'/account'/change/index");
  }
  const [, purpose, coinType, account, change, addressIndex] = match;
  if (purpose !== "44") throw new WalletError("INVALID_PATH", "Purpose must be 44'");
  if (coinType !== "5757") throw new WalletError("INVALID_PATH", "Coin type must be 5757'");
  const parsed: ParsedDerivationPath = {
    path: value,
    purpose: Number(purpose),
    coinType: Number(coinType),
    account: Number(account),
    change: Number(change),
    addressIndex: Number(addressIndex),
  };
  assertPathNumber(parsed.account, "Account");
  assertPathNumber(parsed.change, "Change");
  assertPathNumber(parsed.addressIndex, "Address index");
  if (parsed.change > 1) throw new WalletError("INVALID_PATH", "Change index must be 0 or 1");
  return parsed;
}

function normalizePrivateKey(value: string): string {
  const trimmed = value.trim();
  const raw = trimmed.replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}(01)?$/.test(raw)) {
    let payload: Uint8Array;
    try {
      payload = base58check(sha256).decode(trimmed);
    } catch {
      throw new WalletError("INVALID_PRIVATE_KEY", "Invalid Stacks private key");
    }
    if (payload.length !== 33 && payload.length !== 34) {
      throw new WalletError("INVALID_PRIVATE_KEY", "Invalid Stacks private key");
    }
    if (payload[0] !== 0x80 && payload[0] !== 0xef) {
      throw new WalletError("INVALID_PRIVATE_KEY", "Invalid Stacks private key");
    }
    if (payload.length === 34 && payload[33] !== 0x01) {
      throw new WalletError("INVALID_PRIVATE_KEY", "Invalid Stacks private key");
    }
    const secret = Array.from(payload.slice(1, 33), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${secret}01`;
  }
  return raw.length === 64 ? `${raw}01` : raw;
}

function derivePrivateKey(mnemonic: string, path: string): string {
  const normalized = parseDerivationPath(path).path;
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic));
  const child = root.derive(normalized);
  if (!child.privateKey) {
    throw new WalletError("VALIDATION_ERROR", "Unable to derive account");
  }
  return `${bytesToHex(child.privateKey)}01`;
}

function accountMetaFromPrivateKey(
  privateKey: string,
  network: Network,
  meta: Omit<AccountMeta, "address" | "publicKey">
): AccountMeta {
  return {
    ...meta,
    address: getAddressFromPrivateKey(privateKey, network),
    publicKey: publicKeyToHex(privateKeyToPublic(privateKey)),
  };
}

function walletAad(walletId: string): string {
  return `adicity:v3:wallet:${walletId}`;
}

function privateAccountAad(accountId: string): string {
  return `adicity:v3:private:${accountId}`;
}

const WRAPPED_METADATA_KEY_AAD = "adicity:v3:metadata-key";
const METADATA_AAD = "adicity:v3:metadata";

async function encryptSecretWithKey(
  secret: string,
  key: CryptoKey,
  aad?: string
): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const algorithm: AesGcmParams = { name: "AES-GCM", iv };
  if (aad) algorithm.additionalData = enc.encode(aad);
  const ciphertext = await crypto.subtle.encrypt(algorithm, key, enc.encode(secret));
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)) };
}

async function decryptSecretWithKey(
  payload: { iv: string; ciphertext: string },
  key: CryptoKey,
  aad?: string
): Promise<string> {
  try {
    const algorithm: AesGcmParams = { name: "AES-GCM", iv: asCryptoBytes(base64ToBytes(payload.iv)) };
    if (aad) algorithm.additionalData = enc.encode(aad);
    const plaintext = await crypto.subtle.decrypt(
      algorithm,
      key,
      asCryptoBytes(base64ToBytes(payload.ciphertext))
    );
    return dec.decode(plaintext);
  } catch {
    throw new WalletError("INVALID_PASSWORD", "Incorrect password");
  }
}

function isKdf(value: unknown): value is VaultKdf {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.algorithm === "Argon2id" &&
    typeof record.salt === "string" &&
    typeof record.memoryKiB === "number" &&
    Number.isInteger(record.memoryKiB) &&
    record.memoryKiB >= ARGON2_MEMORY_KIB &&
    record.memoryKiB <= MAX_KDF_MEMORY_KIB &&
    typeof record.iterations === "number" &&
    Number.isInteger(record.iterations) &&
    record.iterations >= ARGON2_ITERATIONS &&
    record.iterations <= MAX_KDF_ITERATIONS &&
    typeof record.parallelism === "number" &&
    Number.isInteger(record.parallelism) &&
    record.parallelism >= 1 &&
    record.parallelism <= MAX_KDF_PARALLELISM
  );
}

function isEncryptedPayload(value: unknown): value is EncryptedPayload {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.iv === "string" && typeof record.ciphertext === "string";
}

function isEncryptedVaultRecord(value: unknown): value is EncryptedVaultRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === VAULT_VERSION &&
    isKdf(record.kdf) &&
    isEncryptedPayload(record.wrappedMetadataKey) &&
    isEncryptedPayload(record.metadata)
  );
}

function generateMetadataKey(): string {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));
}

async function importMetadataKey(metadataKey: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    asCryptoBytes(base64ToBytes(metadataKey)),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
}

function vaultMetadataPayload(vault: StoredVault): string {
  return JSON.stringify({
    version: VAULT_VERSION,
    wallets: vault.wallets,
    privateAccounts: vault.privateAccounts,
    activeWalletId: vault.activeWalletId,
    activePrivateAccountId: vault.activePrivateAccountId,
  });
}

async function encryptVaultMetadata(vault: StoredVault, metadataKey: string): Promise<EncryptedPayload> {
  const key = await importMetadataKey(metadataKey);
  return encryptSecretWithKey(vaultMetadataPayload(vault), key, METADATA_AAD);
}

async function decryptVaultMetadata(record: EncryptedVaultRecord, metadataKey: string): Promise<StoredVault> {
  const key = await importMetadataKey(metadataKey);
  const text = await decryptSecretWithKey(record.metadata, key, METADATA_AAD);
  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object") throw new Error("Invalid vault payload");
    payload = parsed as Record<string, unknown>;
  } catch {
    throw new WalletError("VALIDATION_ERROR", "Corrupted vault data");
  }
  if (
    payload.version !== VAULT_VERSION ||
    !Array.isArray(payload.wallets) ||
    !Array.isArray(payload.privateAccounts)
  ) {
    throw new WalletError("VALIDATION_ERROR", "Corrupted vault data");
  }
  return {
    version: VAULT_VERSION,
    kdf: record.kdf,
    wallets: payload.wallets as WalletRecord[],
    privateAccounts: payload.privateAccounts as PrivateAccountRecord[],
    activeWalletId: typeof payload.activeWalletId === "string" ? payload.activeWalletId : null,
    activePrivateAccountId: typeof payload.activePrivateAccountId === "string" ? payload.activePrivateAccountId : null,
  };
}

async function encryptMetadataKey(metadataKey: string, vaultKey: CryptoKey): Promise<EncryptedPayload> {
  return encryptSecretWithKey(metadataKey, vaultKey, WRAPPED_METADATA_KEY_AAD);
}

async function decryptMetadataKey(payload: EncryptedPayload, vaultKey: CryptoKey): Promise<string> {
  return decryptSecretWithKey(payload, vaultKey, WRAPPED_METADATA_KEY_AAD);
}

async function buildEncryptedVaultRecord(
  vault: StoredVault,
  vaultKey: CryptoKey,
  metadataKey: string
): Promise<EncryptedVaultRecord> {
  return {
    version: VAULT_VERSION,
    kdf: vault.kdf,
    wrappedMetadataKey: await encryptMetadataKey(metadataKey, vaultKey),
    metadata: await encryptVaultMetadata(vault, metadataKey),
  };
}

async function persistVaultMetadata(vault: StoredVault, metadataKey: string): Promise<void> {
  const record = await vaultStore.get();
  if (!isEncryptedVaultRecord(record)) {
    throw new WalletError("VALIDATION_ERROR", "Vault format mismatch");
  }
  await vaultStore.set({ ...record, metadata: await encryptVaultMetadata(vault, metadataKey) });
}

async function newPrivateAccountRecord(
  privateKey: string,
  network: Network,
  name: string,
  vaultKey: CryptoKey
): Promise<PrivateAccountRecord> {
  const id = `private:${crypto.randomUUID()}`;
  return {
    id,
    type: "private",
    name,
    createdAt: Date.now(),
    network,
    address: getAddressFromPrivateKey(privateKey, network),
    publicKey: publicKeyToHex(privateKeyToPublic(privateKey)),
    ...(await encryptSecretWithKey(privateKey, vaultKey, privateAccountAad(id))),
  };
}

function toPublicAccount(
  meta: AccountMeta,
  network: Network,
  index: number,
  activeAccountId: string | null
): PublicAccount {
  return {
    id: meta.id,
    name: meta.name,
    type: meta.type,
    path: meta.path,
    address: meta.address,
    publicKey: meta.publicKey,
    network,
    index,
    active: meta.id === activeAccountId,
  };
}

function toWalletSummary(vault: StoredVault, record: WalletRecord): WalletSummary {
  const activeAcc =
    record.accounts.find((a) => a.id === record.activeAccountId) ?? record.accounts[0];
  return {
    id: record.id,
    name: record.name,
    network: record.network,
    activeAddress: activeAcc?.address ?? "",
    accountCount: record.accounts.length,
    active: record.id === vault.activeWalletId && !vault.activePrivateAccountId,
  };
}

function toPublicPrivateAccount(
  record: PrivateAccountRecord,
  index: number,
  active: boolean
): PublicAccount {
  return {
    id: record.id,
    name: record.name,
    type: "private",
    address: record.address,
    publicKey: record.publicKey,
    network: record.network,
    index,
    active,
  };
}

function activeWalletRecord(vault: StoredVault): WalletRecord | undefined {
  if (!vault.activeWalletId) return undefined;
  return vault.wallets.find((wallet) => wallet.id === vault.activeWalletId);
}

function activePrivateRecord(vault: StoredVault): PrivateAccountRecord | undefined {
  if (!vault.activePrivateAccountId) return undefined;
  return vault.privateAccounts.find((account) => account.id === vault.activePrivateAccountId);
}

async function startSession(metadataKey: string, ttlMs = DEFAULT_SESSION_TTL_MS): Promise<void> {
  await browser.storage.session.set({
    [sessionExpiresStore.key]: Date.now() + ttlMs,
    [sessionMetadataKeyStore.key]: metadataKey,
  });
}

async function isSessionValid(): Promise<boolean> {
  const result = await browser.storage.session.get([sessionExpiresStore.key, sessionMetadataKeyStore.key]);
  const expiresAt = result[sessionExpiresStore.key] as number | undefined;
  const metadataKey = result[sessionMetadataKeyStore.key] as string | undefined;
  if (typeof expiresAt !== "number") {
    if (metadataKey !== undefined) await lockVault();
    return false;
  }
  if (Date.now() > expiresAt || typeof metadataKey !== "string" || !metadataKey) {
    await lockVault();
    return false;
  }
  return true;
}

async function getSessionVault(): Promise<{ vault: StoredVault; metadataKey: string } | undefined> {
  if (!(await isSessionValid())) return undefined;
  const metadataKey = await sessionMetadataKeyStore.get();
  if (typeof metadataKey !== "string" || !metadataKey) return undefined;
  const record = await vaultStore.get();
  if (!isEncryptedVaultRecord(record)) return undefined;
  try {
    return { vault: await decryptVaultMetadata(record, metadataKey), metadataKey };
  } catch {
    return undefined;
  }
}

async function requireSessionVault(): Promise<{ vault: StoredVault; metadataKey: string }> {
  const record = await vaultStore.get();
  if (!record) throw new WalletError("NOT_INITIALIZED", "Wallet is not initialized");
  const session = await getSessionVault();
  if (!session) throw new WalletError("LOCKED", "Wallet is locked");
  return session;
}

async function loadVaultWithPassword(password: string): Promise<{
  vault: StoredVault;
  vaultKey: CryptoKey;
  metadataKey: string;
}> {
  const record = await vaultStore.get();
  if (!record) throw new WalletError("NOT_INITIALIZED", "Wallet is not initialized");
  if (!isEncryptedVaultRecord(record)) {
    throw new WalletError("VALIDATION_ERROR", "Unsupported vault format");
  }
  const vaultKey = await vaultKeyForPassword(record, password);
  const metadataKey = await decryptMetadataKey(record.wrappedMetadataKey, vaultKey);
  const vault = await decryptVaultMetadata(record, metadataKey);
  await assertVaultPassword(vault, vaultKey);
  return { vault, vaultKey, metadataKey };
}

const PASSWORD_ATTEMPTS_KEY = "adicity.passwordAttempts";
const MAX_PASSWORD_ATTEMPTS = 5;
const PASSWORD_ATTEMPT_LOCK_MS = 30_000;
type PasswordAttemptState = { failures: number; lockedUntil: number };

async function readPasswordAttemptState(): Promise<PasswordAttemptState> {
  try {
    const stored = (await browser.storage.local.get(PASSWORD_ATTEMPTS_KEY)) as Record<string, PasswordAttemptState>;
    const value = stored[PASSWORD_ATTEMPTS_KEY];
    if (
      value &&
      typeof value.failures === "number" &&
      Number.isFinite(value.failures) &&
      typeof value.lockedUntil === "number" &&
      Number.isFinite(value.lockedUntil)
    ) {
      return {
        failures: Math.min(Math.max(Math.trunc(value.failures), 0), MAX_PASSWORD_ATTEMPTS - 1),
        lockedUntil: Math.max(value.lockedUntil, 0),
      };
    }
  } catch {
    // Allow password checks to proceed if the throttle state is unreadable.
  }
  return { failures: 0, lockedUntil: 0 };
}

function isInvalidPasswordError(error: unknown): boolean {
  return error instanceof WalletError && error.code === "INVALID_PASSWORD";
}

async function withPasswordAttemptGuard<T>(task: () => Promise<T>): Promise<T> {
  const state = await readPasswordAttemptState();
  if (state.lockedUntil > Date.now()) {
    throw new WalletError("VALIDATION_ERROR", "Too many password attempts. Try again later.");
  }
  try {
    const result = await task();
    if (state.failures || state.lockedUntil) await browser.storage.local.remove(PASSWORD_ATTEMPTS_KEY).catch(() => {});
    return result;
  } catch (error) {
    if (isInvalidPasswordError(error)) {
      const failures = state.failures + 1;
      const locked = failures >= MAX_PASSWORD_ATTEMPTS;
      await browser.storage.local.set({
        [PASSWORD_ATTEMPTS_KEY]: {
          failures: locked ? 0 : failures,
          lockedUntil: locked ? Date.now() + PASSWORD_ATTEMPT_LOCK_MS : 0,
        },
      }).catch(() => {});
    }
    throw error;
  }
}

async function decryptWalletRecord(record: WalletRecord, key: CryptoKey): Promise<string> {
  return decryptSecretWithKey(record, key, walletAad(record.id));
}

async function decryptPrivateAccountRecord(record: PrivateAccountRecord, key: CryptoKey): Promise<string> {
  return decryptSecretWithKey(record, key, privateAccountAad(record.id));
}

async function updateActiveWallet(
  vault: StoredVault,
  updater: (wallet: WalletRecord) => WalletRecord | Promise<WalletRecord>
): Promise<{ vault: StoredVault; wallet: WalletRecord }> {
  const active = activeWalletRecord(vault);
  if (!active) throw new WalletError("NOT_FOUND", "Wallet not found");
  const updated = await updater(active);
  const nextVault: StoredVault = {
    ...vault,
    wallets: vault.wallets.map((w) => (w.id === updated.id ? updated : w)),
  };
  return { vault: nextVault, wallet: updated };
}

async function vaultKeyForPassword(vault: { kdf: StoredVault["kdf"] }, password: string): Promise<CryptoKey> {
  return derivePasswordKey(password, vault.kdf);
}

async function assertVaultPassword(
  vault: Pick<StoredVault, "wallets" | "privateAccounts" | "activeWalletId" | "activePrivateAccountId">,
  key: CryptoKey
): Promise<void> {
  const activeWallet = vault.activeWalletId
    ? vault.wallets.find((wallet) => wallet.id === vault.activeWalletId)
    : undefined;
  const wallet = activeWallet ?? vault.wallets[0];
  if (wallet) {
    await decryptWalletRecord(wallet, key);
    return;
  }
  const activePrivate = vault.activePrivateAccountId
    ? vault.privateAccounts.find((account) => account.id === vault.activePrivateAccountId)
    : undefined;
  const privateAccount = activePrivate ?? vault.privateAccounts[0];
  if (privateAccount) {
    await decryptPrivateAccountRecord(privateAccount, key);
    return;
  }
  throw new WalletError("NOT_INITIALIZED", "Wallet is not initialized");
}


export async function verifyVaultPassword(password: string): Promise<void> {
  await withPasswordGuardedVault(async () => {
    await loadVaultWithPassword(password);
  });
}

export async function touchSession(ttlMs = DEFAULT_SESSION_TTL_MS): Promise<number | undefined> {
  if (!(await isSessionValid())) return;
  const expiresAt = Date.now() + ttlMs;
  await sessionExpiresStore.set(expiresAt);
  return expiresAt;
}

async function assertVaultCreationAllowed(): Promise<void> {
  const record = await vaultStore.get();
  if (record === undefined) return;
  if (!isEncryptedVaultRecord(record)) {
    throw new WalletError("VALIDATION_ERROR", "Unsupported vault format");
  }
  throw new WalletError("VALIDATION_ERROR", "A vault already exists");
}

export async function createVault(
  mnemonic: string,
  password: string,
  network: Network,
  walletName = "Wallet 1"
): Promise<WalletSummary> {
  return withVaultLock(async () => {
    await assertVaultCreationAllowed();
    const normalized = normalizeMnemonicInput(mnemonic);
    assertValidPassword(password);

    const privateKey = derivePrivateKey(normalized, DEFAULT_PATH);
    const meta = accountMetaFromPrivateKey(privateKey, network, {
      id: `derived:${DEFAULT_PATH}`,
      type: "derived",
      name: "Account 0/0/0",
      path: DEFAULT_PATH,
      account: 0,
      change: 0,
      addressIndex: 0,
    });

    const kdf = newVaultKdf();
    const key = await derivePasswordKey(password, kdf);
    const id = `wallet-${crypto.randomUUID()}`;
    const encrypted = await encryptSecretWithKey(normalized, key, walletAad(id));

    const record: WalletRecord = {
      id,
      name: walletName.trim() || "Wallet 1",
      createdAt: Date.now(),
      network,
      ...encrypted,
      activeAccountId: meta.id,
      accounts: [meta],
    };

    const vault: StoredVault = {
      version: VAULT_VERSION,
      kdf,
      wallets: [record],
      privateAccounts: [],
      activeWalletId: record.id,
      activePrivateAccountId: null,
    };

    const metadataKey = generateMetadataKey();
    await vaultStore.set(await buildEncryptedVaultRecord(vault, key, metadataKey));
    await startSession(metadataKey);
    return toWalletSummary(vault, record);
  });
}

export async function createVaultFromPrivateKey(
  privateKeyInput: string,
  password: string,
  network: Network,
  accountName?: string
): Promise<PublicAccount> {
  return withVaultLock(async () => {
    await assertVaultCreationAllowed();
    assertValidPassword(password);
    const privateKey = normalizePrivateKey(privateKeyInput);
    const kdf = newVaultKdf();
    const key = await derivePasswordKey(password, kdf);
    const record = await newPrivateAccountRecord(
      privateKey,
      network,
      accountName?.trim() || "Imported 1",
      key
    );
    const vault: StoredVault = {
      version: VAULT_VERSION,
      kdf,
      wallets: [],
      privateAccounts: [record],
      activeWalletId: null,
      activePrivateAccountId: record.id,
    };
    const metadataKey = generateMetadataKey();
    await vaultStore.set(await buildEncryptedVaultRecord(vault, key, metadataKey));
    await startSession(metadataKey);
    return toPublicPrivateAccount(record, 0, true);
  });
}

export async function unlockVault(
  password: string,
  ttlMs = DEFAULT_SESSION_TTL_MS
): Promise<WalletSummary | undefined> {
  return withPasswordGuardedVault(async () => {
    const { vault, metadataKey } = await loadVaultWithPassword(password);
    await startSession(metadataKey, ttlMs);
    const activeWallet = activeWalletRecord(vault);
    return activeWallet ? toWalletSummary(vault, activeWallet) : undefined;
  });
}

export async function lockVault(): Promise<void> {
  await browser.storage.session.remove([sessionExpiresStore.key, sessionMetadataKeyStore.key]);
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return withPasswordGuardedVault(async () => {
    assertValidPassword(newPassword);
    const { vault, vaultKey: oldKey, metadataKey } = await loadVaultWithPassword(currentPassword);

    const newKdf = newVaultKdf();
    const newKey = await derivePasswordKey(newPassword, newKdf);

    const updatedWallets: WalletRecord[] = [];
    for (const wallet of vault.wallets) {
      const mnemonic = await decryptWalletRecord(wallet, oldKey);
      updatedWallets.push({ ...wallet, ...(await encryptSecretWithKey(mnemonic, newKey, walletAad(wallet.id))) });
    }
    const updatedPrivateAccounts: PrivateAccountRecord[] = [];
    for (const account of vault.privateAccounts) {
      const privateKey = await decryptPrivateAccountRecord(account, oldKey);
      updatedPrivateAccounts.push({ ...account, ...(await encryptSecretWithKey(privateKey, newKey, privateAccountAad(account.id))) });
    }

    const nextVault: StoredVault = {
      ...vault,
      kdf: newKdf,
      wallets: updatedWallets,
      privateAccounts: updatedPrivateAccounts,
    };
    await vaultStore.set(await buildEncryptedVaultRecord(nextVault, newKey, metadataKey));
    await lockVault();
  });
}

export async function addWallet(
  mnemonic: string,
  network: Network,
  name: string | undefined,
  password: string
): Promise<WalletSummary> {
  return withPasswordGuardedVault(async () => {
    const { vault, vaultKey, metadataKey } = await loadVaultWithPassword(password);
    const normalized = normalizeMnemonicInput(mnemonic);

    const privateKey = derivePrivateKey(normalized, DEFAULT_PATH);
    const meta = accountMetaFromPrivateKey(privateKey, network, {
      id: `derived:${DEFAULT_PATH}`,
      type: "derived",
      name: "Account 0/0/0",
      path: DEFAULT_PATH,
      account: 0,
      change: 0,
      addressIndex: 0,
    });

    const id = `wallet-${crypto.randomUUID()}`;
    const encrypted = await encryptSecretWithKey(normalized, vaultKey, walletAad(id));

    const record: WalletRecord = {
      id,
      name: name?.trim() || `Wallet ${vault.wallets.length + 1}`,
      createdAt: Date.now(),
      network,
      ...encrypted,
      activeAccountId: meta.id,
      accounts: [meta],
    };

    const nextVault: StoredVault = {
      ...vault,
      activePrivateAccountId: null,
      activeWalletId: record.id,
      wallets: [...vault.wallets, record],
    };
    await persistVaultMetadata(nextVault, metadataKey);
    return toWalletSummary(nextVault, record);
  });
}

export async function selectWallet(walletId: string): Promise<WalletSummary> {
  return withVaultLock(async () => {
    const { vault, metadataKey } = await requireSessionVault();
    const record = vault.wallets.find((w) => w.id === walletId);
    if (!record) throw new WalletError("NOT_FOUND", "Wallet not found");
    const nextVault: StoredVault = { ...vault, activeWalletId: record.id, activePrivateAccountId: null };
    await persistVaultMetadata(nextVault, metadataKey);
    return toWalletSummary(nextVault, record);
  });
}

export async function removeWallet(walletId: string, password: string): Promise<WalletSummary | undefined> {
  return withPasswordGuardedVault(async () => {
    const { vault, metadataKey } = await loadVaultWithPassword(password);
    const remainingWallets = vault.wallets.filter((w) => w.id !== walletId);
    if (remainingWallets.length === vault.wallets.length) {
      throw new WalletError("NOT_FOUND", "Wallet not found");
    }
    if (!remainingWallets.length && !vault.privateAccounts.length) {
      throw new WalletError("LAST_WALLET", "The last wallet cannot be removed");
    }
    let activeWalletId = vault.activeWalletId;
    let activePrivateAccountId = vault.activePrivateAccountId;
    if (activeWalletId === walletId) {
      if (remainingWallets.length) {
        activeWalletId = remainingWallets[0].id;
        activePrivateAccountId = null;
      } else {
        activeWalletId = null;
        activePrivateAccountId = vault.privateAccounts[0].id;
      }
    }
    const nextVault: StoredVault = {
      ...vault,
      activeWalletId,
      activePrivateAccountId,
      wallets: remainingWallets,
    };
    await persistVaultMetadata(nextVault, metadataKey);
    const nextActive = activeWalletRecord(nextVault);
    return nextActive ? toWalletSummary(nextVault, nextActive) : undefined;
  });
}

export async function renameWallet(walletId: string, name: string): Promise<WalletSummary> {
  return withVaultLock(async () => {
    const nextName = normalizeDisplayName(name, "Wallet");
    const { vault, metadataKey } = await requireSessionVault();
    const record = vault.wallets.find((w) => w.id === walletId);
    if (!record) throw new WalletError("NOT_FOUND", "Wallet not found");
    const updated = { ...record, name: nextName };
    const nextVault: StoredVault = {
      ...vault,
      wallets: vault.wallets.map((w) => (w.id === walletId ? updated : w)),
    };
    await persistVaultMetadata(nextVault, metadataKey);
    return toWalletSummary(nextVault, updated);
  });
}

export async function getActiveWalletSummary(): Promise<WalletSummary | undefined> {
  const session = await getSessionVault();
  if (!session) return undefined;
  const { vault } = session;
  const activeWallet = activeWalletRecord(vault);
  if (!activeWallet) return undefined;
  return toWalletSummary(vault, activeWallet);
}

export async function listAccounts(): Promise<PublicAccount[]> {
  const { vault } = await requireSessionVault();
  const activeWallet = activeWalletRecord(vault);
  if (!activeWallet) return [];
  return activeWallet.accounts.map((meta, index) =>
    toPublicAccount(meta, activeWallet.network, index, activeWallet.activeAccountId)
  );
}

export async function getActiveAccount(): Promise<PublicAccount | undefined> {
  const session = await getSessionVault();
  if (!session) return undefined;
  const { vault } = session;
  const privateAccount = activePrivateRecord(vault);
  if (privateAccount) {
    const index = vault.privateAccounts.findIndex((account) => account.id === privateAccount.id);
    return toPublicPrivateAccount(privateAccount, index, true);
  }
  const activeWallet = activeWalletRecord(vault);
  if (!activeWallet) return undefined;
  const index = activeWallet.accounts.findIndex((a) => a.id === activeWallet.activeAccountId);
  const resolvedIndex = index >= 0 ? index : 0;
  const meta = activeWallet.accounts[resolvedIndex];
  return meta ? toPublicAccount(meta, activeWallet.network, resolvedIndex, activeWallet.activeAccountId) : undefined;
}

export async function hasVault(): Promise<boolean> {
  const record = await vaultStore.get();
  // Presence, not readability: malformed or unsupported records still count as
  // a vault, so onboarding, creation, and import cannot replace them. Any
  // migration path must branch on record.version explicitly.
  return record !== undefined;
}

export async function getVaultView(): Promise<StoredVault | undefined> {
  const session = await getSessionVault();
  return session?.vault;
}

export async function selectAccount(accountId: string): Promise<PublicAccount> {
  return withVaultLock(async () => {
    const { vault, metadataKey } = await requireSessionVault();
    const privateIndex = vault.privateAccounts.findIndex((account) => account.id === accountId);
    if (privateIndex >= 0) {
      const nextVault: StoredVault = {
        ...vault,
        activeWalletId: null,
        activePrivateAccountId: accountId,
      };
      await persistVaultMetadata(nextVault, metadataKey);
      return toPublicPrivateAccount(vault.privateAccounts[privateIndex], privateIndex, true);
    }
    const { vault: updatedVault, wallet } = await updateActiveWallet(vault, (active) => {
      if (!active.accounts.some((a) => a.id === accountId)) {
        throw new WalletError("NOT_FOUND", "Account not found");
      }
      return { ...active, activeAccountId: accountId };
    });
    const nextVault: StoredVault = { ...updatedVault, activeWalletId: wallet.id, activePrivateAccountId: null };
    await persistVaultMetadata(nextVault, metadataKey);
    const index = wallet.accounts.findIndex((a) => a.id === accountId);
    return toPublicAccount(wallet.accounts[index], wallet.network, index, wallet.activeAccountId);
  });
}

function defaultDerivedAccountName(account: number, change: number, addressIndex: number): string {
  return `Account ${account}/${change}/${addressIndex}`;
}

export async function addDerivedAccount(path: string, name: string | undefined, password: string): Promise<PublicAccount> {
  return withPasswordGuardedVault(async () => {
    const { vault, vaultKey, metadataKey } = await loadVaultWithPassword(password);
    const activeWallet = activeWalletRecord(vault);
    if (!activeWallet) throw new WalletError("NOT_FOUND", "Wallet not found");
    const mnemonic = await decryptWalletRecord(activeWallet, vaultKey);
    const parsedPath = parseDerivationPath(path);

    if (activeWallet.accounts.some((a) => a.path === parsedPath.path)) {
      throw new WalletError("DUPLICATE_ACCOUNT", "This derivation path already exists");
    }

    const privateKey = derivePrivateKey(mnemonic, parsedPath.path);
    const meta = accountMetaFromPrivateKey(privateKey, activeWallet.network, {
      id: `derived:${parsedPath.path}`,
      type: "derived",
      name: name?.trim() || defaultDerivedAccountName(parsedPath.account, parsedPath.change, parsedPath.addressIndex),
      path: parsedPath.path,
      account: parsedPath.account,
      change: parsedPath.change,
      addressIndex: parsedPath.addressIndex,
    });

    if (activeWallet.accounts.some((a) => a.address === meta.address)) {
      throw new WalletError("DUPLICATE_ACCOUNT", "This account already exists");
    }

    const { vault: updatedVault, wallet } = await updateActiveWallet(vault, (active) => ({
      ...active,
      activeAccountId: meta.id,
      accounts: [...active.accounts, meta],
    }));
    await persistVaultMetadata(updatedVault, metadataKey);
    const index = wallet.accounts.length - 1;
    return toPublicAccount(meta, wallet.network, index, wallet.activeAccountId);
  });
}

export async function importPrivateAccount(
  privateKeyInput: string,
  network: Network,
  name: string | undefined,
  password: string
): Promise<PublicAccount> {
  return withPasswordGuardedVault(async () => {
    const { vault, vaultKey, metadataKey } = await loadVaultWithPassword(password);
    const privateKey = normalizePrivateKey(privateKeyInput);
    const record = await newPrivateAccountRecord(
      privateKey,
      network,
      name?.trim() || `Imported ${vault.privateAccounts.length + 1}`,
      vaultKey
    );
    const duplicate =
      vault.wallets.some((wallet) => wallet.accounts.some((account) => account.publicKey === record.publicKey)) ||
      vault.privateAccounts.some((account) => account.publicKey === record.publicKey);
    if (duplicate) {
      throw new WalletError("DUPLICATE_ACCOUNT", "This account already exists");
    }
    const nextVault: StoredVault = {
      ...vault,
      privateAccounts: [...vault.privateAccounts, record],
      activeWalletId: null,
      activePrivateAccountId: record.id,
    };
    await persistVaultMetadata(nextVault, metadataKey);
    return toPublicPrivateAccount(record, nextVault.privateAccounts.length - 1, true);
  });
}

export async function removeAccount(accountId: string, password: string): Promise<void> {
  return withPasswordGuardedVault(async () => {
    const { vault, metadataKey } = await loadVaultWithPassword(password);

    const privateIndex = vault.privateAccounts.findIndex((account) => account.id === accountId);
    if (privateIndex >= 0) {
      if (vault.wallets.length + vault.privateAccounts.length <= 1) {
        throw new WalletError("LAST_ACCOUNT", "The last account cannot be removed");
      }
      const privateAccounts = vault.privateAccounts.filter((account) => account.id !== accountId);
      let activePrivateAccountId = vault.activePrivateAccountId;
      let activeWalletId = vault.activeWalletId;
      if (activePrivateAccountId === accountId) {
        activePrivateAccountId = privateAccounts[0]?.id ?? null;
        activeWalletId = privateAccounts.length ? null : (vault.wallets[0]?.id ?? null);
      }
      const nextVault: StoredVault = {
        ...vault,
        privateAccounts,
        activePrivateAccountId,
        activeWalletId,
      };
      await persistVaultMetadata(nextVault, metadataKey);
      return;
    }

    const walletIndex = vault.wallets.findIndex((wallet) => wallet.accounts.some((account) => account.id === accountId));
    const wallet = vault.wallets[walletIndex];
    if (!wallet) throw new WalletError("NOT_FOUND", "Account not found");
    const accounts = wallet.accounts.filter((account) => account.id !== accountId);
    const activeAccountId = wallet.activeAccountId === accountId ? (accounts[0]?.id ?? null) : wallet.activeAccountId;
    const wallets = vault.wallets.map((entry, index) =>
      index === walletIndex ? { ...entry, accounts, activeAccountId } : entry
    );
    await persistVaultMetadata({ ...vault, wallets }, metadataKey);
  });
}

export async function renameAccount(accountId: string, name: string): Promise<PublicAccount> {
  return withVaultLock(async () => {
    const nextName = normalizeDisplayName(name, "Account");
    const { vault, metadataKey } = await requireSessionVault();
    const privateIndex = vault.privateAccounts.findIndex((account) => account.id === accountId);
    if (privateIndex >= 0) {
      const updated = { ...vault.privateAccounts[privateIndex], name: nextName };
      const nextVault: StoredVault = {
        ...vault,
        privateAccounts: vault.privateAccounts.map((account) => account.id === accountId ? updated : account),
      };
      await persistVaultMetadata(nextVault, metadataKey);
      return toPublicPrivateAccount(updated, privateIndex, updated.id === vault.activePrivateAccountId);
    }
    const { vault: updatedVault, wallet } = await updateActiveWallet(vault, (active) => {
      if (!active.accounts.some((a) => a.id === accountId)) {
        throw new WalletError("NOT_FOUND", "Account not found");
      }
      return {
        ...active,
        accounts: active.accounts.map((a) => (a.id === accountId ? { ...a, name: nextName } : a)),
      };
    });
    await persistVaultMetadata(updatedVault, metadataKey);
    const index = wallet.accounts.findIndex((a) => a.id === accountId);
    return toPublicAccount(wallet.accounts[index], wallet.network, index, wallet.activeAccountId);
  });
}

export async function setNetwork(network: Network): Promise<PublicAccount[]> {
  return withVaultLock(async () => {
    const { vault, metadataKey } = await requireSessionVault();
    const activePrivate = activePrivateRecord(vault);
    if (activePrivate) {
      const updated: PrivateAccountRecord = {
        ...activePrivate,
        network,
        address: getAddressFromPublicKey(activePrivate.publicKey, network),
      };
      const nextVault: StoredVault = {
        ...vault,
        privateAccounts: vault.privateAccounts.map((account) => account.id === updated.id ? updated : account),
      };
      await persistVaultMetadata(nextVault, metadataKey);
      const index = nextVault.privateAccounts.findIndex((account) => account.id === updated.id);
      return [toPublicPrivateAccount(updated, index, true)];
    }
    const { vault: updatedVault, wallet } = await updateActiveWallet(vault, (active) => {
      const updatedAccounts: AccountMeta[] = active.accounts.map((meta) => ({
        ...meta,
        address: getAddressFromPublicKey(meta.publicKey, network),
      }));
      return { ...active, network, accounts: updatedAccounts };
    });
    await persistVaultMetadata(updatedVault, metadataKey);
    return wallet.accounts.map((meta, index) =>
      toPublicAccount(meta, wallet.network, index, wallet.activeAccountId)
    );
  });
}

export async function getSigningCredentials(password: string, accountId?: string): Promise<SigningCredentials> {
  return withPasswordGuardedVault(async () => {
    const { vault, vaultKey: key } = await loadVaultWithPassword(password);
    const activePrivate = activePrivateRecord(vault);
    if (activePrivate) {
      if (accountId && accountId !== activePrivate.id) throw new WalletError("NOT_FOUND", "Account not found");
      const privateKey = await decryptPrivateAccountRecord(activePrivate, key);
      const address = getAddressFromPrivateKey(privateKey, activePrivate.network);
      const publicKey = publicKeyToHex(privateKeyToPublic(privateKey));
      if (address !== activePrivate.address || publicKey !== activePrivate.publicKey) {
        throw new WalletError("VALIDATION_ERROR", "Stored account does not match its private key");
      }
      return {
        accountId: activePrivate.id,
        address,
        publicKey,
        privateKey,
        network: activePrivate.network,
      };
    }
    const activeWallet = activeWalletRecord(vault);
    if (!activeWallet) throw new WalletError("NOT_FOUND", "Account not found");
    const mnemonic = await decryptWalletRecord(activeWallet, key);
    const targetId = accountId ?? activeWallet.activeAccountId;
    const meta = activeWallet.accounts.find((account) => account.id === targetId) ?? activeWallet.accounts[0];
    if (!meta) throw new WalletError("NOT_FOUND", "Account not found");
    const privateKey = derivePrivateKey(mnemonic, meta.path || DEFAULT_PATH);
    const address = getAddressFromPrivateKey(privateKey, activeWallet.network);
    const publicKey = publicKeyToHex(privateKeyToPublic(privateKey));
    if (address !== meta.address || publicKey !== meta.publicKey) {
      throw new WalletError("VALIDATION_ERROR", "Stored account does not match its private key");
    }
    return {
      accountId: meta.id,
      address,
      publicKey,
      privateKey,
      network: activeWallet.network,
    };
  });
}

export async function getSigningCredentialsForAddress(
  password: string,
  address: string,
  network: Network
): Promise<SigningCredentials> {
  return withPasswordGuardedVault(async () => {
    const { vault, vaultKey: key } = await loadVaultWithPassword(password);

    const privateAccount = vault.privateAccounts.find(
      (account) => account.network === network && account.address === address
    );
    if (privateAccount) {
      const privateKey = await decryptPrivateAccountRecord(privateAccount, key);
      const derivedAddress = getAddressFromPrivateKey(privateKey, network);
      const derivedPublicKey = publicKeyToHex(privateKeyToPublic(privateKey));
      if (derivedAddress !== address || derivedPublicKey !== privateAccount.publicKey) {
        throw new WalletError("VALIDATION_ERROR", "Stored account does not match its private key");
      }
      return {
        accountId: privateAccount.id,
        address: derivedAddress,
        publicKey: derivedPublicKey,
        privateKey,
        network,
      };
    }

    for (const wallet of vault.wallets) {
      if (wallet.network !== network) continue;
      const meta = wallet.accounts.find((account) => account.address === address);
      if (!meta) continue;
      const mnemonic = await decryptWalletRecord(wallet, key);
      const privateKey = derivePrivateKey(mnemonic, meta.path || DEFAULT_PATH);
      const derivedAddress = getAddressFromPrivateKey(privateKey, network);
      const derivedPublicKey = publicKeyToHex(privateKeyToPublic(privateKey));
      if (derivedAddress !== address || derivedPublicKey !== meta.publicKey) {
        throw new WalletError("VALIDATION_ERROR", "Stored account does not match its private key");
      }
      return {
        accountId: meta.id,
        address: derivedAddress,
        publicKey: derivedPublicKey,
        privateKey,
        network,
      };
    }

    throw new WalletError("NOT_FOUND", "Account not found");
  });
}

export async function exportMnemonic(password: string): Promise<string> {
  return withPasswordGuardedVault(async () => {
    const { vault, vaultKey } = await loadVaultWithPassword(password);
    const activeWallet = activeWalletRecord(vault);
    if (!activeWallet) {
      throw new WalletError("VALIDATION_ERROR", "Recovery phrase is only available for mnemonic wallets");
    }
    return decryptWalletRecord(activeWallet, vaultKey);
  });
}

export async function exportPrivateKey(password: string, accountId?: string): Promise<string> {
  return withPasswordGuardedVault(async () => {
    const { vault, vaultKey } = await loadVaultWithPassword(password);
    const account = accountId
      ? vault.privateAccounts.find((entry) => entry.id === accountId)
      : activePrivateRecord(vault);
    if (!account) {
      throw new WalletError("VALIDATION_ERROR", "Private key is only available for imported accounts");
    }
    return decryptPrivateAccountRecord(account, vaultKey);
  });
}

export function newMnemonic(): string {
  return generateSecretKey(256);
}
