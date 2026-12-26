import { getRpcUrl } from "./rpc";
import { Cl, type ClarityValue } from "@stacks/transactions";
import { sha256 } from "@noble/hashes/sha256";
import type { Network } from "./wallet";
import {
  asMetadataObject,
  fetchWithTimeout,
  isValidPrincipal,
  loadMetadataFromUri,
  mergeMetadataObjects,
  parseContract,
  readContract,
  readJsonWithLimit,
  resolveMetadataImage,
  resolveGatewayUrl,
  unwrapClarity,
  type AssetMetadataBase,
} from "./metadata";
import {
  NFT_METADATA_CACHE_PREFIX,
  readCachedValue,
  removeCachedValues,
  removeCachedValuesByPrefix,
  writeCachedValue,
} from "./metadata-cache";
import { refreshGatewayCache } from "./gateways";
import { getBnsNameById, isBnsCollection } from "./bns";
import { runInFlight } from "./inflight";
export { getNftHoldings } from "./nft-holdings";

export interface NftAttribute {
  trait_type?: string;
  value?: unknown;
  display_type?: string;
}

export interface NftMetadata extends AssetMetadataBase {
  attributes?: NftAttribute[];
  animation_url?: string;
}

export interface NftInfo {
  contract: string;
  assetName: string;
  tokenId: string;
  owner: string | null;
  ownerUnavailable: boolean;
  ownerMissing: boolean;
  tokenUri: string | null;
  tokenUriUnavailable: boolean;
  metadata: NftMetadata | null;
  name: string;
  description: string;
  image: string | null;
  attributes: NftAttribute[];
  externalUrl: string | null;
  animationUrl: string | null;
  validMetadata: boolean;
  issues: string[];
}

export interface NftCollectionInfo {
  contract: string;
  uri: string | null;
  metadata: NftMetadata | null;
  name: string | null;
  description: string | null;
  image: string | null;
  issues: string[];
}

interface HiroNftMetadataResponse {
  token_uri?: string;
  metadata?: NftMetadata;
}

interface CachedNftMetadata {
  uri: string;
  metadata: NftMetadata | null;
  image: string | null;
  issues: string[];
  fetchedAt: number;
}

interface CachedNftCollectionMetadata {
  uri: string;
  metadata: NftMetadata | null;
  name: string | null;
  description: string | null;
  image: string | null;
  issues: string[];
  fetchedAt: number;
}

interface NftMetadataResult {
  uri: string;
  metadata: NftMetadata | null;
  image: string | null;
  issues: string[];
}

const inflightNftMetadata = new Map<string, Promise<NftMetadataResult>>();
const inflightNftPrimary = new Map<string, Promise<NftMetadataResult>>();
const inflightCollectionInfo = new Map<string, Promise<NftCollectionInfo>>();

function nftCacheKey(contract: string, assetName: string, tokenId: string, network: Network) {
  return NFT_METADATA_CACHE_PREFIX + network + "." + contract + "::" + assetName + "::" + tokenId;
}

