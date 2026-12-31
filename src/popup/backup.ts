import { ADDRESS_BOOK_IMPORTED_IDS_KEY, AUTOLOCK_KEY, AUTOLOCK_MINUTES, DEFAULT_AUTOLOCK_MINUTES, THEME_KEY } from "../constants";
import { ADDRESS_BOOK_KEY, getAddressBookEntries, sanitizeAddressBook, type AddressBookEntry } from "../address-book";
import { getGatewayConfig, normalizeGatewayUrl, setGatewayConfig, type GatewayConfig } from "../gateways";
import { LANGUAGE_KEY, currentLanguage, type Language } from "../i18n";
import { isValidContractId } from "../metadata";
import { getRpcConfig, normalizeRpcUrl, setRpcConfig, type RpcConfig } from "../rpc";
import { createVaultBackupJson, parseVaultBackupJson } from "../vault-backup";
import * as adicityWallet from "../wallet";
import type { EncryptedVaultRecord } from "../wallet-types";
import type { Network } from "../wallet";
import { normalizeImportedAddressBookState, readImportedAddressBookState } from "./address-book";
import { COLLECTIBLE_COLLECTIONS_KEY, TOKENS_KEY, loadNftCollectionStore, loadTokenStore } from "./data";
import { storage } from "./storage";

export interface BackupDataSelection {
  settings: boolean;
  addressBook: boolean;
  assets: boolean;
}

export type BackupDataSection = keyof BackupDataSelection;
export type BackupTheme = "dark" | "light";

export interface BackupSettings {
  language: Language;
  theme: BackupTheme;
  autoLockMinutes: number;
  rpc: RpcConfig;
  gateways: GatewayConfig;
}

export interface BackupAddressBookData {
  entries: AddressBookEntry[];
  importedPrivateAccountIds: string[];
}

export interface BackupAssetsData {
  tokens: Record<Network, string[]>;
  collectibles: Record<Network, string[]>;
}

export interface BackupAppData {
  settings?: BackupSettings;
  addressBook?: BackupAddressBookData;
  assets?: BackupAssetsData;
}

export interface PreparedBackup {
  createdAt: string;
  appVersion?: string;
  vault: EncryptedVaultRecord;
  appData?: BackupAppData;
  sections: BackupDataSection[];
}

const SECTION_ORDER: BackupDataSection[] = ["settings", "addressBook", "assets"];

export function backupSections(appData: BackupAppData | undefined): BackupDataSection[] {
  return appData ? SECTION_ORDER.filter((section) => appData[section] !== undefined) : [];
}

function readTheme(): BackupTheme {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function writeTheme(theme: BackupTheme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // The default theme remains active if local preference storage is unavailable.
  }
}

function writeLanguage(language: Language): void {
  try {
    localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    // The current language remains active if local preference storage is unavailable.
  }
}

async function readAutoLockMinutes(): Promise<number> {
  const stored = Number(await storage.getLocal(AUTOLOCK_KEY));
  return AUTOLOCK_MINUTES.includes(stored as (typeof AUTOLOCK_MINUTES)[number]) ? stored : DEFAULT_AUTOLOCK_MINUTES;
}

function sanitizeAssetStore(raw: unknown): Record<Network, string[]> {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const read = (network: Network) => {
    const entries = Array.isArray(source[network]) ? (source[network] as unknown[]) : [];
    const result: string[] = [];
    for (const entry of entries) {
      if (typeof entry !== "string") continue;
      const [contract, assetName = "", ...rest] = entry.split("::");
      if (!contract || !assetName || rest.length || !isValidContractId(contract, network)) continue;
      const normalized = `${contract}::${assetName}`;
      if (!result.includes(normalized)) result.push(normalized);
    }
    return result;
  };
  return { mainnet: read("mainnet"), testnet: read("testnet") };
}

export async function collectBackupAppData(selection: BackupDataSelection): Promise<BackupAppData | undefined> {
  const appData: BackupAppData = {};
  if (selection.settings) {
    appData.settings = {
      language: currentLanguage(),
      theme: readTheme(),
      autoLockMinutes: await readAutoLockMinutes(),
      rpc: await getRpcConfig(),
      gateways: await getGatewayConfig(),
    };
  }
  if (selection.addressBook) {
    const imported = await readImportedAddressBookState();
    appData.addressBook = {
      entries: await getAddressBookEntries(),
      importedPrivateAccountIds: [...imported.importedPrivateAccountIds],
    };
  }
  if (selection.assets) {
    appData.assets = {
      tokens: sanitizeAssetStore(await loadTokenStore()),
      collectibles: sanitizeAssetStore(await loadNftCollectionStore()),
    };
  }
  return backupSections(appData).length ? appData : undefined;
}

export async function exportBackup(selection: BackupDataSelection, appVersion: string): Promise<{ filename: string; json: string }> {
  const vault = await adicityWallet.exportEncryptedVault();
  const appData = await collectBackupAppData(selection);
  const { json, createdAt } = await createVaultBackupJson({ vault, appData, appVersion });
  return { filename: `adicity-vault-backup-${createdAt.slice(0, 10)}.json`, json };
}

