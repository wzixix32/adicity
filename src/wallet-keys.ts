import { base58check } from "@scure/base";
import { sha256 } from "@noble/hashes/sha256";
import { mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { HDKey } from "@scure/bip32";
import {
  getAddressFromPrivateKey,
  privateKeyToPublic,
  publicKeyToHex,
} from "@stacks/transactions";
import { WalletError, type AccountMeta, type Network, type ParsedDerivationPath } from "./wallet-types";
import { bytesToHex } from "./wallet-crypto";

export const DEFAULT_PATH = "m/44'/5757'/0'/0/0";

const VALID_MNEMONIC_WORD_COUNTS = new Set([12, 15, 18, 21, 24]);

export function normalizeMnemonicInput(mnemonic: string): string {
  const normalized = mnemonic.trim().toLowerCase().replace(/\s+/g, " ");
  const words = normalized ? normalized.split(" ") : [];
  if (!VALID_MNEMONIC_WORD_COUNTS.has(words.length) || !validateMnemonic(normalized, wordlist)) {
    throw new WalletError("INVALID_MNEMONIC", "Invalid BIP-39 recovery phrase");
  }
  return normalized;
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

export function normalizePrivateKey(value: string): string {
  const trimmed = value.trim();
  const raw = trimmed.replace(/^0x/i, "").toLowerCase();
  // Preserve the compressed/uncompressed form. A 66-character hex key ends in
  // 01; WIF encodes the same flag as an extra 01 byte in a 34-byte payload.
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
    return payload.length === 34 ? `${secret}01` : secret;
  }
  return raw;
}

export function derivePrivateKey(mnemonic: string, path: string): string {
  const normalized = parseDerivationPath(path).path;
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic));
  const child = root.derive(normalized);
  if (!child.privateKey) {
    throw new WalletError("VALIDATION_ERROR", "Unable to derive account");
  }
  return `${bytesToHex(child.privateKey)}01`;
}

export function accountMetaFromPrivateKey(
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
