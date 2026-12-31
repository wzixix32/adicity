import { isEncryptedVaultRecord } from "./wallet-crypto";
import { VAULT_VERSION, type EncryptedVaultRecord } from "./wallet-types";

export const VAULT_BACKUP_FORMAT = "adicity-vault-backup";
export const VAULT_BACKUP_FORMAT_VERSION = 1;
export const VAULT_BACKUP_MAX_BYTES = 2 * 1024 * 1024;

export interface VaultBackupPayload {
  format: typeof VAULT_BACKUP_FORMAT;
  formatVersion: typeof VAULT_BACKUP_FORMAT_VERSION;
  createdAt: string;
  appVersion?: string;
  vaultVersion: typeof VAULT_VERSION;
  vault: EncryptedVaultRecord;
  appData?: unknown;
}

export interface VaultBackupFile extends VaultBackupPayload {
  checksum: string;
}

export interface ParsedVaultBackup {
  createdAt: string;
  appVersion?: string;
  vault: EncryptedVaultRecord;
  appData?: unknown;
}

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function canonicalPayload(entry: { createdAt: string; appVersion?: string; vault: EncryptedVaultRecord; appData?: unknown }): string {
  // Canonical key order keeps whitespace-only formatting changes valid while still
  // detecting edits to any exported field.
  return JSON.stringify({
    format: VAULT_BACKUP_FORMAT,
    formatVersion: VAULT_BACKUP_FORMAT_VERSION,
    vaultVersion: VAULT_VERSION,
    createdAt: entry.createdAt,
    appVersion: entry.appVersion ?? null,
    vault: entry.vault,
    appData: entry.appData ?? null,
  });
}

async function checksumFor(entry: Parameters<typeof canonicalPayload>[0]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(canonicalPayload(entry)));
  return `sha256:${bytesToHex(new Uint8Array(digest))}`;
}

function assertPlainObject(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

export async function createVaultBackupJson(input: {
  vault: EncryptedVaultRecord;
  appData?: unknown;
  appVersion?: string;
  createdAt?: string;
}): Promise<{ json: string; createdAt: string }> {
  if (!isEncryptedVaultRecord(input.vault)) throw new Error("Invalid vault data in backup");
  const createdAt = input.createdAt ?? new Date().toISOString();
  const appVersion = typeof input.appVersion === "string" && input.appVersion.trim() ? input.appVersion.trim() : undefined;
  const entry = { createdAt, appVersion, vault: input.vault, appData: input.appData };
  const file: VaultBackupFile = {
    format: VAULT_BACKUP_FORMAT,
    formatVersion: VAULT_BACKUP_FORMAT_VERSION,
    createdAt,
    ...(appVersion ? { appVersion } : {}),
    vaultVersion: VAULT_VERSION,
    vault: input.vault,
    ...(input.appData !== undefined ? { appData: input.appData } : {}),
    checksum: await checksumFor(entry),
  };
  const json = `${JSON.stringify(file, null, 2)}\n`;
  if (encoder.encode(json).byteLength > VAULT_BACKUP_MAX_BYTES) throw new Error("Backup file is too large");
  return { json, createdAt };
}

export async function parseVaultBackupJson(text: string): Promise<ParsedVaultBackup> {
  if (typeof text !== "string") throw new Error("Invalid backup file");
  if (encoder.encode(text).byteLength > VAULT_BACKUP_MAX_BYTES) throw new Error("Backup file is too large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Invalid backup file");
  }
  const file = assertPlainObject(parsed, "Invalid backup file");
  if (file.format !== VAULT_BACKUP_FORMAT) throw new Error("Not an Adicity backup file");
  if (file.formatVersion !== VAULT_BACKUP_FORMAT_VERSION) throw new Error("Unsupported backup format version");
  if (file.vaultVersion !== VAULT_VERSION) throw new Error("Unsupported vault version in backup");
  if (typeof file.createdAt !== "string" || !file.createdAt.trim() || file.createdAt.length > 64) {
    throw new Error("Invalid backup metadata");
  }
  if (file.appVersion !== undefined && (typeof file.appVersion !== "string" || file.appVersion.length > 64)) {
    throw new Error("Invalid backup metadata");
  }
  if (!isEncryptedVaultRecord(file.vault)) throw new Error("Invalid vault data in backup");
  const appData = file.appData === null ? undefined : file.appData;
  if (appData !== undefined) assertPlainObject(appData, "Invalid app data in backup");
  const checksum = file.checksum;
  if (typeof checksum !== "string" || checksum.length > 80) throw new Error("Backup file is corrupted or was modified");
  const entry = {
    createdAt: file.createdAt,
    appVersion: file.appVersion,
    vault: file.vault,
    appData,
  };
  let expected: string;
  try {
    expected = await checksumFor(entry);
  } catch {
    throw new Error("Invalid vault data in backup");
  }
  if (checksum !== expected) throw new Error("Backup file is corrupted or was modified");
  return {
    createdAt: file.createdAt,
    ...(file.appVersion ? { appVersion: file.appVersion } : {}),
    vault: file.vault,
    ...(appData !== undefined ? { appData } : {}),
  };
}
