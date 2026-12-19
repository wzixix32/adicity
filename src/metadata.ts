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
export { clearMetadataCaches } from "./metadata-cache";
export { getMetadataCacheStats } from "./metadata-cache";
export { isValidContractId, isValidPrincipal, isValidPrincipalOrContract, parseContract } from "./address";

export interface TokenMetadata {
  sip?: number;
  name?: string;
  symbol?: string;
  decimals?: number;
  description?: string;
  image?: string;
  external_url?: string;
  properties?: { symbol?: string; decimals?: number };
}

export interface TokenInfo {
  contract: string;
  name: string;
  symbol: string;
  decimals: number;
  supply: string;
  formattedSupply: string;
  balance: string;
  formattedBalance: string;
  balanceUnavailable: boolean;
  tokenUri: string | null;
  image: string | null;
  metadata: TokenMetadata | null;
  validMetadata: boolean;
  issues: string[];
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
  etag?: string;
  source: "uri" | "hiro";
}

interface CachedTokenInfo {
  contract: string;
  name: string;
  symbol: string;
  decimals: number;
  supply: string;
  formattedSupply: string;
  tokenUri: string | null;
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

const FETCH_TIMEOUT_MS = 8_000;
const MAX_METADATA_BYTES = 512 * 1024;

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[::1\]|.*\.local)$/i;

