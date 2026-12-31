export interface GatewayConfig {
  ipfs: string;
  arweave: string;
}

export const GATEWAYS_KEY = "adicity.gateways";
export const DEFAULT_GATEWAYS: GatewayConfig = {
  ipfs: "https://ipfs.io",
  arweave: "https://arweave.net",
};

export const FALLBACK_IPFS_GATEWAY = "https://gateway.pinata.cloud";

let activeGateways: GatewayConfig = { ...DEFAULT_GATEWAYS };

export function normalizeGatewayUrl(value: unknown, label: string): string {
  const raw = value === undefined || value === null ? "" : String(value).trim();
  if (!raw) return "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} must be a valid HTTPS URL`);
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error(`${label} must be a valid HTTPS URL`);
  }
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export function sanitizeGatewayConfig(value: unknown): GatewayConfig {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const read = (key: keyof GatewayConfig, label: string) => {
    try {
      return normalizeGatewayUrl(source[key], label) || DEFAULT_GATEWAYS[key];
    } catch {
      return DEFAULT_GATEWAYS[key];
    }
  };
  return {
    ipfs: read("ipfs", "IPFS gateway"),
    arweave: read("arweave", "Arweave gateway"),
  };
}

export async function getGatewayConfig(): Promise<GatewayConfig> {
  try {
    const stored = (await browser.storage.local.get(GATEWAYS_KEY)) as Record<string, unknown>;
    return sanitizeGatewayConfig(stored[GATEWAYS_KEY]);
  } catch {
    return { ...DEFAULT_GATEWAYS };
  }
}

export async function setGatewayConfig(config: { ipfs?: unknown; arweave?: unknown }): Promise<GatewayConfig> {
  const next: GatewayConfig = {
    ipfs: normalizeGatewayUrl(config?.ipfs, "IPFS gateway") || DEFAULT_GATEWAYS.ipfs,
    arweave: normalizeGatewayUrl(config?.arweave, "Arweave gateway") || DEFAULT_GATEWAYS.arweave,
  };
  await browser.storage.local.set({ [GATEWAYS_KEY]: next });
  activeGateways = next;
  return next;
}

export async function refreshGatewayCache(): Promise<GatewayConfig> {
  activeGateways = await getGatewayConfig();
  return activeGateways;
}

export function currentGateways(): GatewayConfig {
  return activeGateways;
}
