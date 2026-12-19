import { CONNECTED_SITES_KEY } from "./constants";
import type { Network } from "./wallet";

export interface ConnectedSitePermission {
  origin: string;
  address: string;
  network: Network;
  connectedAt: number;
}

function isNetwork(value: unknown): value is Network {
  return value === "mainnet" || value === "testnet";
}

function permissionKey(origin: string, address: string, network: Network): string {
  return `${network}\n${address}\n${origin}`;
}

export function parseConnectedSitePermissions(value: unknown): ConnectedSitePermission[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const permissions: ConnectedSitePermission[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const origin = typeof record.origin === "string" ? record.origin : "";
    const address = typeof record.address === "string" ? record.address : "";
    if (!origin || !address || !isNetwork(record.network)) continue;
    const key = permissionKey(origin, address, record.network);
    if (seen.has(key)) continue;
    seen.add(key);
    permissions.push({
      origin,
      address,
      network: record.network,
      connectedAt: typeof record.connectedAt === "number" && Number.isFinite(record.connectedAt) ? record.connectedAt : 0,
    });
  }
  return permissions;
}

export async function listConnectedSitePermissions(): Promise<ConnectedSitePermission[]> {
  try {
    const stored = (await browser.storage.local.get(CONNECTED_SITES_KEY)) as Record<string, unknown>;
    return parseConnectedSitePermissions(stored[CONNECTED_SITES_KEY]);
  } catch {
    return [];
  }
}

export async function hasConnectedSitePermission(
  origin: string,
  account: { address: string; network: Network }
): Promise<boolean> {
  if (!origin) return false;
  return (await listConnectedSitePermissions()).some((permission) =>
    permission.origin === origin && permission.address === account.address && permission.network === account.network
  );
}

export async function addConnectedSitePermission(
  origin: string,
  account: { address: string; network: Network }
): Promise<void> {
  if (!origin) return;
  const permissions = await listConnectedSitePermissions();
  if (permissions.some((permission) => permissionKey(permission.origin, permission.address, permission.network) === permissionKey(origin, account.address, account.network))) return;
  permissions.push({ origin, address: account.address, network: account.network, connectedAt: Date.now() });
  await browser.storage.local.set({ [CONNECTED_SITES_KEY]: permissions });
}

export async function removeConnectedSitePermission(
  origin: string,
  address: string,
  network: Network
): Promise<void> {
  const permissions = await listConnectedSitePermissions();
  await browser.storage.local.set({
    [CONNECTED_SITES_KEY]: permissions.filter(
      (permission) => !(permission.origin === origin && permission.address === address && permission.network === network)
    ),
  });
}

export async function removeConnectedSitePermissionsForAccounts(
  accounts: Array<{ address: string; network: Network }>
): Promise<void> {
  if (!accounts.length) return;
  const permissions = await listConnectedSitePermissions();
  const remaining = permissions.filter(
    (permission) =>
      !accounts.some(
        (account) => permission.address === account.address && permission.network === account.network
      )
  );
  if (remaining.length === permissions.length) return;
  await browser.storage.local.set({ [CONNECTED_SITES_KEY]: remaining });
}
