import {
  AuthType,
  TransactionSigner,
  deserializeTransaction,
  isSingleSig,
  serializeTransaction,
  sponsorTransaction,
} from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";
import type { Network } from "./wallet";

export const SPONSOR_HANDOFF_TYPE = "adicity-sponsored-transaction";

export interface SponsorHandoff {
  type: typeof SPONSOR_HANDOFF_TYPE;
  version: 1;
  network: Network;
  txHex: string;
}

export interface SponsorTransactionResult {
  txHex: string;
  sponsored: boolean;
  handoff?: SponsorHandoff;
}

function normalizeHex(value: unknown, field: string): string {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(field + " is missing");
  return text;
}

export function createSponsorHandoff(txHex: string, network: Network): SponsorHandoff {
  return { type: SPONSOR_HANDOFF_TYPE, version: 1, network, txHex: normalizeHex(txHex, "Transaction") };
}

export function readSponsorTransactionHex(params: any, expectedNetwork?: Network): string {
  const direct = params?.transaction ?? params?.txHex;
  const handoff = params?.handoff;
  let raw = direct;
  if (handoff !== undefined && handoff !== null) {
    if (typeof handoff !== "object" || Array.isArray(handoff)) throw new Error("Invalid sponsorship handoff");
    const value = handoff as Record<string, unknown>;
    if (value.type !== SPONSOR_HANDOFF_TYPE) throw new Error("Unsupported sponsorship handoff type");
    if (value.version !== 1) throw new Error("Unsupported sponsorship handoff version");
    if (value.network !== "mainnet" && value.network !== "testnet") throw new Error("Invalid sponsorship handoff network");
    if (expectedNetwork && value.network !== expectedNetwork)
      throw new Error("Sponsorship handoff network does not match the active account");
    if (typeof value.txHex !== "string" || !value.txHex.trim()) throw new Error("Sponsorship handoff is missing a transaction");
    if (raw !== undefined && raw !== null && normalizeHex(raw, "Transaction") !== value.txHex) {
      throw new Error("Transaction does not match the sponsorship handoff");
    }
    raw = value.txHex;
  }
  return normalizeHex(raw, "Transaction");
}

export function isSponsoredTransaction(transaction: any): boolean {
  return transaction?.auth?.authType === AuthType.Sponsored;
}

export function hasSponsorSignature(transaction: any): boolean {
  if (!isSponsoredTransaction(transaction)) return false;
  const signature = transaction.auth?.sponsorSpendingCondition?.signature?.data;
  if (typeof signature !== "string") return false;
  const clean = signature.replace(/^0x/i, "");
  return /[1-9a-f]/i.test(clean);
}

export function verifySponsoredOrigin(transaction: any): void {
  if (!isSponsoredTransaction(transaction)) throw new Error("Transaction is not a sponsored transaction");
  transaction.verifyOrigin();
}

export function signOriginTransaction(raw: string, privateKey: string): SponsorTransactionResult {
  const tx = deserializeTransaction(raw);
  const sponsored = isSponsoredTransaction(tx);
  const signer = new TransactionSigner(tx);
  signer.signOrigin(privateKey);
  if (isSingleSig(tx.auth.spendingCondition)) {
    try {
      signer.transaction.verifyOrigin();
    } catch {
      throw new Error("Transaction origin does not match the active account");
    }
  }
  return { txHex: serializeTransaction(signer.transaction), sponsored };
}

export async function signSponsorTransaction(
  raw: string,
  sponsorPrivateKey: string,
  fee: bigint,
  sponsorNonce: bigint,
  network: StacksNetwork
): Promise<string> {
  const tx = deserializeTransaction(raw);
  if (!isSponsoredTransaction(tx)) throw new Error("Transaction is not a sponsored transaction");
  if (hasSponsorSignature(tx)) throw new Error("Transaction already has a sponsor signature");
  verifySponsoredOrigin(tx);
  const sponsored = await sponsorTransaction({
    transaction: tx,
    sponsorPrivateKey,
    fee,
    sponsorNonce,
    network,
  });
  return serializeTransaction(sponsored);
}
