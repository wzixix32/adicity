import { createStorageKey } from "./storage";
import { DEFAULT_SESSION_TTL_MS, SESSION_EXPIRES_KEY, SESSION_METADATA_KEY } from "./constants";
import { MIN_PASSWORD_BITS, meetsPasswordBitFloor } from "./password-bits";
import { generateSecretKey } from "@stacks/wallet-sdk";
import { getAddressFromPrivateKey, getAddressFromPublicKey, privateKeyToPublic, publicKeyToHex } from "@stacks/transactions";
import {
  WalletError,
  VAULT_VERSION,
  type AccountMeta,
  type EncryptedVaultRecord,
  type Network,
  type PrivateAccountRecord,
  type PublicAccount,
  type SigningCredentials,
  type StoredVault,
  type WalletRecord,
  type WalletSummary,
} from "./wallet-types";
import {
  buildEncryptedVaultRecord,
  decryptMetadataKey,
  decryptSecretWithKey,
  decryptVaultMetadata,
  derivePasswordKey,
  encryptSecretWithKey,
  encryptVaultMetadata,
  generateMetadataKey,
  isEncryptedVaultRecord,
  newVaultKdf,
  privateAccountAad,
  walletAad,
} from "./wallet-crypto";
import {
  DEFAULT_PATH,
  accountMetaFromPrivateKey,
  derivePrivateKey,
  normalizeMnemonicInput,
  normalizePrivateKey,
  parseDerivationPath,
} from "./wallet-keys";

export { VAULT_VERSION, WalletError } from "./wallet-types";
export type {
  AccountMeta,
  Network,
  ParsedDerivationPath,
  PrivateAccountRecord,
  PublicAccount,
  SigningCredentials,
  StoredVault,
  WalletErrorCode,
  WalletRecord,
  WalletSummary,
} from "./wallet-types";
export { parseDerivationPath } from "./wallet-keys";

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

function normalizeDisplayName(value: string, kind: string): string {
  const name = value.trim();
  if (!name) throw new WalletError("VALIDATION_ERROR", `${kind} name cannot be empty`);
  return name;
}

