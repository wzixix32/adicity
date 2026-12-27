// Types shared by the vault, key derivation, and encryption modules.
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

export interface VaultKdf {
  algorithm: "Argon2id";
  salt: string;
  memoryKiB: number;
  iterations: number;
  parallelism: number;
}

export interface EncryptedPayload {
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

export interface EncryptedVaultRecord {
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
