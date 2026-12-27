import { Cl, ClarityType, cvToString, type ClarityValue } from "@stacks/transactions";
import type { Network } from "./wallet";
import { isValidPrincipal, isValidPrincipalOrContract } from "./address";
import { getRpcUrl } from "./rpc";
import { fetchWithTimeout, readContract, readJsonWithLimit } from "./metadata";
import { getNftHoldings } from "./nft-holdings";

export const BNS_V2_CONTRACTS: Record<Network, string> = {
  mainnet: "SP2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D96YPGZF.BNS-V2",
  testnet: "ST2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D9SZJQ0M.BNS-V2",
};

export const BNS_ZONEFILE_RESOLVERS: Record<Network, string> = {
  mainnet: "SP2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D96YPGZF.zonefile-resolver",
  testnet: "ST2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D9SZJQ0M.zonefile-resolver",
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

export interface BnsSubdomainInfo {
  label: string;
  name: string;
  namespace: string;
  parentFqdn: string;
  fqdn: string;
}

export interface ResolvedBnsSubdomain extends BnsSubdomainInfo {
  owner: string;
}

export type BnsRecipientName = BnsNameInfo | BnsSubdomainInfo;

export interface BnsProfile {
  primary: BnsNameInfo | null;
  names: BnsNameInfo[];
}

export interface ResolvedRecipient {
  address: string;
  bns: BnsRecipientName | null;
  network: Network;
}

const BNS_GRACE_BLOCKS = 5000n;
const BNS_ZONEFILE_MAX_BYTES = 8192;
// BNS-V2 and zonefile-resolver use (buff 48) names, (buff 20) namespaces,
// 8,192-byte zonefiles, and a 5,000-block grace period. Subdomain labels are
// zonefile JSON keys, not contract name buffers; the wallet applies the BNSv2
// API label charset here without adding a documented length limit.
const BNS_NAME_MAX_BYTES = 48;
const BNS_NAMESPACE_MAX_BYTES = 20;
const BNS_LABEL_PATTERN = /^[a-z0-9_-]+$/;
const PRIMARY_NOT_SET_ERROR = 131n;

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
  if (!isValidNamePart(name, BNS_NAME_MAX_BYTES) || !isValidNamePart(namespace, BNS_NAMESPACE_MAX_BYTES)) {
    throw new Error("BNS contract returned an invalid name");
  }
  return { name, namespace, fqdn: name + "." + namespace };
}

function isValidNamePart(value: string, maxBytes: number): boolean {
  if (!value || new TextEncoder().encode(value).length > maxBytes) return false;
  return BNS_LABEL_PATTERN.test(value);
}

function isValidSubdomainLabel(value: string): boolean {
  return Boolean(value) && BNS_LABEL_PATTERN.test(value);
}