const inflightMetadata = new Map<string, Promise<{ metadata: TokenMetadata | null; issues: string[]; image: string | null }>>();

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
  const gateways = currentGateways();

  if (trimmed.startsWith("ipfs://")) {
    const cidPath = trimmed.slice("ipfs://".length).replace(/^ipfs\//i, "");
    const base = gateways.ipfs.replace(/\/+$/, "");
    const ipfsBase = base.endsWith("/ipfs") ? base : `${base}/ipfs`;
    return cidPath ? `${ipfsBase}/${cidPath}` : null;
  }
  if (trimmed.startsWith("ar://")) {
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
  const parts = value.slice(5, comma).split(";").map((part) => part.trim());
  const mime = (parts.shift() || "").toLowerCase();
  const base64 = parts.some((part) => part.toLowerCase() === "base64");
  return { mime, base64, payload: value.slice(comma + 1) };
}

function decodeBase64Loose(payload: string): { bytes: Uint8Array; base64: string } | null {
  let value = payload;
  if (/%[0-9a-f]{2}/i.test(value)) {
    try { value = decodeURIComponent(value); } catch { /* keep original */ }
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
  try { return decodeURIComponent(payload); } catch { return payload; }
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

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function readJsonWithLimit<T>(response: Response, maxBytes = MAX_METADATA_BYTES): Promise<T> {
  const text = await readResponseText(response, maxBytes);
  return JSON.parse(text) as T;
}

// Token URI data URIs are accepted with the same tolerant rules as image data URIs.
export function readMetadataDataUri(uri: string): TokenMetadata {
  const parsed = parseDataUri(uri.trim());
  if (!parsed) throw new Error("Invalid metadata data URI");
  const texts: string[] = [];
  if (parsed.base64) {
    const decoded = decodeBase64Loose(parsed.payload);
    if (!decoded) throw new Error("Invalid base64 metadata payload");
    if (decoded.bytes.length > MAX_METADATA_BYTES) throw new Error("Metadata payload exceeds size limit");
    texts.push(new TextDecoder().decode(decoded.bytes));
    texts.push(decodeUriText(parsed.payload));
  } else {
    texts.push(decodeUriText(parsed.payload));
    const inferred = decodeBase64Loose(parsed.payload);
    if (inferred) texts.push(new TextDecoder().decode(inferred.bytes));
  }
  for (const text of texts) {
    if (text.length > MAX_METADATA_BYTES) throw new Error("Metadata payload exceeds size limit");
    try {
      const metadata = JSON.parse(text) as TokenMetadata;
      if (metadata && typeof metadata === "object") return metadata;
    } catch { /* try the next tolerated interpretation */ }
  }
  throw new Error("Metadata data URI does not contain valid JSON");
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
        timer = setTimeout(() => reject(new Error("Contract read timed out")), FETCH_TIMEOUT_MS);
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

async function readMetadataCache(
  contract: string,
  uri: string,
  network: Network
): Promise<CachedMetadata | null> {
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

async function writeTokenInfoCache(info: TokenInfo, network: Network): Promise<void> {
  try {
    await writeCachedValue(tokenInfoCacheKey(info.contract, network), {
      contract: info.contract,
      name: info.name,
      symbol: info.symbol,
      decimals: info.decimals,
      supply: info.supply,
      formattedSupply: info.formattedSupply,
      tokenUri: info.tokenUri,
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

async function loadHiroMetadata(
  contract: string,
  network: Network,
  cached: CachedMetadata | null,
  uri = ""
): Promise<{ metadata: TokenMetadata | null; issues: string[]; image: string | null }> {
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(`${base}/metadata/v1/ft/${encodeURIComponent(contract)}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const data = await readJsonWithLimit<HiroFtMetadataResponse>(response);
  const metadata: TokenMetadata = data.metadata ?? {
    sip: 16,
    name: data.name,
    symbol: data.symbol,
    decimals: data.decimals,
    description: data.description,
    image: data.image_canonical_uri || data.image_uri,
    properties: { symbol: data.symbol, decimals: data.decimals },
  };

  const issues: string[] = [];
  if (!metadata.name) issues.push("name is missing");
  if (!metadata.properties?.symbol && !metadata.symbol) issues.push("properties.symbol is missing");

  const imgResult = sanitizeImageUri(data.image_uri || data.image_canonical_uri || metadata.image);
  if (imgResult.issue) issues.push(imgResult.issue);

  await writeMetadataCache(contract, network, {
    uri: cached?.uri || uri,
    metadata,
    issues,
    image: imgResult.uri,
    fetchedAt: Date.now(),
    source: "hiro",
  });
  return { metadata, issues, image: imgResult.uri };
}

async function loadMetadata(
  contract: string,
  uri: string,
  network: Network,
  refresh = false
): Promise<{ metadata: TokenMetadata | null; issues: string[]; image: string | null }> {
  const inflightKey = `${network}:${contract}:${uri}:${refresh ? "1" : "0"}`;
  const existing = inflightMetadata.get(inflightKey);
  if (existing) return existing;

  const task = (async () => {
    const cached = await readMetadataCache(contract, uri, network);
    if (!refresh && cached) {
      return { metadata: cached.metadata, issues: cached.issues, image: cached.image };
    }

    if (/^data:/i.test(uri.trim())) {
      try {
        const metadata = readMetadataDataUri(uri.trim());
        const issues: string[] = [];
        if (metadata.sip !== 16) issues.push("sip is not 16");
        if (!metadata.name || typeof metadata.name !== "string") issues.push("name is missing");
        if (!metadata.properties?.symbol) issues.push("properties.symbol is missing");
        const imgResult = sanitizeImageUri(metadata.image);
        if (imgResult.issue) issues.push(imgResult.issue);
        await writeMetadataCache(contract, network, {
          uri,
          metadata,
          issues,
          image: imgResult.uri,
          fetchedAt: Date.now(),
          source: "uri",
        });
        return { metadata, issues, image: imgResult.uri };
      } catch (error) {
        if (cached) {
          return { metadata: cached.metadata, issues: cached.issues, image: cached.image };
        }
        try {
          return await loadHiroMetadata(contract, network, cached, uri);
        } catch {
          return {
            metadata: null,
            issues: ["metadata data URI is invalid or too large"],
            image: null,
          };
        }
      }
    }

    const safeUrl = resolveGatewayUrl(uri);
    if (!safeUrl) {
      try {
        return await loadHiroMetadata(contract, network, cached, uri);
      } catch {
        return { metadata: null, issues: ["token URI must use HTTPS, IPFS, or Arweave"], image: null };
      }
    }

    try {
      const metadata = JSON.parse(await fetchRemoteJson(safeUrl)) as TokenMetadata;
      const issues: string[] = [];
      if (metadata.sip !== 16) issues.push("sip is not 16");
      if (!metadata.name || typeof metadata.name !== "string") issues.push("name is missing");
      if (!metadata.properties?.symbol) issues.push("properties.symbol is missing");

      const imgResult = sanitizeImageUri(metadata.image);
      if (imgResult.issue) issues.push(imgResult.issue);

      await writeMetadataCache(contract, network, {
        uri,
        metadata,
        issues,
        image: imgResult.uri,
        fetchedAt: Date.now(),
        source: "uri",
      });
      return { metadata, issues, image: imgResult.uri };
    } catch (error) {
      if (cached) {
        return { metadata: cached.metadata, issues: cached.issues, image: cached.image };
      }
      try {
        return await loadHiroMetadata(contract, network, cached, uri);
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
  })();

  inflightMetadata.set(inflightKey, task);
  try {
    return await task;
  } finally {
    inflightMetadata.delete(inflightKey);
  }
}

export function formatTokenAmount(
  rawAmount: string | bigint,
  decimals: number,
  options: { maxFractionDigits?: number; groupSeparator?: boolean } = {}
): string {
  const value = typeof rawAmount === "bigint" ? rawAmount : BigInt(rawAmount || "0");
  const safeDecimals = Number.isInteger(decimals) && decimals > 0 ? decimals : 0;
  const maxFractionDigits = options.maxFractionDigits ?? 6;
  const group = options.groupSeparator ?? false;

  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(safeDecimals);
  const whole = abs / base;
  const wholeStr = group ? whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole.toString();

  if (safeDecimals === 0) return `${negative ? "-" : ""}${wholeStr}`;

  const fraction = (abs % base).toString().padStart(safeDecimals, "0");
  const trimmed = fraction.slice(0, Math.max(0, maxFractionDigits)).replace(/0+$/, "");
  return `${negative ? "-" : ""}${wholeStr}${trimmed ? `.${trimmed}` : ""}`;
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
  const response = await fetchWithTimeout(
    `${base}/v2/accounts/${encodeURIComponent(normalized)}?proof=0`
  );
  if (!response.ok) throw new Error(`Account API HTTP ${response.status}`);
  const data = await readJsonWithLimit<{ balance: string }>(response);
  const microStx = BigInt(data.balance).toString();
  return {
    microStx,
    formatted: formatTokenAmount(microStx, 6, { groupSeparator: true }),
  };
}

export async function getTokenInfo(
  contract: string,
  owner: string,
  network: Network,
  options: { refresh?: boolean; requireBalance?: boolean } = {}
): Promise<TokenInfo> {
  await refreshGatewayCache();
  const issues: string[] = [];
  const validOwner = isValidPrincipal(owner, network);
  if (!validOwner) issues.push("invalid owner address");

  const cached = options.refresh ? null : await readTokenInfoCache(contract, network);
  if (cached) {
    let balance: unknown;
    let balanceIssue: string | null = null;
    if (validOwner) {
      try {
        const sender = owner.trim();
        balance = unwrapClarity(
          await readContract(contract, "get-balance", [Cl.principal(sender)], sender, network)
        );
      } catch (error) {
        balanceIssue = `get-balance: ${error instanceof Error ? error.message : String(error)}`;
      }
    } else {
      balance = "0";
    }
    const balanceUnavailable = validOwner && balance === undefined;
    if (options.requireBalance && balanceUnavailable) {
      throw new Error(balanceIssue || "Unable to read token balance");
    }
    const rawBalance = String(balance ?? "0");
    const cachedIssues = [...cached.issues];
    if (!validOwner && !cachedIssues.includes("invalid owner address")) cachedIssues.push("invalid owner address");
    if (balanceIssue) cachedIssues.push(balanceIssue);
    return {
      ...cached,
      contract: contract.trim(),
      balance: rawBalance,
      formattedBalance: formatTokenAmount(rawBalance, cached.decimals, { groupSeparator: true }),
      balanceUnavailable,
      issues: cachedIssues,
    };
  }

  const readOr = async (fn: string, args: ClarityValue[] = []) => {
    try {
      const sender = validOwner ? owner.trim() : parseContract(contract, network).address;
      return unwrapClarity(await readContract(contract, fn, args, sender, network));
    } catch (error) {
      issues.push(`${fn}: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };

  const [name, symbol, decimals, supply, uri, balance] = await Promise.all([
    readOr("get-name"),
    readOr("get-symbol"),
    readOr("get-decimals"),
    readOr("get-total-supply"),
    readOr("get-token-uri"),
    validOwner ? readOr("get-balance", [Cl.principal(owner.trim())]) : Promise.resolve("0"),
  ]);

  if (options.requireBalance && validOwner && balance === undefined) {
    throw new Error(issues.find((issue) => issue.startsWith("get-balance:")) || "Unable to read token balance");
  }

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
      const loaded = await loadHiroMetadata(contract, network, null);
      metadata = loaded.metadata;
      image = loaded.image;
      issues.push(...loaded.issues);
    } catch {
      issues.push("token URI is not set");
    }
  }

  const parsedDecimals = Number(decimals ?? metadata?.properties?.decimals ?? 0);
  const safeDecimals = Number.isFinite(parsedDecimals) && parsedDecimals >= 0 ? parsedDecimals : 0;
  const rawSupply = String(supply ?? "0");
  const rawBalance = String(balance ?? "0");

  const result: TokenInfo = {
    contract: contract.trim(),
    name: String(name ?? metadata?.name ?? "Unknown"),
    symbol: String(symbol ?? metadata?.properties?.symbol ?? "?"),
    decimals: safeDecimals,
    supply: rawSupply,
    formattedSupply: formatTokenAmount(rawSupply, safeDecimals, { groupSeparator: true }),
    balance: rawBalance,
    formattedBalance: formatTokenAmount(rawBalance, safeDecimals, { groupSeparator: true }),
    balanceUnavailable: validOwner && balance === undefined,
    tokenUri,
    image,
    metadata,
    validMetadata: Boolean(
      metadata &&
        metadata.sip === 16 &&
        metadata.name &&
        tokenUri &&
        image &&
        !issues.some((issue) => issue.startsWith("get-"))
    ),
    issues,
  };
  const coreFailed = ["get-name", "get-symbol", "get-decimals"].some((fn) =>
    issues.some((issue) => issue.startsWith(`${fn}:`))
  );
  if (!coreFailed) await writeTokenInfoCache(result, network);
  return result;
}

export async function getTokensInfo(
  contracts: string[],
  owner: string,
  network: Network,
  options: { refresh?: boolean; requireBalance?: boolean } = {}
): Promise<TokenInfo[]> {
  return Promise.all(contracts.map((contract) => getTokenInfo(contract, owner, network, options)));
}
