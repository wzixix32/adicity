import { argon2idAsync } from "@noble/hashes/argon2";
import {
  WalletError,
  VAULT_VERSION,
  type EncryptedPayload,
  type EncryptedVaultRecord,
  type PrivateAccountRecord,
  type StoredVault,
  type VaultKdf,
  type WalletRecord,
} from "./wallet-types";

const enc = new TextEncoder();
const dec = new TextDecoder();

function asCryptoBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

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

export function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function newVaultKdf(): VaultKdf {
  return {
    algorithm: "Argon2id",
    salt: bytesToBase64(crypto.getRandomValues(new Uint8Array(KDF_SALT_BYTES))),
    memoryKiB: ARGON2_MEMORY_KIB,
    iterations: ARGON2_ITERATIONS,
    parallelism: ARGON2_PARALLELISM,
  };
}

export async function derivePasswordKey(password: string, kdf: VaultKdf): Promise<CryptoKey> {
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

export function walletAad(walletId: string): string {
  return `adicity:v3:wallet:${walletId}`;
}

export function privateAccountAad(accountId: string): string {
  return `adicity:v3:private:${accountId}`;
}

const WRAPPED_METADATA_KEY_AAD = "adicity:v3:metadata-key";
const METADATA_AAD = "adicity:v3:metadata";

export async function encryptSecretWithKey(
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

export async function decryptSecretWithKey(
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

export function isEncryptedVaultRecord(value: unknown): value is EncryptedVaultRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === VAULT_VERSION &&
    isKdf(record.kdf) &&
    isEncryptedPayload(record.wrappedMetadataKey) &&
    isEncryptedPayload(record.metadata)
  );
}

export function generateMetadataKey(): string {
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

export async function encryptVaultMetadata(vault: StoredVault, metadataKey: string): Promise<EncryptedPayload> {
  const key = await importMetadataKey(metadataKey);
  return encryptSecretWithKey(vaultMetadataPayload(vault), key, METADATA_AAD);
}

export async function decryptVaultMetadata(record: EncryptedVaultRecord, metadataKey: string): Promise<StoredVault> {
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

export async function decryptMetadataKey(payload: EncryptedPayload, vaultKey: CryptoKey): Promise<string> {
  return decryptSecretWithKey(payload, vaultKey, WRAPPED_METADATA_KEY_AAD);
}

export async function buildEncryptedVaultRecord(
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
