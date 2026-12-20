import { getRpcUrl } from "./rpc";
import { isValidPrincipal, parseContract } from "./address";
import { fetchWithTimeout, readJsonWithLimit } from "./metadata";
import type { Network } from "./wallet";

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
