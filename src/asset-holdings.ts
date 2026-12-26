import { isValidPrincipal, parseContract } from "./address";
import { fetchWithTimeout, readJsonWithLimit } from "./metadata";
import { getRpcUrl } from "./rpc";
import type { Network } from "./wallet";

export interface FungibleTokenHolding {
  contract: string;
  assetName: string;
  balance: string;
}

export interface NftCollectionHolding {
  contract: string;
  assetName: string;
  count: string;
}

export interface AddressAssetHoldings {
  fungibleTokens: FungibleTokenHolding[];
  nftCollections: NftCollectionHolding[];
}

interface AssetBalanceEntry {
  balance?: unknown;
  count?: unknown;
}

interface AddressBalancesResponse {
  fungible_tokens?: Record<string, AssetBalanceEntry>;
  non_fungible_tokens?: Record<string, AssetBalanceEntry>;
}

function positiveInteger(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  try {
    const amount = BigInt(String(value));
    return amount > 0n ? amount.toString() : null;
  } catch {
    return null;
  }
}

function parseAssetIdentifier(identifier: string, network: Network) {
  const separator = identifier.indexOf("::");
  if (separator <= 0) return null;
  const contract = identifier.slice(0, separator).trim();
  const assetName = identifier.slice(separator + 2).trim();
  if (!assetName) return null;
  try {
    const parsed = parseContract(contract, network);
    return { contract: `${parsed.address}.${parsed.name}`, assetName };
  } catch {
    return null;
  }
}

function sortHoldings<T extends { contract: string; assetName: string }>(items: T[]): T[] {
  return items.sort(
    (left, right) => left.assetName.localeCompare(right.assetName) || left.contract.localeCompare(right.contract)
  );
}

/**
 * Discovers positive fungible token and collectible holdings for an address
 * using the configured Stacks API endpoint.
 */
export async function getAddressAssetHoldings(address: string, network: Network): Promise<AddressAssetHoldings> {
  if (!isValidPrincipal(address, network)) throw new Error("Invalid owner address");
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(`${base}/extended/v1/address/${encodeURIComponent(address)}/balances`);
  if (!response.ok) throw new Error(`Address holdings HTTP ${response.status}`);
  const data = await readJsonWithLimit<AddressBalancesResponse>(response);

  const fungible = new Map<string, FungibleTokenHolding>();
  for (const [identifier, entry] of Object.entries(data.fungible_tokens || {})) {
    const parsed = parseAssetIdentifier(identifier, network);
    const balance = positiveInteger(entry?.balance);
    if (!parsed || !balance) continue;
    const key = `${parsed.contract}::${parsed.assetName}`;
    if (!fungible.has(key)) fungible.set(key, { ...parsed, balance });
  }

  const collections = new Map<string, NftCollectionHolding>();
  for (const [identifier, entry] of Object.entries(data.non_fungible_tokens || {})) {
    const parsed = parseAssetIdentifier(identifier, network);
    const count = positiveInteger(entry?.count);
    if (!parsed || !count) continue;
    const key = `${parsed.contract}::${parsed.assetName}`;
    if (!collections.has(key)) collections.set(key, { ...parsed, count });
  }

  return {
    fungibleTokens: sortHoldings([...fungible.values()]),
    nftCollections: sortHoldings([...collections.values()]),
  };
}