function parseNameParts(value: unknown): BnsNameInfo | null {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [name, namespace] = parts;
  if (!isValidNamePart(name, BNS_NAME_MAX_BYTES) || !isValidNamePart(namespace, BNS_NAMESPACE_MAX_BYTES)) return null;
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

function parseSubdomainParts(value: unknown): BnsSubdomainInfo | null {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [label, name, namespace] = parts;
  if (!isValidSubdomainLabel(label) || !isValidNamePart(name, BNS_NAME_MAX_BYTES) || !isValidNamePart(namespace, BNS_NAMESPACE_MAX_BYTES))
    return null;
  const parentFqdn = name + "." + namespace;
  return { label, name, namespace, parentFqdn, fqdn: label + "." + parentFqdn };
}

export function parseBnsSubdomain(value: unknown): BnsSubdomainInfo | null {
  return parseSubdomainParts(value);
}

export function parseBnsRecipient(value: unknown): BnsRecipientName | null {
  return parseNameParts(value) ?? parseSubdomainParts(value);
}

export function isBnsCollection(contract: unknown, assetName: unknown): boolean {
  const normalized = String(contract ?? "").trim();
  return String(assetName ?? "").trim() === BNS_V2_ASSET_NAME && Object.values(BNS_V2_CONTRACTS).includes(normalized);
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

export async function getBnsNameById(tokenId: string, network: Network): Promise<BnsNameInfo | null> {
  const contract = BNS_V2_CONTRACTS[network];
  const result = await readContract(contract, "get-bns-from-id", [Cl.uint(BigInt(tokenId))], contract.split(".")[0], network);
  const inner = optionalInner(result);
  if (!inner) return null;
  return nameInfoFromTuple(inner);
}

async function getCurrentBurnBlockHeight(network: Network): Promise<bigint> {
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(base + "/v2/info");
  if (!response.ok) throw new Error("Unable to read Stacks burn height (HTTP " + response.status + ")");
  const data = await readJsonWithLimit<{ burn_block_height?: number | string }>(response);
  const height = BigInt(data.burn_block_height ?? -1);
  if (height < 0n) throw new Error("Stacks API returned no burn height");
  return height;
}

export async function resolveBnsName(value: unknown, network: Network): Promise<ResolvedBnsName> {
  const parsed = parseNameOrThrow(value);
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
    const burnHeight = await getCurrentBurnBlockHeight(network);
    if (burnHeight > renewalHeight + BNS_GRACE_BLOCKS) throw new Error("BNS name has expired");
  }
  return { ...parsed, owner };
}

function zonefileErrorMessage(result: ClarityValue): string {
  const code = errorCode(result);
  switch (code) {
    case 101n:
      return "BNS zonefile not found";
    case 102n:
      return "BNS name does not exist or is not active on this network";
    case 103n:
      return "BNS namespace does not exist on this network";
    case 104n:
      return "BNS zonefile is revoked";
    case 105n:
      return "BNS migration is in progress";
    case 106n:
      return "BNS name has expired";
    default:
      return "BNS zonefile resolver returned " + cvToString(result);
  }
}

function decodeBnsZonefileBuffer(value: ClarityValue): string {
  if (value.type !== ClarityType.Buffer) throw new Error("Expected a Clarity buffer");
  const hex = String(value.value);
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) throw new Error("Invalid BNS zonefile buffer");
  if (hex.length / 2 > BNS_ZONEFILE_MAX_BYTES) throw new Error("BNS zonefile exceeds 8 KB");
  const bytes = Uint8Array.from(hex.match(/../g) ?? [], (item) => parseInt(item, 16));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    throw new Error("BNS zonefile is not valid UTF-8");
  }
}

async function readBnsZonefile(name: string, namespace: string, network: Network): Promise<string> {
  const contract = BNS_ZONEFILE_RESOLVERS[network];
  const result = await readContract(
    contract,
    "resolve-name",
    [Cl.bufferFromAscii(name), Cl.bufferFromAscii(namespace)],
    contract.split(".")[0],
    network
  );
  if (result.type === ClarityType.ResponseErr) throw new Error(zonefileErrorMessage(result));
  const inner = responseInner(result);
  const optional = optionalInner(inner);
  if (!optional) throw new Error("BNS zonefile is not available for the current owner");
  return decodeBnsZonefileBuffer(optional);
}

export function parseBnsZonefileSubdomains(raw: string): Map<string, string> {
  if (typeof raw !== "string") throw new Error("BNS zonefile must be text");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("BNS zonefile is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("BNS zonefile must be a JSON object");
  }
  const zonefile = parsed as Record<string, unknown>;
  const hasInline = Object.prototype.hasOwnProperty.call(zonefile, "subdomains");
  const hasExternal =
    Object.prototype.hasOwnProperty.call(zonefile, "externalSubdomainsFile") ||
    Object.prototype.hasOwnProperty.call(zonefile, "externalSubdomainFile");
  if (!hasInline) {
    if (hasExternal) throw new Error("External BNS subdomain files are not supported");
    throw new Error("BNS zonefile does not contain subdomains");
  }
  if (hasExternal) throw new Error("BNS zonefile contains conflicting subdomain sources");

  const entries: Array<[string, unknown]> = [];
  const rawSubdomains = zonefile.subdomains;
  if (Array.isArray(rawSubdomains)) {
    for (const item of rawSubdomains) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error("BNS zonefile subdomains must contain objects");
      }
      entries.push(...Object.entries(item as Record<string, unknown>));
    }
  } else if (rawSubdomains && typeof rawSubdomains === "object") {
    entries.push(...Object.entries(rawSubdomains as Record<string, unknown>));
  } else {
    throw new Error("BNS zonefile subdomains must be an array or object");
  }

  const subdomains = new Map<string, string>();
  for (const [rawLabel, entry] of entries) {
    const label = rawLabel.toLowerCase();
    if (!label) throw new Error("BNS zonefile contains an empty subdomain label");
    const owner = entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>).owner : undefined;
    if (typeof owner !== "string" || !owner.trim()) {
      throw new Error("BNS zonefile subdomain is missing an owner");
    }
    if (subdomains.has(label)) throw new Error("BNS zonefile contains duplicate subdomain labels");
    subdomains.set(label, owner.trim());
  }
  return subdomains;
}

