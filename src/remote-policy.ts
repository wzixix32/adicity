import { DEFAULT_RPC_URLS, getRpcConfig } from "./rpc";
import { DEFAULT_GATEWAYS, FALLBACK_IPFS_GATEWAY, getGatewayConfig } from "./gateways";

export async function allowedRemoteOrigins(): Promise<Set<string>> {
  const [rpc, gateways] = await Promise.all([getRpcConfig(), getGatewayConfig()]);
  const urls = [
    DEFAULT_GATEWAYS.ipfs,
    DEFAULT_GATEWAYS.arweave,
    FALLBACK_IPFS_GATEWAY,
    "https://assets.hiro.so",
    gateways.ipfs,
    gateways.arweave,
    ...Object.values(DEFAULT_RPC_URLS),
    ...Object.values(rpc),
  ];
  const origins = new Set<string>();
  for (const raw of urls) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") origins.add(parsed.origin);
    } catch {
      // Ignore malformed configured URLs; the RPC module validates them separately.
    }
  }
  return origins;
}

export async function isAllowedRemoteUrl(raw: string): Promise<boolean> {
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    return (await allowedRemoteOrigins()).has(parsed.origin);
  } catch {
    return false;
  }
}
