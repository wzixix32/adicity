import { Cl, ClarityType, type ClarityValue, cvToValue, fetchCallReadOnlyFunction } from "@stacks/transactions";
import type { Network } from "./wallet";
import { getRpcUrl, getStacksNetwork } from "./rpc";
import { isValidPrincipal, parseContract } from "./address";
import {
  TOKEN_INFO_CACHE_PREFIX,
  TOKEN_METADATA_CACHE_PREFIX,
  readCachedValue,
  removeCachedValues,
  writeCachedValue,
} from "./metadata-cache";
import { bytesToBase64, readResponseText } from "./http";
import { fetchRemoteJson } from "./remote-client";
export { fetchRemoteImageBlob as fetchSafeImageBlob } from "./remote-client";
import { currentGateways } from "./gateways";
import { refreshGatewayCache } from "./gateways";
import { runInFlight } from "./inflight";
import { MAX_JSON_RESPONSE_BYTES, RPC_READ_TIMEOUT_MS } from "./limits";
export { clearMetadataCaches } from "./metadata-cache";
export { getMetadataCacheStats } from "./metadata-cache";
export { isValidContractId, isValidPrincipal, isValidPrincipalOrContract, parseContract } from "./address";

export interface MetadataImageFields {
  image?: string;
  image_uri?: string;
  image_canonical_uri?: string;
  image_url?: string;
  cached_image?: string;
  cached_thumbnail_image?: string;
  icon?: string;
  icon_uri?: string;
  logo?: string;
  logo_uri?: string;
  banner_image?: string;
  cover_image?: string;
  thumbnail?: string;
}

export interface AssetMetadataBase extends MetadataImageFields {
  sip?: number;
  name?: string;
  description?: string;
  external_url?: string;
  properties?: Record<string, unknown>;
}

export interface TokenMetadata extends AssetMetadataBase {
  symbol?: string;
  decimals?: number;
  properties?: {
    symbol?: string;
    decimals?: number;
    image?: unknown;
    icon?: unknown;
    logo?: unknown;
    banner_image?: unknown;
    [key: string]: unknown;
  };
}

export interface TokenMetadataInfo {
  contract: string;
  name: string;
  nameUnavailable: boolean;
  symbol: string;
  symbolUnavailable: boolean;
  decimals: number | null;
  supply: string;
  formattedSupply: string;
  tokenUri: string | null;
  tokenUriUnavailable: boolean;
  image: string | null;
  metadata: TokenMetadata | null;
  validMetadata: boolean;
  issues: string[];
}

export interface TokenBalanceInfo {
  balance: string;
  balanceUnavailable: boolean;
  balanceIssue: string | null;
}

export interface StxBalance {
  microStx: string;
  formatted: string;
}

interface CachedMetadata {
  uri: string;
  metadata: TokenMetadata | null;
  issues: string[];
  image: string | null;
  fetchedAt: number;
}

interface CachedTokenInfo {
  contract: string;
  name: string;
  nameUnavailable?: boolean;
  symbol: string;
  symbolUnavailable?: boolean;
  decimals: number | null;
  supply: string;
  formattedSupply: string;
  tokenUri: string | null;
  tokenUriUnavailable?: boolean;
  image: string | null;
  metadata: TokenMetadata | null;
  validMetadata: boolean;
  issues: string[];
  fetchedAt?: number;
}

interface HiroFtMetadataResponse {
  name?: string;
  symbol?: string;
  decimals?: number;
  description?: string;
  image_uri?: string;
  image_canonical_uri?: string;
  metadata?: TokenMetadata;
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[::1\]|.*\.local)$/i;

type LoadedTokenMetadata = { metadata: TokenMetadata | null; issues: string[]; image: string | null };

const inflightMetadata = new Map<string, Promise<LoadedTokenMetadata>>();

export function unwrapClarity(result: ClarityValue): unknown {
  if (result.type === ClarityType.ResponseErr) {
    const inner = cvToValue(result.value);
    throw new Error(`Contract returned error: ${String(inner)}`);
  }
  let value: unknown = cvToValue(result);
  while (value && typeof value === "object" && "type" in value && "value" in value) {
    value = (value as { value: unknown }).value;
  }
  return value;
}

