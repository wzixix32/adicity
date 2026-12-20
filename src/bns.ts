import { Cl, ClarityType, cvToString, type ClarityValue } from "@stacks/transactions";
import type { Network } from "./wallet";
import { isValidPrincipalOrContract } from "./address";
import { getRpcUrl } from "./rpc";
import { fetchWithTimeout, readContract, readJsonWithLimit } from "./metadata";
import { getNftHoldings } from "./nft-holdings";

export const BNS_V2_CONTRACTS: Record<Network, string> = {
  mainnet: "SP2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D96YPGZF.BNS-V2",
  testnet: "ST2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D9SZJQ0M.BNS-V2",
};

export const BNS_V2_ASSET_NAME = "BNS-V2";

export interface BnsNameInfo {
  name: string;
  namespace: string;
  fqdn: string;
}

export interface ResolvedBnsName extends BnsNameInfo {
  owner: string;
}

export interface BnsProfile {
  primary: BnsNameInfo | null;
  names: BnsNameInfo[];
}

export interface ResolvedRecipient {
  address: string;
  bns: BnsNameInfo | null;
  network: Network;
}

export interface BnsLookupOptions {
  refresh?: boolean;
}

const BNS_GRACE_BLOCKS = 5000n;
const CACHE_MS = 30_000;
const PRIMARY_NOT_SET_ERROR = 131n;

const cache = new Map<string, { expiresAt: number; value: unknown }>();

function readCache<T>(key: string): T | undefined {
  const entry = cache.get(key) as { expiresAt: number; value: T } | undefined;
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeCache<T>(key: string, value: T): T {
  cache.set(key, { expiresAt: Date.now() + CACHE_MS, value });
  return value;
}

function optionalInner(value: ClarityValue): ClarityValue | null {
  if (value.type === ClarityType.OptionalSome) return value.value;
  if (value.type === ClarityType.OptionalNone) return null;
  throw new Error("Expected an optional Clarity value");
}

function responseInner(value: ClarityValue): ClarityValue {
  if (value.type === ClarityType.ResponseOk) return value.value;
  if (value.type === ClarityType.ResponseErr) {
    throw new Error("BNS contract returned " + cvToString(value));
  }
  return value;
}

function decodeAsciiBuffer(value: ClarityValue): string {
  if (value.type !== ClarityType.Buffer) throw new Error("Expected a Clarity buffer");
  const hex = String(value.value);
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) throw new Error("Invalid buffer value");
  const bytes = Uint8Array.from(hex.match(/../g) ?? [], (item) => parseInt(item, 16));
  return new TextDecoder().decode(bytes);
}

function tupleField(value: ClarityValue, field: string): ClarityValue {
  if (value.type !== ClarityType.Tuple) throw new Error("Expected a Clarity tuple");
  const fieldValue = value.value[field];
  if (!fieldValue) throw new Error("Missing tuple field: " + field);
  return fieldValue;
}

function errorCode(value: ClarityValue): bigint | null {
  if (value.type !== ClarityType.ResponseErr) return null;
  const inner = value.value;
  return inner.type === ClarityType.UInt ? BigInt(inner.value) : null;
}

function nameInfoFromTuple(tuple: ClarityValue): BnsNameInfo {
  const name = decodeAsciiBuffer(tupleField(tuple, "name"));
  const namespace = decodeAsciiBuffer(tupleField(tuple, "namespace"));
  if (!isValidNamePart(name, 48) || !isValidNamePart(namespace, 20)) {
    throw new Error("BNS contract returned an invalid name");
  }
  return { name, namespace, fqdn: name + "." + namespace };
}

function isValidNamePart(value: string, maxBytes: number): boolean {
  if (!value || new TextEncoder().encode(value).length > maxBytes) return false;
  return /^[a-z0-9_-]+$/.test(value);
}

function parseNameParts(value: unknown): BnsNameInfo | null {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [name, namespace] = parts;
  if (!isValidNamePart(name, 48) || !isValidNamePart(namespace, 20)) return null;
  return { name, namespace, fqdn: name + "." + namespace };
}

function parseNameOrThrow(value: unknown): BnsNameInfo {
  const parsed = parseNameParts(value);
  if (!parsed) throw new Error("Invalid BNS name; use name.namespace");
  return parsed;
}

export function parseBnsName(value: unknown): BnsNameInfo | null {
  return parseNameParts(value);
}

export function isBnsCollection(contract: unknown, assetName: unknown): boolean {
  const normalized = String(contract ?? "").trim();
  return String(assetName ?? "").trim() === BNS_V2_ASSET_NAME &&
    Object.values(BNS_V2_CONTRACTS).includes(normalized);
}

export function defaultBnsCollections(): Record<Network, string[]> {
  return {
    mainnet: [BNS_V2_CONTRACTS.mainnet + "::" + BNS_V2_ASSET_NAME],
    testnet: [BNS_V2_CONTRACTS.testnet + "::" + BNS_V2_ASSET_NAME],
  };
}

function throwBnsError(value: ClarityValue): never {
  throw new Error("BNS contract returned " + cvToString(value));
}

async function getBnsNameByIdUncached(tokenId: string, network: Network): Promise<BnsNameInfo | null> {
  const contract = BNS_V2_CONTRACTS[network];
  const result = await readContract(contract, "get-bns-from-id", [Cl.uint(BigInt(tokenId))], contract.split(".")[0], network);
  const inner = optionalInner(result);
  if (!inner) return null;
  return nameInfoFromTuple(inner);
}

