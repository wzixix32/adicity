import { validateStacksAddress } from "@stacks/transactions";
import type { Network } from "./wallet";

const CONTRACT_NAME_RE = /^[a-zA-Z]([a-zA-Z0-9]|[-_])*$/;

function addressNetwork(address: string): Network | null {
  const prefix = address.slice(0, 2);
  if (prefix === "SP" || prefix === "SM") return "mainnet";
  if (prefix === "ST" || prefix === "SN") return "testnet";
  return null;
}

export function principalNetwork(address: string): Network | null {
  const value = String(address ?? "").trim();
  if (!value || !validateStacksAddress(value)) return null;
  return addressNetwork(value);
}

export function isValidPrincipal(address: string, network?: Network): boolean {
  const value = String(address ?? "").trim();
  if (!value || !validateStacksAddress(value)) return false;
  const detected = addressNetwork(value);
  if (!detected) return false;
  return !network || detected === network;
}

export function isValidContractName(name: string): boolean {
  return CONTRACT_NAME_RE.test(String(name ?? ""));
}

export function parseContract(contract: string, network?: Network): { address: string; name: string } {
  const trimmed = String(contract ?? "").trim();
  const parts = trimmed.split(".");
  if (parts.length !== 2) throw new Error("Invalid contract format");
  const [address, name] = parts;
  if (!isValidPrincipal(address, network) || !isValidContractName(name)) {
    throw new Error("Invalid contract identifier");
  }
  return { address, name };
}

export function isValidContractId(contract: string, network?: Network): boolean {
  try {
    parseContract(contract, network);
    return true;
  } catch {
    return false;
  }
}

export function isValidPrincipalOrContract(value: string, network?: Network): boolean {
  const text = String(value ?? "").trim();
  if (!text) return false;
  if (text.includes(".")) return isValidContractId(text, network);
  return isValidPrincipal(text, network);
}