function asRecord(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

function parseBackupSettings(raw: unknown): BackupSettings {
  const source = asRecord(raw, "Invalid settings in backup");
  const language = source.language;
  if (language !== "en" && language !== "zh") throw new Error("Invalid settings in backup");
  const theme = source.theme;
  if (theme !== "dark" && theme !== "light") throw new Error("Invalid settings in backup");
  const autoLockMinutes = source.autoLockMinutes;
  if (typeof autoLockMinutes !== "number" || !AUTOLOCK_MINUTES.includes(autoLockMinutes as (typeof AUTOLOCK_MINUTES)[number])) {
    throw new Error("Invalid settings in backup");
  }
  const rpc = asRecord(source.rpc, "Invalid settings in backup");
  const gateways = asRecord(source.gateways, "Invalid settings in backup");
  let rpcMainnet: string;
  let rpcTestnet: string;
  let ipfs: string;
  let arweave: string;
  try {
    rpcMainnet = normalizeRpcUrl(rpc.mainnet, "Mainnet RPC");
    rpcTestnet = normalizeRpcUrl(rpc.testnet, "Testnet RPC");
    ipfs = normalizeGatewayUrl(gateways.ipfs, "IPFS gateway");
    arweave = normalizeGatewayUrl(gateways.arweave, "Arweave gateway");
  } catch {
    throw new Error("Invalid settings in backup");
  }
  if (!rpcMainnet || !rpcTestnet || !ipfs || !arweave) throw new Error("Invalid settings in backup");
  return {
    language,
    theme,
    autoLockMinutes,
    rpc: { mainnet: rpcMainnet, testnet: rpcTestnet },
    gateways: { ipfs, arweave },
  };
}

function parseBackupAddressBook(raw: unknown): BackupAddressBookData {
  const source = asRecord(raw, "Invalid address book in backup");
  if (!Array.isArray(source.entries)) throw new Error("Invalid address book in backup");
  if (source.importedPrivateAccountIds !== undefined && !Array.isArray(source.importedPrivateAccountIds)) {
    throw new Error("Invalid address book in backup");
  }
  const imported = normalizeImportedAddressBookState({
    importedPrivateAccountIds: source.importedPrivateAccountIds,
  });
  return {
    entries: sanitizeAddressBook(source.entries),
    importedPrivateAccountIds: imported.importedPrivateAccountIds,
  };
}

function parseBackupAssets(raw: unknown): BackupAssetsData {
  const source = asRecord(raw, "Invalid assets in backup");
  const tokens = asRecord(source.tokens, "Invalid assets in backup");
  const collectibles = asRecord(source.collectibles, "Invalid assets in backup");
  return { tokens: sanitizeAssetStore(tokens), collectibles: sanitizeAssetStore(collectibles) };
}

export function parseBackupAppData(raw: unknown): BackupAppData | undefined {
  if (raw === undefined) return undefined;
  const source = asRecord(raw, "Invalid app data in backup");
  for (const key of Object.keys(source)) {
    if (!(SECTION_ORDER as string[]).includes(key)) throw new Error("Unsupported app data in backup");
  }
  const appData: BackupAppData = {};
  if (source.settings !== undefined) appData.settings = parseBackupSettings(source.settings);
  if (source.addressBook !== undefined) appData.addressBook = parseBackupAddressBook(source.addressBook);
  if (source.assets !== undefined) appData.assets = parseBackupAssets(source.assets);
  return backupSections(appData).length ? appData : undefined;
}

export async function prepareBackupImport(text: string): Promise<PreparedBackup> {
  const parsed = await parseVaultBackupJson(text);
  const appData = parseBackupAppData(parsed.appData);
  return {
    createdAt: parsed.createdAt,
    ...(parsed.appVersion ? { appVersion: parsed.appVersion } : {}),
    vault: parsed.vault,
    ...(appData ? { appData } : {}),
    sections: backupSections(appData),
  };
}

export async function applyBackupAppData(appData: BackupAppData | undefined): Promise<void> {
  if (!appData) return;
  if (appData.settings) {
    await setRpcConfig(appData.settings.rpc);
    await setGatewayConfig(appData.settings.gateways);
    await storage.setLocal(AUTOLOCK_KEY, appData.settings.autoLockMinutes);
    writeTheme(appData.settings.theme);
    writeLanguage(appData.settings.language);
  }
  if (appData.addressBook) {
    await storage.setLocal(ADDRESS_BOOK_KEY, appData.addressBook.entries);
    await storage.setLocal(ADDRESS_BOOK_IMPORTED_IDS_KEY, {
      version: 1,
      importedPrivateAccountIds: appData.addressBook.importedPrivateAccountIds,
    });
  }
  if (appData.assets) {
    await storage.setLocal(TOKENS_KEY, appData.assets.tokens);
    await storage.setLocal(COLLECTIBLE_COLLECTIONS_KEY, appData.assets.collectibles);
  }
}

export async function restoreBackup(
  prepared: PreparedBackup,
  password: string,
  options: { replaceExisting?: boolean } = {}
): Promise<void> {
  if (typeof password !== "string" || !password) throw new Error("Enter password");
  await adicityWallet.importEncryptedVault(prepared.vault, password, {
    replaceExisting: Boolean(options.replaceExisting),
  });
  await applyBackupAppData(prepared.appData);
  // The import starts a session with the default auto-lock interval; align it with
  // the restored setting so the first idle period matches Settings.
  if (prepared.appData?.settings) {
    await adicityWallet.touchSession(prepared.appData.settings.autoLockMinutes * 60 * 1000);
  }
}
