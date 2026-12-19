import { getRpcUrl } from "./rpc";
import { Cl, type ClarityValue } from "@stacks/transactions";
import type { Network } from "./wallet";
import {
  fetchWithTimeout,
  isValidPrincipal,
  parseContract,
  readContract,
  readJsonWithLimit,
  readMetadataDataUri,
  resolveGatewayUrl,
  sanitizeImageUri,
  unwrapClarity,
} from "./metadata";
import {
  NFT_METADATA_CACHE_PREFIX,
  readCachedValue,
  removeCachedValuesByPrefix,
  writeCachedValue,
} from "./metadata-cache";
import { fetchRemoteJson } from "./remote-client";
import { refreshGatewayCache } from "./gateways";

export interface NftAttribute {
  trait_type?: string;
  value?: unknown;
  display_type?: string;
}

export interface NftMetadata {
  sip?: number;
  name?: string;
  description?: string;
  image?: string;
  image_uri?: string;
  cached_image?: string;
  cached_thumbnail_image?: string;
  attributes?: NftAttribute[];
  properties?: Record<string, unknown>;
  external_url?: string;
  animation_url?: string;
}

export interface NftInfo {
  contract: string;
  assetName: string;
  tokenId: string;
  owner: string | null;
  tokenUri: string | null;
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

interface NftMetadataResult {
  uri: string;
  metadata: NftMetadata | null;
  image: string | null;
  issues: string[];
}

function nftCacheKey(contract: string, assetName: string, tokenId: string, network: Network) {
  return NFT_METADATA_CACHE_PREFIX + network + "." + contract + "::" + assetName + "::" + tokenId;
}

export async function deleteNftCollectionCache(contract: string, assetName: string, network: Network): Promise<void> {
  const normalized = contract.trim();
  const asset = String(assetName || "").trim();
  if (!normalized || !asset) return;
  await removeCachedValuesByPrefix(`${NFT_METADATA_CACHE_PREFIX}${network}.${normalized}::${asset}::`);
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

function nftTokenIdFromValue(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const repr = (value as { repr?: unknown }).repr;
  if (typeof repr === "string") {
    const match = repr.match(/^u(\d+)$/);
    if (match) return match[1];
  }
  const hex = (value as { hex?: unknown }).hex;
  if (typeof hex === "string") {
    const clean = hex.replace(/^0x/i, "");
    if (/^01[0-9a-f]{32}$/i.test(clean)) {
      return BigInt("0x" + clean.slice(2)).toString();
    }
  }
  return null;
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
  const issues: string[] = [];
  if (!metadata || typeof metadata !== "object") {
    return { uri: "", metadata: null, image: null, issues: ["metadata is missing"] };
  }
  const propertyImage =
    metadata.properties && typeof metadata.properties.image === "string"
      ? metadata.properties.image
      : undefined;
  const imageCandidates: unknown[] = [
    metadata.image,
    metadata.image_uri,
    propertyImage,
    metadata.cached_image,
    metadata.cached_thumbnail_image,
    cachedImage,
  ];
  let image: string | null = null;
  let imageIssue = "image is missing";
  for (const candidate of imageCandidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    const sanitized = sanitizeImageUri(candidate);
    if (sanitized.uri) {
      image = sanitized.uri;
      break;
    }
    if (sanitized.issue) imageIssue = sanitized.issue;
  }
  const name = typeof metadata.name === "string" ? metadata.name.trim() : "";
  if (!name) issues.push("name is missing");
  if (!image) issues.push(imageIssue);
  return { uri: "", metadata, image, issues };
}

async function loadHiroNftMetadata(
  contract: string,
  tokenId: string,
  network: Network
): Promise<NftMetadataResult> {
  const base = await getRpcUrl(network);
  const response = await fetchWithTimeout(
    base + "/metadata/v1/nft/" + encodeURIComponent(contract) + "/" + encodeURIComponent(tokenId)
  );
  if (!response.ok) throw new Error("Collectible metadata API HTTP " + response.status);
  const data = await readJsonWithLimit<HiroNftMetadataResponse>(response);
  const metadata = data.metadata && typeof data.metadata === "object" ? data.metadata : null;
  if (!metadata) throw new Error("Collectible metadata API returned no metadata");
  const result = nftMetadataResult(metadata);
  return {
    ...result,
    uri: typeof data.token_uri === "string" ? resolveTokenUri(data.token_uri.trim(), tokenId) : "",
  };
}

async function loadNftMetadata(
  contract: string,
  assetName: string,
  tokenId: string,
  uri: string,
  network: Network,
  refresh: boolean
): Promise<NftMetadataResult> {
  const key = nftCacheKey(contract, assetName, tokenId, network);
  let cached: CachedNftMetadata | undefined;
  try {
    cached = await readCachedValue<CachedNftMetadata>(key);
  } catch {
    cached = undefined;
  }
  if (!refresh && cached && (uri ? cached.uri === uri : Boolean(cached.metadata))) {
    return { uri: cached.uri, metadata: cached.metadata, image: cached.image, issues: cached.issues };
  }

  let result: NftMetadataResult;
  try {
    if (uri) {
      if (/^data:/i.test(uri.trim())) {
        const metadata = readMetadataDataUri(uri.trim()) as unknown as NftMetadata;
        result = nftMetadataResult(metadata);
        result.uri = uri;
      } else {
        const safeUrl = resolveGatewayUrl(uri);
        if (!safeUrl) throw new Error("Token URI must use HTTPS, IPFS, Arweave, or a data URI");
        const metadata = JSON.parse(await fetchRemoteJson(safeUrl)) as NftMetadata;
        result = nftMetadataResult(metadata);
        result.uri = uri;
      }
    } else {
      const fallback = await loadHiroNftMetadata(contract, tokenId, network);
      result = { ...fallback, uri: fallback.uri || "" };
    }
  } catch (error) {
    const fallback = await loadHiroNftMetadata(contract, tokenId, network);
    result = { ...fallback, uri: fallback.uri || uri };
    const message = error instanceof Error ? error.message : String(error);
    result.issues = [...result.issues, "metadata fetch failed: " + message];
  }

  try {
    await writeCachedValue(key, {
      uri: result.uri,
      metadata: result.metadata,
      image: result.image,
      issues: result.issues,
      fetchedAt: Date.now(),
    });
  } catch {
    // Cache failure must not break collectible loading.
  }
  return result;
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

export async function getNftHoldings(
  contract: string,
  assetName: string,
  owner: string,
  network: Network
): Promise<string[]> {
  parseContract(contract, network);
  const asset = String(assetName || "").trim();
  if (!asset) throw new Error("Collectible asset name is missing");
  if (!isValidPrincipal(owner, network)) throw new Error("Invalid owner address");
  const base = await getRpcUrl(network);
  const tokenIds: string[] = [];
  const seen = new Set<string>();
  const limit = 200;
  let offset = 0;
  for (let page = 0; page < 100; page += 1) {
    const query = new URLSearchParams({
      principal: owner.trim(),
      asset_identifiers: contract.trim() + "::" + asset,
      limit: String(limit),
      offset: String(offset),
    });
    const response = await fetchWithTimeout(base + "/extended/v1/tokens/nft/holdings?" + query.toString());
    if (!response.ok) throw new Error("Collectible holdings HTTP " + response.status);
    const data = await readJsonWithLimit<{
      total?: number;
      results?: Array<{ value?: unknown }>;
    }>(response);
    const results = data.results || [];
    for (const item of results) {
      const tokenId = nftTokenIdFromValue(item.value);
      if (tokenId && !seen.has(tokenId)) {
        seen.add(tokenId);
        tokenIds.push(tokenId);
      }
    }
    offset += results.length;
    if (!results.length) break;
    if (typeof data.total === "number" && offset >= data.total) break;
    if (results.length < limit) break;
  }
  return tokenIds;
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
  const name =
    (typeof metadata?.name === "string" && metadata.name.trim()) ||
    cleanedAsset + " #" + numericTokenId.toString();
  const description = typeof metadata?.description === "string" ? metadata.description : "";
  const attributes = normalizeNftAttributes(metadata);
  const externalUrl =
    typeof metadata?.external_url === "string" ? resolveGatewayUrl(metadata.external_url) : null;
  const animationUrl =
    typeof metadata?.animation_url === "string" ? resolveGatewayUrl(metadata.animation_url) : null;

  return {
    contract: normalizedContract,
    assetName: cleanedAsset,
    tokenId: numericTokenId.toString(),
    owner: onChainOwner ?? (validOwner ? owner.trim() : null),
    tokenUri: tokenUri || loaded?.uri || null,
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