function hashCachePart(value: string): string {
  return Array.from(sha256(new TextEncoder().encode(value)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function nftMetadataUriCacheKey(contract: string, assetName: string, network: Network, uri: string) {
  return NFT_METADATA_CACHE_PREFIX + network + "." + contract + "::" + assetName + "::uri::" + hashCachePart(uri);
}

function nftCollectionCacheKey(contract: string, network: Network) {
  return NFT_METADATA_CACHE_PREFIX + network + "." + contract + "::__contract_metadata__";
}

export async function deleteNftCollectionCache(contract: string, assetName: string, network: Network): Promise<void> {
  const normalized = contract.trim();
  const asset = String(assetName || "").trim();
  if (!normalized || !asset) return;
  await Promise.all([
    removeCachedValuesByPrefix(`${NFT_METADATA_CACHE_PREFIX}${network}.${normalized}::${asset}::`),
    removeCachedValues([nftCollectionCacheKey(normalized, network)]),
  ]);
}

function resolveTokenUri(value: string, tokenId: string): string {
  return value
    .replace(/\{id\}/gi, tokenId)
    .replace(/\{tokenId\}/gi, tokenId)
    .replace(/\{token_id\}/gi, tokenId)
    .replace(/%7Bid%7D/gi, tokenId)
    .replace(/%7BtokenId%7D/gi, tokenId)
    .replace(/%7Btoken_id%7D/gi, tokenId);
}

function normalizeNftAttributes(metadata: NftMetadata | null): NftAttribute[] {
  if (!metadata) return [];
  const properties = metadata.properties;
  const candidate = Array.isArray(metadata.attributes)
    ? metadata.attributes
    : properties && Array.isArray(properties.attributes)
      ? (properties.attributes as NftAttribute[])
      : [];
  return candidate
    .filter((item): item is NftAttribute => Boolean(item && typeof item === "object"))
    .map((item) => ({
      trait_type: typeof item.trait_type === "string" ? item.trait_type : undefined,
      value: item.value,
      display_type: typeof item.display_type === "string" ? item.display_type : undefined,
    }));
}

function nftMetadataResult(metadata: NftMetadata | null, cachedImage?: string): NftMetadataResult {
  const record = asMetadataObject(metadata);
  if (!record) {
    return { uri: "", metadata: null, image: null, issues: ["metadata is missing"] };
  }
  const normalized = record as NftMetadata;
  const issues: string[] = [];
  const { image, issue: imageIssue } = resolveMetadataImage(normalized, cachedImage);
  const name = typeof normalized.name === "string" ? normalized.name.trim() : "";
  if (!name) issues.push("name is missing");
  if (!image) issues.push(imageIssue);
  return { uri: "", metadata: normalized, image, issues };
}

async function loadNftMetadataFromUri(uri: string, noCache: boolean): Promise<NftMetadataResult> {
  const metadata = (await loadMetadataFromUri(uri, { noCache })) as unknown as NftMetadata;
  const result = nftMetadataResult(metadata);
  result.uri = uri;
  return result;
}

async function loadHiroNftMetadata(
  contract: string,
  tokenId: string,
  network: Network,
  noCache = false
): Promise<NftMetadataResult> {
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(
    base + "/metadata/v1/nft/" + encodeURIComponent(contract) + "/" + encodeURIComponent(tokenId),
    { cache: noCache ? "no-store" : "default" }
  );
  if (!response.ok) throw new Error("Collectible metadata API HTTP " + response.status);
  const data = await readJsonWithLimit<HiroNftMetadataResponse>(response);
  const metadata = asMetadataObject(data.metadata) as NftMetadata | null;
  if (!metadata) throw new Error("Collectible metadata API returned no metadata");
  const result = nftMetadataResult(metadata);
  return {
    ...result,
    uri: typeof data.token_uri === "string" ? resolveTokenUri(data.token_uri.trim(), tokenId) : "",
  };
}

function resultFromCachedMetadata(cached: CachedNftMetadata): NftMetadataResult {
  return { uri: cached.uri, metadata: cached.metadata, image: cached.image, issues: cached.issues };
}

function nftMetadataNeedsFallback(result: NftMetadataResult): boolean {
  return !result.metadata || !result.image;
}

async function readNftMetadataCache(key: string): Promise<CachedNftMetadata | undefined> {
  try {
    return await readCachedValue<CachedNftMetadata>(key);
  } catch {
    return undefined;
  }
}

async function loadPrimaryNftMetadata(
  contract: string,
  assetName: string,
  network: Network,
  uri: string,
  refresh: boolean,
  uriKey: string
): Promise<NftMetadataResult> {
  const inflightKey = `${network}:${contract}:${assetName}:uri:${hashCachePart(uri)}:${refresh ? "1" : "0"}`;
  return runInFlight(inflightNftPrimary, inflightKey, async () => {
    const result = await loadNftMetadataFromUri(uri, refresh);
    try {
      await writeCachedValue(uriKey, {
        uri,
        metadata: result.metadata,
        image: result.image,
        issues: result.issues,
        fetchedAt: Date.now(),
      });
    } catch {
      // Cache failure must not break collectible loading.
    }
    return result;
  });
}

async function loadNftMetadataUncached(
  contract: string,
  assetName: string,
  tokenId: string,
  uri: string,
  network: Network,
  refresh: boolean
): Promise<NftMetadataResult> {
  const tokenKey = nftCacheKey(contract, assetName, tokenId, network);
  const uriKey = uri ? nftMetadataUriCacheKey(contract, assetName, network, uri) : null;
  const [tokenCached, uriCached] = await Promise.all([
    readNftMetadataCache(tokenKey),
    uriKey ? readNftMetadataCache(uriKey) : Promise.resolve(undefined),
  ]);
  const tokenUsable = Boolean(tokenCached && (uri ? tokenCached.uri === uri : Boolean(tokenCached.metadata)));
  if (!refresh && tokenUsable && tokenCached) return resultFromCachedMetadata(tokenCached);

  if (!uri) {
    let result: NftMetadataResult;
    try {
      result = await loadHiroNftMetadata(contract, tokenId, network, refresh);
    } catch (error) {
      if (tokenUsable && tokenCached) return resultFromCachedMetadata(tokenCached);
      const message = error instanceof Error ? error.message : String(error);
      result = { uri: "", metadata: null, image: null, issues: ["collectible metadata unavailable: " + message] };
    }
    if (result.metadata) {
      try {
        await writeCachedValue(tokenKey, {
          uri: result.uri,
          metadata: result.metadata,
          image: result.image,
          issues: result.issues,
          fetchedAt: Date.now(),
        });
      } catch {
        // Cache failure must not break collectible loading.
      }
    }
    return result;
  }

  const uriUsable = Boolean(uriKey && uriCached && uriCached.uri === uri);
  let result: NftMetadataResult;
  try {
    if (!refresh && uriUsable && uriCached) {
      result = resultFromCachedMetadata(uriCached);
    } else {
      result = await loadPrimaryNftMetadata(contract, assetName, network, uri, refresh, uriKey as string);
    }
  } catch (primaryError) {
    if (tokenUsable && tokenCached) return resultFromCachedMetadata(tokenCached);
    if (uriUsable && uriCached) return resultFromCachedMetadata(uriCached);
    try {
      const fallback = await loadHiroNftMetadata(contract, tokenId, network, refresh);
      result = { ...fallback, uri: fallback.uri || uri };
    } catch (fallbackError) {
      const primaryMessage = primaryError instanceof Error ? primaryError.message : String(primaryError);
      const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      return {
        uri,
        metadata: null,
        image: null,
        issues: [`metadata fetch failed: ${primaryMessage}; Hiro fallback failed: ${fallbackMessage}`],
      };
    }
    if (result.metadata) {
      try {
        await writeCachedValue(tokenKey, {
          uri: uri || result.uri,
          metadata: result.metadata,
          image: result.image,
          issues: result.issues,
          fetchedAt: Date.now(),
        });
      } catch {
        // Cache failure must not break collectible loading.
      }
    }
    return result;
  }

  if (!nftMetadataNeedsFallback(result)) {
    if (tokenCached) await removeCachedValues([tokenKey]);
    return result;
  }

  try {
    const fallback = await loadHiroNftMetadata(contract, tokenId, network, refresh);
    const primaryRecord = asMetadataObject(result.metadata);
    const fallbackRecord = asMetadataObject(fallback.metadata);
    if (primaryRecord && fallbackRecord) {
      const mergedMetadata = mergeMetadataObjects(primaryRecord, fallbackRecord) as NftMetadata;
      let merged = nftMetadataResult(mergedMetadata);
      if (!merged.image && fallback.image) {
        mergedMetadata.image = fallback.image;
        merged = nftMetadataResult(mergedMetadata);
      }
      merged.uri = result.uri;
      result = merged;
    } else if (!result.image && fallback.image) {
      result = { ...result, image: fallback.image };
    }
  } catch {
    // Keep the primary metadata when the Hiro fallback is unavailable.
  }

  if (result.metadata) {
    try {
      await writeCachedValue(tokenKey, {
        uri: uri || result.uri,
        metadata: result.metadata,
        image: result.image,
        issues: result.issues,
        fetchedAt: Date.now(),
      });
    } catch {
      // Cache failure must not break collectible loading.
    }
  }
  return result;
}

async function loadNftMetadata(
  contract: string,
  assetName: string,
  tokenId: string,
  uri: string,
  network: Network,
  refresh: boolean
): Promise<NftMetadataResult> {
  const inflightKey = `${network}:${contract}:${assetName}:${tokenId}:${uri}:${refresh ? "1" : "0"}`;
  return runInFlight(inflightNftMetadata, inflightKey, () =>
    loadNftMetadataUncached(contract, assetName, tokenId, uri, network, refresh)
  );
}

export async function resolveNftAssetNames(contract: string, network: Network): Promise<string[]> {
  const parsed = parseContract(contract, network);
  const label = network === "mainnet" ? "Mainnet" : "Testnet";
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(
    base +
      "/v2/contracts/interface/" +
      encodeURIComponent(parsed.address) +
      "/" +
      encodeURIComponent(parsed.name)
  );
  if (response.status === 404) throw new Error("Contract not found on " + label + ": " + contract);
  if (!response.ok) throw new Error("Unable to read contract on " + label + " (HTTP " + response.status + ")");
  const data = await readJsonWithLimit<{
    functions?: Array<{ name?: string }>;
    non_fungible_tokens?: Array<{ name?: string }>;
  }>(response);
  const functions = new Set(
    (data.functions || []).map((item) => item.name).filter((value): value is string => Boolean(value))
  );
  const required = ["get-last-token-id", "get-token-uri", "get-owner", "transfer"];
  const missing = required.filter((fn) => !functions.has(fn));
  if (missing.length) {
    throw new Error(contract + " does not expose the SIP-009 interface (" + missing.join(", ") + " missing)");
  }
  const names = [
    ...new Set(
      (data.non_fungible_tokens || [])
        .map((item) => item.name)
        .filter((value): value is string => Boolean(value))
    ),
  ];
  if (!names.length) throw new Error("No non-fungible token found in " + contract + " on " + label);
  return names;
}

export async function getNftInfo(
  contract: string,
  assetName: string,
  tokenId: string,
  owner: string,
  network: Network,
  options: { refresh?: boolean } = {}
): Promise<NftInfo> {
  await refreshGatewayCache();
  const parsed = parseContract(contract, network);
  const normalizedContract = parsed.address + "." + parsed.name;
  const cleanedAsset = String(assetName || "").trim();
  if (!cleanedAsset) throw new Error("Collectible asset name is missing");
  if (!/^\d+$/.test(String(tokenId))) throw new Error("Invalid collectible token id");
  const numericTokenId = BigInt(tokenId);
  const issues: string[] = [];
  const validOwner = isValidPrincipal(owner, network);
  if (!validOwner) issues.push("invalid owner address");
  const sender = validOwner ? owner.trim() : parsed.address;
  const readOr = async (fn: string, args: ClarityValue[] = []) => {
    try {
      return unwrapClarity(await readContract(normalizedContract, fn, args, sender, network));
    } catch (error) {
      issues.push(fn + ": " + (error instanceof Error ? error.message : String(error)));
      return undefined;
    }
  };

  const [ownerRaw, tokenUriRaw] = await Promise.all([
    readOr("get-owner", [Cl.uint(numericTokenId)]),
    readOr("get-token-uri", [Cl.uint(numericTokenId)]),
  ]);
  const onChainOwner = typeof ownerRaw === "string" && ownerRaw.trim() ? ownerRaw.trim() : null;
  const rawTokenUri = typeof tokenUriRaw === "string" && tokenUriRaw.trim() ? tokenUriRaw.trim() : null;
  const tokenUri = rawTokenUri ? resolveTokenUri(rawTokenUri, numericTokenId.toString()) : null;

  let loaded: NftMetadataResult | null = null;
  try {
    loaded = await loadNftMetadata(
      normalizedContract,
      cleanedAsset,
      numericTokenId.toString(),
      tokenUri || "",
      network,
      Boolean(options.refresh)
    );
  } catch (error) {
    issues.push("metadata: " + (error instanceof Error ? error.message : String(error)));
  }

  const metadata = loaded?.metadata ?? null;
  let bnsName: string | null = null;
  if (isBnsCollection(normalizedContract, cleanedAsset)) {
    try {
      bnsName = (await getBnsNameById(numericTokenId.toString(), network))?.fqdn ?? null;
    } catch (error) {
      issues.push("bns: " + (error instanceof Error ? error.message : String(error)));
    }
  }
  const name =
    bnsName ||
    (typeof metadata?.name === "string" && metadata.name.trim()) ||
    cleanedAsset + " #" + numericTokenId.toString();
  const description = typeof metadata?.description === "string" ? metadata.description : "";
  const attributes = normalizeNftAttributes(metadata);
  const externalUrl =
    typeof metadata?.external_url === "string" ? resolveGatewayUrl(metadata.external_url) : null;
  const animationUrl =
    typeof metadata?.animation_url === "string" ? resolveGatewayUrl(metadata.animation_url) : null;
  const finalTokenUri = tokenUri || loaded?.uri || null;
  const ownerUnavailable = issues.some((issue) => issue.startsWith("get-owner:"));
  const ownerMissing = !ownerUnavailable && !onChainOwner;
  const tokenUriUnavailable = !finalTokenUri && issues.some((issue) => issue.startsWith("get-token-uri:"));

  return {
    contract: normalizedContract,
    assetName: cleanedAsset,
    tokenId: numericTokenId.toString(),
    owner: onChainOwner ?? (validOwner ? owner.trim() : null),
    ownerUnavailable,
    ownerMissing,
    tokenUri: finalTokenUri,
    tokenUriUnavailable,
    metadata,
    name,
    description,
    image: loaded?.image ?? null,
    attributes,
    externalUrl,
    animationUrl,
    validMetadata: Boolean(metadata && metadata.name && loaded?.image),
    issues: [...issues, ...(loaded?.issues || [])],
  };
}

function cachedCollectionInfo(contract: string, cached: CachedNftCollectionMetadata): NftCollectionInfo {
  return {
    contract,
    uri: cached.uri,
    metadata: cached.metadata,
    name: cached.name,
    description: cached.description,
    image: cached.image,
    issues: cached.issues,
  };
}

export async function getNftCollectionInfo(
  contract: string,
  network: Network,
  options: { refresh?: boolean } = {}
): Promise<NftCollectionInfo> {
  await refreshGatewayCache();
  const parsed = parseContract(contract, network);
  const normalizedContract = parsed.address + "." + parsed.name;
  const inflightKey = `${network}:${normalizedContract}:${options.refresh ? "1" : "0"}`;
  return runInFlight(inflightCollectionInfo, inflightKey, () =>
    loadNftCollectionInfo(normalizedContract, parsed.address, network, options)
  );
}

async function loadNftCollectionInfo(
  normalizedContract: string,
  senderAddress: string,
  network: Network,
  options: { refresh?: boolean }
): Promise<NftCollectionInfo> {
  const empty: NftCollectionInfo = {
    contract: normalizedContract,
    uri: null,
    metadata: null,
    name: null,
    description: null,
    image: null,
    issues: [],
  };

  const key = nftCollectionCacheKey(normalizedContract, network);
  let cached: CachedNftCollectionMetadata | undefined;
  try {
    cached = await readCachedValue<CachedNftCollectionMetadata>(key);
  } catch {
    cached = undefined;
  }
  if (!options.refresh && cached) {
    return cachedCollectionInfo(normalizedContract, cached);
  }

  let uri: string | null = null;
  try {
    const value = unwrapClarity(await readContract(normalizedContract, "get-contract-uri", [], senderAddress, network));
    if (typeof value === "string" && value.trim()) uri = value.trim();
  } catch {
    return cached ? cachedCollectionInfo(normalizedContract, cached) : empty;
  }
  if (!uri) {
    return cached ? cachedCollectionInfo(normalizedContract, cached) : empty;
  }

  try {
    const loaded = await loadNftMetadataFromUri(uri, options.refresh === true);
    const metadata = loaded.metadata;
    const name = metadata && typeof metadata.name === "string" ? metadata.name.trim() || null : null;
    const description = metadata && typeof metadata.description === "string" ? metadata.description : null;
    const issues = loaded.issues;
    const image = loaded.image;
    try {
      await writeCachedValue(key, {
        uri,
        metadata,
        name,
        description,
        image,
        issues,
        fetchedAt: Date.now(),
      });
    } catch {
      // Cache failure must not prevent showing the collection icon.
    }
    return { contract: normalizedContract, uri, metadata, name, description, image, issues };
  } catch (error) {
    if (cached) {
      return {
        ...cachedCollectionInfo(normalizedContract, cached),
        issues: [...cached.issues, "contract metadata: " + (error instanceof Error ? error.message : String(error))],
      };
    }
    return {
      ...empty,
      uri,
      issues: ["contract metadata: " + (error instanceof Error ? error.message : String(error))],
    };
  }
}
