import {
  ClarityType,
  PostConditionMode,
  broadcastTransaction,
  deserializeCV,
  deserializePostConditionWire,
  estimateTransactionByteLength,
  fetchFeeEstimate,
  fetchFeeEstimateTransaction,
  serializePayloadBytes,
  serializeTransaction,
  wireToPostCondition,
} from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";

export type FeePriority = "low" | "standard" | "high";

function feeFromEstimate(value: unknown): bigint {
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint") {
    throw new Error("Invalid fee estimate");
  }
  let fee: bigint;
  try {
    fee = BigInt(value);
  } catch {
    throw new Error("Invalid fee estimate");
  }
  if (fee < 0n) throw new Error("Invalid fee estimate");
  return fee;
}

export async function estimateTransactionFee(transaction: any, network: StacksNetwork, priority: FeePriority = "low"): Promise<bigint> {
  try {
    const estimates = await fetchFeeEstimateTransaction({
      payload: Array.from(serializePayloadBytes(transaction.payload), (byte) => byte.toString(16).padStart(2, "0")).join(""),
      estimatedLength: estimateTransactionByteLength(transaction),
      network,
    });
    if (!Array.isArray(estimates)) throw new Error("No fee estimate returned");
    const index = priority === "high" ? 2 : priority === "standard" ? 1 : 0;
    const estimate = estimates[Math.min(index, estimates.length - 1)] ?? estimates[0];
    if (!estimate || estimate.fee === undefined) throw new Error("No fee estimate returned");
    return feeFromEstimate(estimate.fee);
  } catch {
    return feeFromEstimate(await fetchFeeEstimate({ transaction, network }));
  }
}

export async function broadcastStacksTransaction(transaction: any, network: StacksNetwork) {
  const result = await broadcastTransaction({ transaction, network });
  const response = result as any;
  if ("error" in response) throw new Error(response.reason || response.error);
  return { txid: response.txid, transaction: serializeTransaction(transaction) };
}

export function parseCustomFee(value: unknown): bigint | null {
  if (value === undefined || value === null || value === "") return null;
  const raw = typeof value === "bigint" ? value : BigInt(String(value));
  if (raw <= 0n) throw new Error("Fee must be greater than zero");
  return raw;
}

export function parseNonceValue(value: unknown): bigint {
  const text = String(value ?? "").trim();
  if (!/^(?:0x[0-9a-f]+|\d+)$/i.test(text)) throw new Error("Nonce must be a non-negative integer");
  return BigInt(text);
}

function bytesFromHex(value: string): Uint8Array {
  const hex = String(value).replace(/^0x/, "");
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) throw new Error("Invalid post-condition hex");
  return Uint8Array.from(hex.match(/../g) || [], (byte) => parseInt(byte, 16));
}

export function parsePostConditions(values: unknown): any[] {
  if (!Array.isArray(values)) return [];
  return values.map((value) => {
    if (typeof value !== "string") throw new Error("Invalid post-condition");
    try {
      return wireToPostCondition(deserializePostConditionWire(bytesFromHex(value)));
    } catch {
      throw new Error("Unable to decode post-condition");
    }
  });
}

export function parsePostConditionMode(value: unknown): PostConditionMode {
  if (value === undefined || value === null || value === "") return PostConditionMode.Deny;
  if (value === "allow" || value === PostConditionMode.Allow) return PostConditionMode.Allow;
  if (value === "deny" || value === PostConditionMode.Deny) return PostConditionMode.Deny;
  if (value === "originator" || value === PostConditionMode.Originator) return PostConditionMode.Originator;
  throw new Error("Post-condition mode must be allow, deny, or originator");
}

export function parseNftAssetIdentifier(value: unknown) {
  const raw = String(value || "").trim();
  const separator = raw.indexOf("::");
  if (separator <= 0) throw new Error("Invalid SIP-009 asset identifier");
  const contract = raw.slice(0, separator).trim();
  const assetName = raw.slice(separator + 2).trim();
  const [contractAddress, contractName] = contract.split(".");
  if (!contractAddress || !contractName || !assetName) throw new Error("Invalid SIP-009 asset identifier");
  return { contract, contractAddress, contractName, assetName };
}

export function parseUintClarityValue(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string") {
    const text = value.trim();
    if (/^\d+$/.test(text)) return BigInt(text);
    if (/^u\d+$/.test(text)) return BigInt(text.slice(1));
    if (/^0x[0-9a-f]+$/i.test(text)) {
      const cv = deserializeCV(text);
      if (cv.type !== ClarityType.UInt) throw new Error("Collectible asset id must be a uint");
      return BigInt(String(cv.value));
    }
  }
  if (value && typeof value === "object") {
    const item = value as { type?: unknown; value?: unknown };
    if (item.type === "uint" && item.value !== undefined) return BigInt(String(item.value));
  }
  throw new Error("Invalid collectible asset id");
}