export async function resolveBnsSubdomain(value: unknown, network: Network): Promise<ResolvedBnsSubdomain> {
  const parsed = parseSubdomainParts(value);
  if (!parsed) throw new Error("Invalid BNS subdomain; use label.name.namespace");
  const raw = await readBnsZonefile(parsed.name, parsed.namespace, network);
  const owner = parseBnsZonefileSubdomains(raw).get(parsed.label);
  if (!owner) throw new Error("BNS subdomain not found");
  if (!isValidPrincipal(owner, network)) throw new Error("BNS subdomain must resolve to a standard Stacks address");
  return { ...parsed, owner };
}

export async function getPrimaryBnsName(address: string, network: Network): Promise<BnsNameInfo | null> {
  const contract = BNS_V2_CONTRACTS[network];
  const result = await readContract(contract, "get-primary", [Cl.principal(address)], contract.split(".")[0], network);
  if (result.type === ClarityType.ResponseErr) {
    if (errorCode(result) === PRIMARY_NOT_SET_ERROR) return null;
    throwBnsError(result);
  }
  const inner = optionalInner(responseInner(result));
  if (!inner) return null;
  const info = nameInfoFromTuple(inner);
  try {
    const resolved = await resolveBnsName(info.fqdn, network);
    if (resolved.owner !== address) return null;
  } catch {
    return null;
  }
  return info;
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

export async function getOwnedBnsNames(address: string, network: Network): Promise<BnsNameInfo[]> {
  const tokenIds = await getNftHoldings(BNS_V2_CONTRACTS[network], BNS_V2_ASSET_NAME, address, network);
  const names = await mapLimit(tokenIds, 4, async (tokenId) => {
    try {
      const info = await getBnsNameById(tokenId, network);
      if (!info) return null;
      const resolved = await resolveBnsName(info.fqdn, network);
      return resolved.owner === address ? info : null;
    } catch {
      return null;
    }
  });
  const unique = new Map<string, BnsNameInfo>();
  for (const info of names) {
    if (info) unique.set(info.fqdn, info);
  }
  const ordered = [...unique.values()].sort(
    (left, right) => left.namespace.localeCompare(right.namespace) || left.name.localeCompare(right.name)
  );
  return ordered;
}

export async function getBnsProfile(address: string, network: Network): Promise<BnsProfile> {
  const namesPromise = getOwnedBnsNames(address, network).catch((): BnsNameInfo[] => []);
  const [primary, names] = await Promise.all([getPrimaryBnsName(address, network).catch(() => null), namesPromise]);
  if (primary && !names.some((name) => name.fqdn === primary.fqdn)) names.unshift(primary);
  return { primary, names };
}

export async function resolveRecipient(value: unknown, network: Network): Promise<ResolvedRecipient> {
  const raw = String(value ?? "").trim();
  if (isValidPrincipalOrContract(raw, network)) return { address: raw, bns: null, network };
  const subdomain = parseSubdomainParts(raw);
  if (subdomain) {
    const resolved = await resolveBnsSubdomain(subdomain.fqdn, network);
    return {
      address: resolved.owner,
      bns: {
        label: resolved.label,
        name: resolved.name,
        namespace: resolved.namespace,
        parentFqdn: resolved.parentFqdn,
        fqdn: resolved.fqdn,
      },
      network,
    };
  }
  const bns = parseNameParts(raw);
  if (!bns) throw new Error("Invalid Stacks recipient address or BNS name");
  const resolved = await resolveBnsName(bns.fqdn, network);
  return { address: resolved.owner, bns: { name: resolved.name, namespace: resolved.namespace, fqdn: resolved.fqdn }, network };
}
