import * as adicityMetadata from "../metadata";
import * as adicityNft from "../nft";
import * as adicityRpc from "../rpc";
import { ACTIVITY_PAGE_LIMIT } from "../constants";
import { identiconDataUri } from "../avatar-hash";
import { normalizeActivityPage } from "../activity";
import { tr } from "../i18n";
import * as adicityBns from "../bns";
import { state } from "./state";
import { storage } from "./storage";
import { errorMessage } from "./ui";
export const TOKENS_KEY = "adicity.tokens";

export const COLLECTIBLE_COLLECTIONS_KEY = "adicity.nftcollections";

export const DEFAULT_TOKENS = {
  mainnet: ["SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token"],
  testnet: ["SN3VMHXEN64ZZF71JQ5VESXDWTR301XTTXGF4J8F1.sbtc-token::sbtc-token"],
};

export const DEFAULT_NFT_COLLECTIONS = adicityBns.defaultBnsCollections();

/** @returns {Promise<Record<import("../wallet").Network, string[]>>} */
export async function loadTokenStore() {
  const current = await storage.getLocal(TOKENS_KEY);
  return current ?? { mainnet: [...DEFAULT_TOKENS.mainnet], testnet: [...DEFAULT_TOKENS.testnet] };
}

/** @param {string} contract @param {string} assetName */
export function nftCollectionKey(contract: string, assetName: string) {
  return `${contract}::${assetName || ""}`;
}

/** @param {string} entry @returns {{ contract: string; assetName: string }} */
export function parseNftCollectionEntry(entry: string) {
  const [contract, assetName = ""] = String(entry).split("::");
  return { contract, assetName };
}

/** @returns {Promise<Record<import("../wallet").Network, string[]>>} */
export async function loadNftCollectionStore() {
  const current = await storage.getLocal(COLLECTIBLE_COLLECTIONS_KEY);
  return current && typeof current === "object"
    ? current
    : { mainnet: [...DEFAULT_NFT_COLLECTIONS.mainnet], testnet: [...DEFAULT_NFT_COLLECTIONS.testnet] };
}

/**
 * @template T
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<any>} fn
 * @returns {Promise<any[]>}
 */
export async function mapLimit<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<any>) {
  /** @type {any[]} */
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

/** @param {import("../wallet").Network} network @param {{ address: string }} acct */
export async function loadNftCollections(network: import("../wallet").Network, acct: { address: string }) {
  const stored = await loadNftCollectionStore();
  const keys = (stored[network] || []).map(parseNftCollectionEntry).filter((item: any) => item.contract);
  /** @type {any[]} */
  const collections = keys.map((item: any) => ({
    ...item,
    key: nftCollectionKey(item.contract, item.assetName),
    tokenIds: [],
    count: 0,
    coverImage: identiconDataUri(item.contract, "circle", 48),
    collectionInfo: null,
    holdingsUnavailable: false,
    error: null,
    items: [],
    itemsLoaded: false,
    itemsLoading: false,
  }));

  await Promise.all(collections.map(async (col: any) => {
    try {
      col.tokenIds = await adicityNft.getNftHoldings(col.contract, col.assetName, acct.address, network);
      col.count = col.tokenIds.length;
      col.holdingsUnavailable = false;
    } catch (err) {
      col.error = err instanceof Error ? errorMessage(err) : String(err);
      col.holdingsUnavailable = true;
    }
    const coverImage = await loadNftCollectionImage(col, network, acct.address);
    col.coverImage = coverImage || identiconDataUri(col.contract, "circle", 48);
  }));

  return collections;
}

/**
 * @param {any} col
 * @param {import("../wallet").Network} network
 * @param {string} owner
 * @param {boolean} [refresh]
 * @returns {Promise<string | null>}
 */
export async function loadNftCollectionImage(col: any, network: import("../wallet").Network, owner: string, refresh: boolean = false) {
  let info = null;
  try {
    info = await adicityNft.getNftCollectionInfo(col.contract, network, { refresh });
  } catch {
    info = null;
  }
  col.collectionInfo = info;
  if (info && info.image) return info.image;
  if (!col.tokenIds.length) return null;
  try {
    const cover = await adicityNft.getNftInfo(col.contract, col.assetName, col.tokenIds[0], owner, network, { refresh });
    return cover.image || null;
  } catch {
    return null;
  }
}

/** @param {import("../wallet").Network} network @param {{ address: string }} acct */
export async function loadTokens(network: import("../wallet").Network, acct: { address: string }) {
  const savedEntries = (await loadTokenStore())[network] ?? [];
  const savedContracts = savedEntries.map((entry: any) => {
    const [contract, assetName = ""] = String(entry).split("::");
    return { contract, assetName };
  });
  const contracts = savedContracts.map((item: any) => item.contract);
  const [infos, balances] = await Promise.all([
    adicityMetadata.getTokensMetadata(contracts, network),
    adicityMetadata.getTokenBalances(contracts, acct.address, network),
  ]);
  const tokens = infos.map((info, index) => ({
    key: `${info.contract}::${savedContracts[index].assetName}`,
    contract: info.contract,
    assetName: savedContracts[index].assetName,
    name: info.name,
    nameUnavailable: info.nameUnavailable,
    symbol: info.symbol,
    symbolUnavailable: info.symbolUnavailable,
    decimals: info.decimals,
    balance: balances[index].balance,
    balanceUnavailable: balances[index].balanceUnavailable,
    balanceIssue: balances[index].balanceIssue,
    image: info.image,
    tokenUri: info.tokenUri,
    tokenUriUnavailable: info.tokenUriUnavailable,
  }));
  return tokens;
}

/** @param {import("../wallet").Network} network @param {{ address: string }} account @param {number} [offset] */
export async function loadActivityPage(network: import("../wallet").Network, account: { address: string }, offset: number = 0) {
  const limit = ACTIVITY_PAGE_LIMIT;
  const base = await adicityRpc.getRpcUrl(network);
  const response = await adicityMetadata.fetchWithTimeout(
    `${base}/extended/v1/address/${encodeURIComponent(account.address)}/transactions_with_transfers?limit=${limit}&offset=${offset}&unanchored=false`
  );
  if (!response.ok) throw new Error(tr("Activity HTTP {status}", { status: response.status }));
  const data = await response.json();
  return normalizeActivityPage(data, offset, limit);
}

/** @param {any} col */
export function nftCollectionName(col: any) {
  const metadataName = col.collectionInfo && typeof col.collectionInfo.name === "string" ? col.collectionInfo.name.trim() : "";
  if (metadataName) return metadataName;
  return col.assetName || col.contract.split(".")[1] || col.contract;
}

/** @param {string | null} key */
export function findNftCollection(key: string | null) {
  return state.nftCollections.find((col) => col.key === key) || null;
}

/** @param {any} collection @param {string} tokenId */
export function findNftItem(collection: any, tokenId: string) {
  return (collection?.items || []).find((item: any) => item.tokenId === tokenId) || null;
}