export function resolveGatewayUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const scheme = trimmed.toLowerCase();
  const gateways = currentGateways();

  if (scheme.startsWith("ipfs://")) {
    const cidPath = trimmed.slice("ipfs://".length).replace(/^ipfs\//i, "");
    const base = gateways.ipfs.replace(/\/+$/, "");
    const ipfsBase = base.endsWith("/ipfs") ? base : `${base}/ipfs`;
    return cidPath ? `${ipfsBase}/${cidPath}` : null;
  }
  if (scheme.startsWith("ar://")) {
    const txId = trimmed.slice("ar://".length);
    return txId ? `${gateways.arweave.replace(/\/+$/, "")}/${txId}` : null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (PRIVATE_HOST_RE.test(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

interface ParsedDataUri {
  mime: string;
  base64: boolean;
  payload: string;
}

function parseDataUri(value: string): ParsedDataUri | null {
  if (!/^data:/i.test(value)) return null;
  const comma = value.indexOf(",");
  if (comma < 0) return null;
  const parts = value
    .slice(5, comma)
    .split(";")
    .map((part) => part.trim());
  const mime = (parts.shift() || "").toLowerCase();
  const base64 = parts.some((part) => part.toLowerCase() === "base64");
  return { mime, base64, payload: value.slice(comma + 1) };
}

function decodeBase64Loose(payload: string): { bytes: Uint8Array; base64: string } | null {
  let value = payload;
  if (/%[0-9a-f]{2}/i.test(value)) {
    try {
      value = decodeURIComponent(value);
    } catch {
      /* keep original */
    }
  }
  value = value.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!value || !/^[A-Za-z0-9+/]+$/.test(value) || value.length % 4 === 1) return null;
  while (value.length % 4 !== 0) value += "=";
  try {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return { bytes, base64: bytesToBase64(bytes) };
  } catch {
    return null;
  }
}

function isUnsafeSvg(text: string): boolean {
  return /<script[\s>]|\son[a-z]+\s*=|javascript:/i.test(text);
}

function decodeUriText(payload: string): string {
  try {
    return decodeURIComponent(payload);
  } catch {
    return payload;
  }
}

export function sanitizeImageUri(raw: unknown): { uri: string | null; issue?: string } {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { uri: null, issue: "image is missing" };
  }
  const value = raw.trim();

  if (/^data:/i.test(value)) {
    const parsed = parseDataUri(value);
    if (!parsed) return { uri: null, issue: "invalid image data URI" };
    if (!/^image\/[a-z0-9][a-z0-9.+-]*$/i.test(parsed.mime)) {
      return { uri: null, issue: "data URI is not an image" };
    }
    const isSvg = parsed.mime === "image/svg+xml" || parsed.mime === "image/svg";
    const mime = isSvg ? "image/svg+xml" : parsed.mime === "image/jpg" ? "image/jpeg" : parsed.mime;

    if (parsed.base64) {
      const decoded = decodeBase64Loose(parsed.payload);
      if (decoded) {
        if (isSvg) {
          const text = new TextDecoder().decode(decoded.bytes);
          if (isUnsafeSvg(text)) return { uri: null, issue: "SVG image contains unsafe script content" };
        }
        return { uri: `data:${mime};base64,${decoded.base64}` };
      }
      if (!isSvg) return { uri: null, issue: "invalid base64 image data" };
    }

    if (isSvg) {
      const inferredSvg = decodeBase64Loose(parsed.payload);
      if (inferredSvg) {
        const text = new TextDecoder().decode(inferredSvg.bytes);
        if (/^\s*(?:<\?xml|<svg[\s>])/i.test(text)) {
          if (isUnsafeSvg(text)) return { uri: null, issue: "SVG image contains unsafe script content" };
          return { uri: `data:${mime};base64,${inferredSvg.base64}` };
        }
      }
      const text = decodeUriText(parsed.payload);
      if (!text.trim()) return { uri: null, issue: "image is empty" };
      if (isUnsafeSvg(text)) return { uri: null, issue: "SVG image contains unsafe script content" };
      return { uri: `data:${mime};base64,${bytesToBase64(new TextEncoder().encode(text))}` };
    }

    const inferredBase64 = decodeBase64Loose(parsed.payload);
    if (inferredBase64) {
      return { uri: `data:${mime};base64,${inferredBase64.base64}` };
    }

    if (!parsed.payload) return { uri: null, issue: "image is empty" };
    return { uri: value };
  }

  const resolved = resolveGatewayUrl(value);
  if (resolved) return { uri: resolved };

  return { uri: null, issue: "image must be an HTTPS/IPFS/Arweave URL or a valid image data URI" };
}

export function asMetadataObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function parseMetadataText(text: string): Record<string, unknown> {
  const normalized = String(text ?? "")
    .replace(/^\uFEFF/, "")
    .trim();
  let value: unknown;
  try {
    value = JSON.parse(normalized);
  } catch {
    throw new Error("Metadata is not valid JSON");
  }
  const record = asMetadataObject(value);
  if (!record) throw new Error("Metadata must be a JSON object");
  return record;
}

function imageCandidateText(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  for (const key of ["url", "uri", "href"]) {
    const candidate = (value as Record<string, unknown>)[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return null;
}

export function resolveMetadataImage(metadata: unknown, cachedImage?: string): { image: string | null; issue: string } {
  const record = asMetadataObject(metadata);
  if (!record) return { image: null, issue: "image is missing" };
  const properties = asMetadataObject(record.properties);
  const topLevelFields = [
    "image",
    "image_uri",
    "image_canonical_uri",
    "image_url",
    "icon",
    "icon_uri",
    "logo",
    "logo_uri",
    "banner_image",
    "cover_image",
    "thumbnail",
    "cached_image",
    "cached_thumbnail_image",
  ];
  const propertyFields = [
    "image",
    "image_uri",
    "icon",
    "icon_uri",
    "logo",
    "logo_uri",
    "banner_image",
    "cover_image",
    "thumbnail",
    "cached_image",
    "cached_thumbnail_image",
  ];
  const candidates: unknown[] = [
    ...topLevelFields.map((field) => record[field]),
    ...propertyFields.map((field) => properties?.[field]),
    cachedImage,
  ];
  let issue = "image is missing";
  for (const candidate of candidates) {
    const text = imageCandidateText(candidate);
    if (!text) continue;
    const sanitized = sanitizeImageUri(text);
    if (sanitized.uri) return { image: sanitized.uri, issue };
    if (sanitized.issue) issue = sanitized.issue;
  }
  return { image: null, issue };
}

function hasMetadataValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return !(typeof value === "string" && !value.trim());
}

export function mergeMetadataObjects<T extends Record<string, unknown>>(primary: T, fallback: T | null): T {
  if (!fallback) return primary;
  const merged: Record<string, unknown> = { ...fallback, ...primary };
  for (const [key, value] of Object.entries(primary)) {
    if (!hasMetadataValue(value) && hasMetadataValue(fallback[key])) merged[key] = fallback[key];
  }
  for (const [key, value] of Object.entries(fallback)) {
    if (!hasMetadataValue(merged[key]) && hasMetadataValue(value)) merged[key] = value;
  }
  const primaryProperties = asMetadataObject(primary.properties);
  const fallbackProperties = asMetadataObject(fallback.properties);
  if (primaryProperties || fallbackProperties) {
    const properties: Record<string, unknown> = { ...(fallbackProperties || {}), ...(primaryProperties || {}) };
    for (const [key, value] of Object.entries(primaryProperties || {})) {
      if (!hasMetadataValue(value) && fallbackProperties && hasMetadataValue(fallbackProperties[key])) {
        properties[key] = fallbackProperties[key];
      }
    }
    for (const [key, value] of Object.entries(fallbackProperties || {})) {
      if (!hasMetadataValue(properties[key]) && hasMetadataValue(value)) properties[key] = value;
    }
    merged.properties = properties;
  }
  return merged as T;
}

export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = RPC_READ_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function readJsonWithLimit<T>(response: Response, maxBytes = MAX_JSON_RESPONSE_BYTES): Promise<T> {
  const text = await readResponseText(response, maxBytes);
  return JSON.parse(text) as T;
}

// Token URI data URIs use the same decoding rules as image data URIs.
export function readMetadataDataUri(uri: string): TokenMetadata {
  const parsed = parseDataUri(uri.trim());
  if (!parsed) throw new Error("Invalid metadata data URI");
  const texts: string[] = [];
  if (parsed.base64) {
    const decoded = decodeBase64Loose(parsed.payload);
    if (!decoded) throw new Error("Invalid base64 metadata payload");
    if (decoded.bytes.length > MAX_JSON_RESPONSE_BYTES) throw new Error("Metadata payload exceeds size limit");
    texts.push(new TextDecoder().decode(decoded.bytes));
    texts.push(decodeUriText(parsed.payload));
  } else {
    texts.push(decodeUriText(parsed.payload));
    const inferred = decodeBase64Loose(parsed.payload);
    if (inferred) texts.push(new TextDecoder().decode(inferred.bytes));
  }
  for (const text of texts) {
    if (text.length > MAX_JSON_RESPONSE_BYTES) throw new Error("Metadata payload exceeds size limit");
    try {
      return parseMetadataText(text);
    } catch {
      /* try the next supported decoding path */
    }
  }
  throw new Error("Metadata data URI does not contain valid JSON");
}

export async function loadMetadataFromUri(uri: string, options: { noCache?: boolean } = {}): Promise<TokenMetadata> {
  const trimmed = String(uri ?? "").trim();
  if (/^data:/i.test(trimmed)) return readMetadataDataUri(trimmed);
  const safeUrl = resolveGatewayUrl(trimmed);
  if (!safeUrl) throw new Error("Metadata URI must use HTTPS, IPFS, Arweave, or a data URI");
  const text = await fetchRemoteJson(safeUrl, { noCache: options.noCache === true });
  return parseMetadataText(text);
}

export async function readContract(
  contract: string,
  fn: string,
  args: ClarityValue[],
  sender: string,
  network: Network
): Promise<ClarityValue> {
  const { address, name } = parseContract(contract, network);
  const networkConfig = await getStacksNetwork(network);
  const request = fetchCallReadOnlyFunction({
    contractAddress: address,
    contractName: name,
    functionName: fn,
    functionArgs: args,
    senderAddress: sender,
    network: networkConfig,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Contract read timed out")), RPC_READ_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function metadataCacheKey(contract: string, network: Network) {
  return `${TOKEN_METADATA_CACHE_PREFIX}${network}.${contract.trim()}`;
}

function tokenInfoCacheKey(contract: string, network: Network) {
  return `${TOKEN_INFO_CACHE_PREFIX}${network}.${contract.trim()}`;
}

async function readMetadataCache(contract: string, uri: string, network: Network): Promise<CachedMetadata | null> {
  try {
    const cached = await readCachedValue<CachedMetadata>(metadataCacheKey(contract, network));
    if (!cached || cached.uri !== uri) return null;
    return cached;
  } catch {
    return null;
  }
}

async function writeMetadataCache(contract: string, network: Network, value: CachedMetadata): Promise<void> {
  try {
    await writeCachedValue(metadataCacheKey(contract, network), value);
  } catch {
    // Cache failures must never break token loading.
  }
}

async function readTokenInfoCache(contract: string, network: Network): Promise<CachedTokenInfo | null> {
  try {
    return (await readCachedValue<CachedTokenInfo>(tokenInfoCacheKey(contract, network))) ?? null;
  } catch {
    return null;
  }
}

export async function deleteTokenCaches(contract: string, network: Network): Promise<void> {
  const normalized = contract.trim();
  if (!normalized) return;
  await removeCachedValues([metadataCacheKey(normalized, network), tokenInfoCacheKey(normalized, network)]);
}

async function writeTokenInfoCache(info: TokenMetadataInfo, network: Network): Promise<void> {
  try {
    await writeCachedValue(tokenInfoCacheKey(info.contract, network), {
      contract: info.contract,
      name: info.name,
      nameUnavailable: info.nameUnavailable,
      symbol: info.symbol,
      symbolUnavailable: info.symbolUnavailable,
      decimals: info.decimals,
      supply: info.supply,
      formattedSupply: info.formattedSupply,
      tokenUri: info.tokenUri,
      tokenUriUnavailable: info.tokenUriUnavailable,
      image: info.image,
      metadata: info.metadata,
      validMetadata: info.validMetadata,
      issues: info.issues,
      fetchedAt: Date.now(),
    });
  } catch {
    // Cache failures must never break token loading.
  }
}

function tokenMetadataSymbol(metadata: TokenMetadata | null): string | null {
  const topLevel = typeof metadata?.symbol === "string" ? metadata.symbol.trim() : "";
  if (topLevel) return topLevel;
  const property = metadata?.properties && typeof metadata.properties.symbol === "string" ? metadata.properties.symbol.trim() : "";
  return property || null;
}

function metadataOnlyIssues(issues: string[]): string[] {
  return issues.filter((issue) => !issue.startsWith("get-balance:") && issue !== "invalid owner address");
}

function validTokenMetadata(metadata: TokenMetadata | null, tokenUri: string | null, image: string | null, issues: string[]): boolean {
  return Boolean(
    metadata &&
    metadata.sip === 16 &&
    typeof metadata.name === "string" &&
    metadata.name.trim() &&
    tokenUri &&
    image &&
    !issues.some((issue) => issue.startsWith("get-"))
  );
}

function tokenMetadataResult(value: unknown): LoadedTokenMetadata {
  const record = asMetadataObject(value);
  if (!record) return { metadata: null, issues: ["metadata is missing"], image: null };
  const metadata = record as TokenMetadata;
  const issues: string[] = [];
  if (metadata.sip !== 16) issues.push("sip is not 16");
  const name = typeof metadata.name === "string" ? metadata.name.trim() : "";
  if (!name) issues.push("name is missing");
  if (!tokenMetadataSymbol(metadata)) issues.push("properties.symbol is missing");
  const imageResult = resolveMetadataImage(metadata);
  if (!imageResult.image) issues.push(imageResult.issue);
  return { metadata, issues, image: imageResult.image };
}

async function loadHiroMetadata(
  contract: string,
  network: Network,
  cached: CachedMetadata | null,
  uri = "",
  writeResult = true,
  noCache = false
): Promise<LoadedTokenMetadata> {
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(`${base}/metadata/v1/ft/${encodeURIComponent(contract)}`, {
    cache: noCache ? "no-store" : "default",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const data = await readJsonWithLimit<HiroFtMetadataResponse>(response);
  const source = asMetadataObject(data.metadata);
  const metadata: TokenMetadata = source ? { ...source } : { sip: 16 };
  if (!metadata.name && data.name) metadata.name = data.name;
  if (!tokenMetadataSymbol(metadata) && data.symbol) metadata.symbol = data.symbol;
  if (metadata.decimals === undefined && data.decimals !== undefined) metadata.decimals = data.decimals;
  if (!metadata.description && data.description) metadata.description = data.description;
  if (!resolveMetadataImage(metadata).image) {
    const topLevelImage = data.image_uri || data.image_canonical_uri;
    if (topLevelImage) metadata.image = topLevelImage;
  }
  const properties = asMetadataObject(metadata.properties) ?? {};
  if (properties.symbol === undefined && (metadata.symbol || data.symbol)) properties.symbol = metadata.symbol || data.symbol;
  if (properties.decimals === undefined && (metadata.decimals ?? data.decimals) !== undefined)
    properties.decimals = metadata.decimals ?? data.decimals;
  if (Object.keys(properties).length) metadata.properties = properties;

  const result = tokenMetadataResult(metadata);

  if (writeResult) {
    await writeMetadataCache(contract, network, {
      uri: cached?.uri || uri,
      metadata,
      issues: result.issues,
      image: result.image,
      fetchedAt: Date.now(),
    });
  }
  return result;
}

async function finalizeTokenMetadata(
  contract: string,
  network: Network,
  uri: string,
  cached: CachedMetadata | null,
  primary: LoadedTokenMetadata,
  refresh: boolean
): Promise<LoadedTokenMetadata> {
  let result = primary;
  if (result.issues.length && result.metadata) {
    try {
      const fallback = await loadHiroMetadata(contract, network, cached, uri, false, refresh);
      const primaryRecord = asMetadataObject(result.metadata);
      const fallbackRecord = asMetadataObject(fallback.metadata);
      if (primaryRecord && fallbackRecord) {
        const mergedMetadata = mergeMetadataObjects(primaryRecord, fallbackRecord) as TokenMetadata;
        result = tokenMetadataResult(mergedMetadata);
        if (!result.image && fallback.image) {
          mergedMetadata.image = fallback.image;
          result = tokenMetadataResult(mergedMetadata);
        }
      }
    } catch {
      // Keep the primary metadata when the Hiro fallback is unavailable.
    }
  }
  await writeMetadataCache(contract, network, {
    uri,
    metadata: result.metadata,
    issues: result.issues,
    image: result.image,
    fetchedAt: Date.now(),
  });
  return result;
}

async function loadMetadata(contract: string, uri: string, network: Network, refresh = false): Promise<LoadedTokenMetadata> {
  const inflightKey = `${network}:${contract}:${uri}:${refresh ? "1" : "0"}`;
  return runInFlight(inflightMetadata, inflightKey, async () => {
    const cached = await readMetadataCache(contract, uri, network);
    if (!refresh && cached) {
      return { metadata: cached.metadata, issues: cached.issues, image: cached.image };
    }

    try {
      const metadata = await loadMetadataFromUri(uri, { noCache: refresh });
      const result = tokenMetadataResult(metadata);
      return await finalizeTokenMetadata(contract, network, uri, cached, result, refresh);
    } catch (error) {
      if (cached) {
        return { metadata: cached.metadata, issues: cached.issues, image: cached.image };
      }
      try {
        return await loadHiroMetadata(contract, network, cached, uri, true, refresh);
      } catch (fallbackError) {
        const msg = error instanceof Error ? error.message : String(error);
        const fbMsg = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        return {
          metadata: null,
          issues: [`metadata fetch failed: ${msg}; Hiro fallback failed: ${fbMsg}`],
          image: null,
        };
      }
    }
  });
}

export function formatTokenAmount(
  rawAmount: string | bigint,
  decimals: number,
  options: { maxFractionDigits?: number; groupSeparator?: boolean } = {}
): string {
  const value = typeof rawAmount === "bigint" ? rawAmount : BigInt(rawAmount || "0");
  const safeDecimals = Number.isInteger(decimals) && decimals > 0 ? decimals : 0;
  const group = options.groupSeparator ?? false;

  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(safeDecimals);
  const whole = abs / base;
  const wholeStr = group ? whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole.toString();

  if (safeDecimals === 0) return `${negative ? "-" : ""}${wholeStr}`;

  const fraction = (abs % base).toString().padStart(safeDecimals, "0");
  const requestedLimit = options.maxFractionDigits;
  const limit =
    requestedLimit === undefined || !Number.isFinite(requestedLimit)
      ? safeDecimals
      : Math.min(safeDecimals, Math.max(0, Math.trunc(requestedLimit)));
  const kept = fraction.slice(0, limit);
  const omitted = fraction.slice(limit);
  const trimmed = kept.replace(/0+$/, "");
  const approximate = omitted.replace(/0+$/, "").length > 0;
  return `${approximate ? "~" : ""}${negative ? "-" : ""}${wholeStr}${trimmed ? `.${trimmed}` : ""}`;
}

export function parseTokenAmount(humanAmount: string, decimals: number): bigint {
  const trimmed = humanAmount.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error("Invalid token amount");
  }
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > decimals) {
    throw new Error(`Amount exceeds maximum ${decimals} decimal places`);
  }
  const paddedFraction = fraction.padEnd(decimals, "0");
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(paddedFraction || "0");
}

export async function getStxBalance(address: string, network: Network): Promise<StxBalance> {
  const normalized = address.trim();
  if (!isValidPrincipal(normalized, network)) throw new Error("Invalid Stacks address");
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(`${base}/v2/accounts/${encodeURIComponent(normalized)}?proof=0`);
  if (!response.ok) throw new Error(`Account API HTTP ${response.status}`);
  const data: unknown = await readJsonWithLimit<unknown>(response);
  const record = asMetadataObject(data);
  const rawBalance = record?.balance;
  let balanceText: string;
  if (typeof rawBalance === "string") {
    balanceText = rawBalance.trim();
  } else if (typeof rawBalance === "number" && Number.isSafeInteger(rawBalance) && rawBalance >= 0) {
    balanceText = String(rawBalance);
  } else {
    throw new Error("Account API returned an invalid balance");
  }
  if (!/^(?:0x[0-9a-f]+|\d+)$/i.test(balanceText)) {
    throw new Error("Account API returned an invalid balance");
  }
  const microStx = BigInt(balanceText.toLowerCase()).toString();
  return {
    microStx,
    formatted: formatTokenAmount(microStx, 6, { groupSeparator: true }),
  };
}

export async function getTokenMetadata(
  contract: string,
  network: Network,
  options: { refresh?: boolean } = {}
): Promise<TokenMetadataInfo> {
  await refreshGatewayCache();
  const issues: string[] = [];

  const cached = options.refresh ? null : await readTokenInfoCache(contract, network);
  if (cached) {
    const cachedIssues = metadataOnlyIssues(cached.issues || []);
    const nameUnavailable =
      cached.nameUnavailable ?? (cached.name === "Unknown" && cachedIssues.some((issue) => issue.startsWith("get-name:")));
    const symbolUnavailable =
      cached.symbolUnavailable ?? (cached.symbol === "?" && cachedIssues.some((issue) => issue.startsWith("get-symbol:")));
    const tokenUriUnavailable = cached.tokenUriUnavailable ?? cachedIssues.some((issue) => issue.startsWith("get-token-uri:"));
    return {
      ...cached,
      contract: contract.trim(),
      nameUnavailable,
      symbolUnavailable,
      tokenUriUnavailable,
      validMetadata: validTokenMetadata(cached.metadata, cached.tokenUri, cached.image, cachedIssues),
      issues: cachedIssues,
    };
  }

  const sender = parseContract(contract, network).address;
  const readOr = async (fn: string, args: ClarityValue[] = []) => {
    try {
      return unwrapClarity(await readContract(contract, fn, args, sender, network));
    } catch (error) {
      issues.push(`${fn}: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };

  const [name, symbol, decimals, supply, uri] = await Promise.all([
    readOr("get-name"),
    readOr("get-symbol"),
    readOr("get-decimals"),
    readOr("get-total-supply"),
    readOr("get-token-uri"),
  ]);

  const tokenUri = typeof uri === "string" && uri.trim().length > 0 ? uri.trim() : null;
  let metadata: TokenMetadata | null = null;
  let image: string | null = null;

  if (tokenUri) {
    const loaded = await loadMetadata(contract, tokenUri, network, options.refresh);
    metadata = loaded.metadata;
    image = loaded.image;
    issues.push(...loaded.issues);
  } else {
    try {
      const loaded = await loadHiroMetadata(contract, network, null, "", true, Boolean(options.refresh));
      metadata = loaded.metadata;
      image = loaded.image;
      issues.push(...loaded.issues);
    } catch {
      issues.push("token URI is not set");
    }
  }

  let resolvedDecimals: number | null = null;
  for (const value of [decimals, metadata?.properties?.decimals, metadata?.decimals]) {
    if (value === undefined || value === null) continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) {
      resolvedDecimals = parsed;
      break;
    }
  }
  const rawSupply = String(supply ?? "0");

  const onChainName = typeof name === "string" && name.trim() ? name.trim() : null;
  const metadataName = typeof metadata?.name === "string" && metadata.name.trim() ? metadata.name.trim() : null;
  const resolvedName = onChainName ?? metadataName;
  const onChainSymbol = typeof symbol === "string" && symbol.trim() ? symbol.trim() : null;
  const resolvedSymbol = onChainSymbol ?? tokenMetadataSymbol(metadata);
  const tokenUriUnavailable = issues.some((issue) => issue.startsWith("get-token-uri:"));

  const result: TokenMetadataInfo = {
    contract: contract.trim(),
    name: resolvedName ?? "Unknown",
    nameUnavailable: !resolvedName,
    symbol: resolvedSymbol ?? "?",
    symbolUnavailable: !resolvedSymbol,
    decimals: resolvedDecimals,
    supply: rawSupply,
    formattedSupply: formatTokenAmount(rawSupply, resolvedDecimals ?? 0, { groupSeparator: true }),
    tokenUri,
    tokenUriUnavailable,
    image,
    metadata,
    validMetadata: validTokenMetadata(metadata, tokenUri, image, issues),
    issues,
  };
  const coreFailed = ["get-name", "get-symbol", "get-decimals"].some((fn) => issues.some((issue) => issue.startsWith(`${fn}:`)));
  if (!coreFailed) await writeTokenInfoCache(result, network);
  return result;
}

export async function getTokenBalance(contract: string, owner: string, network: Network): Promise<TokenBalanceInfo> {
  if (!isValidPrincipal(owner, network)) {
    return { balance: "0", balanceUnavailable: true, balanceIssue: "invalid owner address" };
  }
  try {
    const sender = owner.trim();
    const value = unwrapClarity(await readContract(contract, "get-balance", [Cl.principal(sender)], sender, network));
    return { balance: String(value ?? "0"), balanceUnavailable: value === undefined, balanceIssue: null };
  } catch (error) {
    return {
      balance: "0",
      balanceUnavailable: true,
      balanceIssue: `get-balance: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export async function getTokensMetadata(
  contracts: string[],
  network: Network,
  options: { refresh?: boolean } = {}
): Promise<TokenMetadataInfo[]> {
  return Promise.all(contracts.map((contract) => getTokenMetadata(contract, network, options)));
}

export async function getTokenBalances(contracts: string[], owner: string, network: Network): Promise<TokenBalanceInfo[]> {
  return Promise.all(contracts.map((contract) => getTokenBalance(contract, owner, network)));
}