function assertValidPassword(password: string): void {
  if (typeof password !== "string" || !meetsPasswordBitFloor(password)) {
    throw new WalletError("VALIDATION_ERROR", `Password must be at least ${MIN_PASSWORD_BITS} bits when encoded as UTF-8`);
  }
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

function toPublicAccount(meta: AccountMeta, network: Network, index: number, activeAccountId: string | null): PublicAccount {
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
  const activeAcc = record.accounts.find((a) => a.id === record.activeAccountId) ?? record.accounts[0];
  return {
    id: record.id,
    name: record.name,
    network: record.network,
    activeAddress: activeAcc?.address ?? "",
    accountCount: record.accounts.length,
    active: record.id === vault.activeWalletId && !vault.activePrivateAccountId,
  };
}

function toPublicPrivateAccount(record: PrivateAccountRecord, index: number, active: boolean): PublicAccount {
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

async function decryptVaultRecordWithPassword(
  record: EncryptedVaultRecord,
  password: string
): Promise<{
  vault: StoredVault;
  vaultKey: CryptoKey;
  metadataKey: string;
}> {
  const vaultKey = await vaultKeyForPassword(record, password);
  const metadataKey = await decryptMetadataKey(record.wrappedMetadataKey, vaultKey);
  const vault = await decryptVaultMetadata(record, metadataKey);
  await assertVaultPassword(vault, vaultKey);
  return { vault, vaultKey, metadataKey };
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
  return decryptVaultRecordWithPassword(record, password);
}

async function decryptWalletRecord(record: WalletRecord, key: CryptoKey): Promise<string> {
  return decryptSecretWithKey(record, key, walletAad(record.id));
}

async function decryptPrivateAccountRecord(record: PrivateAccountRecord, key: CryptoKey): Promise<string> {
  return decryptSecretWithKey(record, key, privateAccountAad(record.id));
}

async function assertAllVaultSecrets(vault: StoredVault, key: CryptoKey): Promise<void> {
  try {
    for (const wallet of vault.wallets) await decryptWalletRecord(wallet, key);
    for (const account of vault.privateAccounts) await decryptPrivateAccountRecord(account, key);
  } catch {
    throw new WalletError("VALIDATION_ERROR", "Vault data is corrupted");
  }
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
  const activeWallet = vault.activeWalletId ? vault.wallets.find((wallet) => wallet.id === vault.activeWalletId) : undefined;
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
  await withVaultLock(async () => {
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

export async function createVault(mnemonic: string, password: string, network: Network, walletName = "Wallet 1"): Promise<WalletSummary> {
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
    const record = await newPrivateAccountRecord(privateKey, network, accountName?.trim() || "Imported 1", key);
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

export async function unlockVault(password: string, ttlMs = DEFAULT_SESSION_TTL_MS): Promise<WalletSummary | undefined> {
  return withVaultLock(async () => {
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
  return withVaultLock(async () => {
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

export async function addWallet(mnemonic: string, network: Network, name: string | undefined, password: string): Promise<WalletSummary> {
  return withVaultLock(async () => {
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
  return withVaultLock(async () => {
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
  return activeWallet.accounts.map((meta, index) => toPublicAccount(meta, activeWallet.network, index, activeWallet.activeAccountId));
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

export async function exportEncryptedVault(): Promise<EncryptedVaultRecord> {
  return withVaultLock(async () => {
    const record = await vaultStore.get();
    if (!record) throw new WalletError("NOT_INITIALIZED", "Wallet is not initialized");
    if (!isEncryptedVaultRecord(record)) {
      throw new WalletError("VALIDATION_ERROR", "Unsupported vault format");
    }
    return structuredClone(record);
  });
}

// Restores an encrypted vault record without re-encrypting it. The password is used
// only to verify every encrypted secret before the local vault is replaced.
export async function importEncryptedVault(
  record: EncryptedVaultRecord,
  password: string,
  options: { replaceExisting?: boolean } = {}
): Promise<WalletSummary | undefined> {
  return withVaultLock(async () => {
    if (!isEncryptedVaultRecord(record)) throw new WalletError("VALIDATION_ERROR", "Invalid vault backup");
    const existing = await vaultStore.get();
    if (existing !== undefined) {
      if (!isEncryptedVaultRecord(existing)) {
        throw new WalletError("VALIDATION_ERROR", "Unsupported vault format");
      }
      if (!options.replaceExisting) throw new WalletError("VALIDATION_ERROR", "A vault already exists");
    }
    const { vault, vaultKey, metadataKey } = await decryptVaultRecordWithPassword(record, password);
    await assertAllVaultSecrets(vault, vaultKey);
    await vaultStore.set(structuredClone(record));
    await startSession(metadataKey);
    const activeWallet = activeWalletRecord(vault);
    return activeWallet ? toWalletSummary(vault, activeWallet) : undefined;
  });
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
  return withVaultLock(async () => {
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
  return withVaultLock(async () => {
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
  return withVaultLock(async () => {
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
    const wallets = vault.wallets.map((entry, index) => (index === walletIndex ? { ...entry, accounts, activeAccountId } : entry));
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
        privateAccounts: vault.privateAccounts.map((account) => (account.id === accountId ? updated : account)),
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
        privateAccounts: vault.privateAccounts.map((account) => (account.id === updated.id ? updated : account)),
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
    return wallet.accounts.map((meta, index) => toPublicAccount(meta, wallet.network, index, wallet.activeAccountId));
  });
}

export async function getSigningCredentials(password: string, accountId?: string): Promise<SigningCredentials> {
  return withVaultLock(async () => {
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

export async function getSigningCredentialsForAddress(password: string, address: string, network: Network): Promise<SigningCredentials> {
  return withVaultLock(async () => {
    const { vault, vaultKey: key } = await loadVaultWithPassword(password);

    const privateAccount = vault.privateAccounts.find((account) => account.network === network && account.address === address);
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
  return withVaultLock(async () => {
    const { vault, vaultKey } = await loadVaultWithPassword(password);
    const activeWallet = activeWalletRecord(vault);
    if (!activeWallet) {
      throw new WalletError("VALIDATION_ERROR", "Recovery phrase is only available for mnemonic wallets");
    }
    return decryptWalletRecord(activeWallet, vaultKey);
  });
}

export async function exportPrivateKey(password: string, accountId?: string): Promise<string> {
  return withVaultLock(async () => {
    const { vault, vaultKey } = await loadVaultWithPassword(password);
    const account = accountId ? vault.privateAccounts.find((entry) => entry.id === accountId) : activePrivateRecord(vault);
    if (!account) {
      throw new WalletError("VALIDATION_ERROR", "Private key is only available for imported accounts");
    }
    return decryptPrivateAccountRecord(account, vaultKey);
  });
}

export function newMnemonic(): string {
  return generateSecretKey(256);
}
