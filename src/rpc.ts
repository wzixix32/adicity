import { STACKS_MAINNET, STACKS_TESTNET, type StacksNetwork } from "@stacks/network";
import type { Network } from "./wallet";

export type RpcConfig = Record<Network, string>;

export const RPC_STORAGE_KEY = "adicity.rpc";
export const DEFAULT_RPC_URLS: RpcConfig = {
  mainnet: "https://api.hiro.so",
  testnet: "https://api.testnet.hiro.so",
};

export function normalizeRpcUrl(value: unknown, label: string): string {
  const raw = value === undefined || value === null ? "" : String(value).trim();
  if (!raw) return "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} must be a valid URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`${label} must use https (http is only allowed for localhost)`);
  }
  if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new Error(`${label} must use https (http is only allowed for localhost)`);
  }
  if (!url.hostname) throw new Error(`${label} must include a host`);
  if (url.username || url.password) {
    throw new Error(`${label} must not include credentials`);
  }
  if (url.search || url.hash) {
    throw new Error(`${label} must not include a query or fragment`);
  }
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export function sanitizeRpcConfig(value: unknown): RpcConfig {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const read = (network: Network) => {
    try {
      return normalizeRpcUrl(source[network], network === "mainnet" ? "Mainnet RPC" : "Testnet RPC") || DEFAULT_RPC_URLS[network];
    } catch {
      return DEFAULT_RPC_URLS[network];
    }
  };
  return { mainnet: read("mainnet"), testnet: read("testnet") };
}

export async function getRpcConfig(): Promise<RpcConfig> {
  try {
    const stored = await browser.storage.local.get(RPC_STORAGE_KEY);
    return sanitizeRpcConfig(stored[RPC_STORAGE_KEY]);
  } catch {
    return { ...DEFAULT_RPC_URLS };
  }
}

export async function setRpcConfig(config: Partial<RpcConfig>): Promise<RpcConfig> {
  const normalized: RpcConfig = {
    mainnet: normalizeRpcUrl(config?.mainnet, "Mainnet RPC") || DEFAULT_RPC_URLS.mainnet,
    testnet: normalizeRpcUrl(config?.testnet, "Testnet RPC") || DEFAULT_RPC_URLS.testnet,
  };
  await browser.storage.local.set({ [RPC_STORAGE_KEY]: normalized });
  return normalized;
}

export async function getRpcUrl(network: Network): Promise<string> {
  const config = await getRpcConfig();
  return config[network] || DEFAULT_RPC_URLS[network];
}

export async function getStacksNetwork(network: Network): Promise<StacksNetwork> {
  const config = await getRpcConfig();
  const base = network === "mainnet" ? STACKS_MAINNET : STACKS_TESTNET;
  const custom = config[network];
  if (!custom) return base;
  return {
    ...base,
    addressVersion: { ...base.addressVersion },
    client: { ...base.client, baseUrl: custom },
  };
}