export async function getBnsNameById(tokenId: string, network: Network, options: BnsLookupOptions = {}): Promise<BnsNameInfo | null> {
  const key = "id|" + network + "|" + tokenId;
  if (!options.refresh) {
    const hit = readCache<BnsNameInfo | null>(key);
    if (hit !== undefined) return hit;
  }
  const value = await getBnsNameByIdUncached(tokenId, network);
  return writeCache(key, value);
}

async function getCurrentBurnBlockHeight(network: Network, options: BnsLookupOptions = {}): Promise<bigint> {
  const key = "burn|" + network;
  if (!options.refresh) {
    const hit = readCache<bigint>(key);
    if (hit !== undefined) return hit;
  }
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(base + "/v2/info");
  if (!response.ok) throw new Error("Unable to read Stacks burn height (HTTP " + response.status + ")");
  const data = await readJsonWithLimit<{ burn_block_height?: number | string }>(response);
  const height = BigInt(data.burn_block_height ?? -1);
  if (height < 0n) throw new Error("Stacks API returned no burn height");
  return writeCache(key, height);
}

export async function resolveBnsName(value: unknown, network: Network, options: BnsLookupOptions = {}): Promise<ResolvedBnsName> {
  const parsed = parseNameOrThrow(value);
  const key = "resolve|" + network + "|" + parsed.fqdn;
  if (!options.refresh) {
    const hit = readCache<ResolvedBnsName>(key);
    if (hit !== undefined) return hit;
  }
  const contract = BNS_V2_CONTRACTS[network];
  const sender = contract.split(".")[0];
  const result = await readContract(
    contract,
    "can-resolve-name",
    [Cl.bufferFromAscii(parsed.namespace), Cl.bufferFromAscii(parsed.name)],
    sender,
    network
  );
  let response: ClarityValue;
  try {
    response = responseInner(result);
  } catch {
    throw new Error("BNS name does not exist or is not active on this network");
  }
  const owner = cvToString(tupleField(response, "owner"));
  if (!isValidPrincipalOrContract(owner, network)) throw new Error("BNS name owner is invalid for this network");
  const renewal = tupleField(response, "renewal");
  if (renewal.type !== ClarityType.UInt) throw new Error("BNS contract returned an invalid renewal height");
  const renewalHeight = BigInt(renewal.value);
  if (renewalHeight !== 0n) {
    const burnHeight = await getCurrentBurnBlockHeight(network, options);
    if (burnHeight > renewalHeight + BNS_GRACE_BLOCKS) throw new Error("BNS name has expired");
  }
  return writeCache(key, { ...parsed, owner });
}

export async function getPrimaryBnsName(address: string, network: Network, options: BnsLookupOptions = {}): Promise<BnsNameInfo | null> {
  const key = "primary|" + network + "|" + address;
  if (!options.refresh) {
    const hit = readCache<BnsNameInfo | null>(key);
    if (hit !== undefined) return hit;
  }
  const contract = BNS_V2_CONTRACTS[network];
  const result = await readContract(
    contract,
    "get-primary",
    [Cl.principal(address)],
    contract.split(".")[0],
    network
  );
  if (result.type === ClarityType.ResponseErr) {
    if (errorCode(result) === PRIMARY_NOT_SET_ERROR) return writeCache(key, null);
    throwBnsError(result);
  }
  const inner = optionalInner(responseInner(result));
  if (!inner) return writeCache(key, null);
  const info = nameInfoFromTuple(inner);
  try {
    const resolved = await resolveBnsName(info.fqdn, network, options);
    if (resolved.owner !== address) return writeCache(key, null);
  } catch {
    return writeCache(key, null);
  }
  return writeCache(key, info);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

export async function getOwnedBnsNames(address: string, network: Network, options: BnsLookupOptions = {}): Promise<BnsNameInfo[]> {
  const key = "owned|" + network + "|" + address;
  if (!options.refresh) {
    const hit = readCache<BnsNameInfo[]>(key);
    if (hit !== undefined) return hit;
  }
  const tokenIds = await getNftHoldings(BNS_V2_CONTRACTS[network], BNS_V2_ASSET_NAME, address, network);
  const names = await mapLimit(tokenIds, 4, async (tokenId) => {
    try {
      const info = await getBnsNameById(tokenId, network, options);
      if (!info) return null;
      const resolved = await resolveBnsName(info.fqdn, network, options);
      return resolved.owner === address ? info : null;
    } catch {
      return null;
    }
  });
  const unique = new Map<string, BnsNameInfo>();
  for (const info of names) {
    if (info) unique.set(info.fqdn, info);
  }
  const ordered = [...unique.values()].sort((left, right) =>
    left.namespace.localeCompare(right.namespace) || left.name.localeCompare(right.name)
  );
  return writeCache(key, ordered);
}

export async function getBnsProfile(address: string, network: Network, options: BnsLookupOptions = {}): Promise<BnsProfile> {
  const namesPromise = getOwnedBnsNames(address, network, options).catch((): BnsNameInfo[] => []);
  const [primary, names] = await Promise.all([
    getPrimaryBnsName(address, network, options).catch(() => null),
    namesPromise,
  ]);
  if (primary && !names.some((name) => name.fqdn === primary.fqdn)) names.unshift(primary);
  return { primary, names };
}

export async function resolveRecipient(value: unknown, network: Network, options: BnsLookupOptions = {}): Promise<ResolvedRecipient> {
  const raw = String(value ?? "").trim();
  if (isValidPrincipalOrContract(raw, network)) return { address: raw, bns: null, network };
  const bns = parseNameParts(raw);
  if (!bns) throw new Error("Invalid Stacks recipient address or BNS name");
  const resolved = await resolveBnsName(bns.fqdn, network, options);
  return { address: resolved.owner, bns: { name: resolved.name, namespace: resolved.namespace, fqdn: resolved.fqdn }, network };
}
