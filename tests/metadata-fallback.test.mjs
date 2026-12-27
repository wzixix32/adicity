import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cl, serializeCV } from "@stacks/transactions";

function memoryArea() {
  const data = new Map();
  return {
    data,
    async get(keys) {
      if (keys == null) return Object.fromEntries(data);
      if (typeof keys === "string") return data.has(keys) ? { [keys]: data.get(keys) } : {};
      if (Array.isArray(keys)) return Object.fromEntries(keys.filter((key) => data.has(key)).map((key) => [key, data.get(key)]));
      return {};
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) data.delete(key);
    },
    async clear() {
      data.clear();
    },
  };
}

const local = memoryArea();
const session = memoryArea();
let remoteMetadata = () => {
  throw new Error("Unexpected remote metadata request");
};
let remoteFetches = 0;
globalThis.browser = {
  storage: { local, session },
  runtime: {
    async sendMessage(message) {
      if (message?.type !== "SAFE_REMOTE_FETCH" || message.kind !== "json") throw new Error("Unexpected runtime request");
      remoteFetches += 1;
      return { result: { kind: "json", contentType: "application/json", text: await remoteMetadata(message.url) } };
    },
  },
};
const realFetch = globalThis.fetch;

const OWNER = "ST33JPS5HYPZA45RYAW2K33R9GT1RQBDYQ9S0SNH2";
const TOKEN_CONTRACT = "ST2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D9SZJQ0M.sample-token";
const NFT_CONTRACT = "ST2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D9SZJQ0M.sample-collection";
const TOKEN_URI = "https://metadata.example/token.json";
const NFT_URI = "https://metadata.example/nft.json";

let contractReads = 0;
let contractFunctions = [];
let hiroTokenReads = 0;
let hiroNftReads = 0;
let balanceFails = false;
let decimalsFails = false;
let tokenUriFails = false;
let tokenUriNone = false;
let ownerFails = false;
let ownerNone = false;
function clarityResponse(value) {
  return new Response(JSON.stringify({ okay: true, result: "0x" + serializeCV(value) }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

globalThis.fetch = async (url) => {
  const href = String(url);
  if (href.includes("/v2/contracts/call-read/")) {
    contractReads += 1;
    contractFunctions.push(href.split("/").pop());
    if (href.endsWith("/get-name")) return clarityResponse(Cl.ok(Cl.stringAscii("On-chain Token")));
    if (href.endsWith("/get-symbol")) return clarityResponse(Cl.ok(Cl.stringAscii("OCT")));
    if (href.endsWith("/get-decimals")) {
      if (decimalsFails) throw new Error("decimals RPC failed");
      return clarityResponse(Cl.ok(Cl.uint(6)));
    }
    if (href.endsWith("/get-total-supply")) return clarityResponse(Cl.ok(Cl.uint(1000000n)));
    if (href.endsWith("/get-balance")) {
      if (balanceFails) throw new Error("balance RPC failed");
      return clarityResponse(Cl.ok(Cl.uint(123n)));
    }
    if (href.endsWith("/get-owner")) {
      if (ownerFails) throw new Error("owner RPC failed");
      if (ownerNone) return clarityResponse(Cl.ok(Cl.none()));
      return clarityResponse(Cl.ok(Cl.some(Cl.principal(OWNER))));
    }
    if (href.endsWith("/get-token-uri")) {
      if (tokenUriFails) throw new Error("token URI RPC failed");
      if (tokenUriNone) return clarityResponse(Cl.ok(Cl.none()));
      const uri = href.includes("sample-collection") ? NFT_URI : TOKEN_URI;
      return clarityResponse(Cl.ok(Cl.some(Cl.stringAscii(uri))));
    }
    throw new Error("Unexpected contract read " + href);
  }
  if (href.includes("/metadata/v1/ft/")) {
    hiroTokenReads += 1;
    return new Response(
      JSON.stringify({ name: "Hiro Token", symbol: "HIT", decimals: 6, image_uri: "https://assets.hiro.so/sample-token.png" }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      }
    );
  }
  if (href.includes("/metadata/v1/nft/")) {
    hiroNftReads += 1;
    return new Response(JSON.stringify({ metadata: { name: "Hiro Collectible", image: "https://assets.hiro.so/sample-nft.png" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  throw new Error("Unexpected fetch " + href);
};

const directory = mkdtempSync(join(tmpdir(), "adicity-metadata-fallback-test-"));
const metadataFile = join(directory, "metadata.cjs");
const nftFile = join(directory, "nft.cjs");
await build({ entryPoints: ["src/metadata.ts"], bundle: true, format: "cjs", platform: "node", outfile: metadataFile, logLevel: "silent" });
await build({ entryPoints: ["src/nft.ts"], bundle: true, format: "cjs", platform: "node", outfile: nftFile, logLevel: "silent" });
const metadata = createRequire(import.meta.url)(metadataFile);
const nft = createRequire(import.meta.url)(nftFile);
after(() => {
  globalThis.fetch = realFetch;
  rmSync(directory, { recursive: true, force: true });
});

test("token metadata fills a missing image from the Hiro fallback", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  contractFunctions = [];
  hiroTokenReads = 0;
  hiroNftReads = 0;
  remoteMetadata = (url) => {
    assert.equal(url, TOKEN_URI);
    return JSON.stringify({ sip: 16, name: "Metadata Token", symbol: "MTK" });
  };
  const info = await metadata.getTokenMetadata(TOKEN_CONTRACT, "testnet", { refresh: true });
  assert.equal(info.image, "https://assets.hiro.so/sample-token.png");
  assert.equal(info.metadata?.image, "https://assets.hiro.so/sample-token.png");
  assert.equal(info.name, "On-chain Token");
  assert.equal(info.symbol, "OCT");
  assert.equal(info.validMetadata, true);
  assert.equal(remoteFetches, 1);
  assert.equal(hiroTokenReads, 1);
  assert.ok(contractReads >= 5);
  assert.ok(!contractFunctions.includes("get-balance"));
});

test("collectible metadata fills a missing image from the Hiro fallback", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  hiroTokenReads = 0;
  hiroNftReads = 0;
  remoteMetadata = (url) => {
    assert.equal(url, NFT_URI);
    return JSON.stringify({ name: "Metadata Collectible" });
  };
  const info = await nft.getNftInfo(NFT_CONTRACT, "sample", "1", OWNER, "testnet", { refresh: true });
  assert.equal(info.name, "Metadata Collectible");
  assert.equal(info.image, "https://assets.hiro.so/sample-nft.png");
  assert.equal(info.metadata?.image, "https://assets.hiro.so/sample-nft.png");
  assert.equal(info.validMetadata, true);
  assert.equal(remoteFetches, 1);
  assert.equal(hiroNftReads, 1);
  assert.equal(hiroTokenReads, 0);
  assert.ok(contractReads >= 2);
});

test("token balance failures stay out of metadata validity and cache", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  contractFunctions = [];
  hiroTokenReads = 0;
  hiroNftReads = 0;
  remoteMetadata = (url) => {
    assert.equal(url, TOKEN_URI);
    return JSON.stringify({ sip: 16, name: "Metadata Token", symbol: "MTK" });
  };
  const info = await metadata.getTokenMetadata(TOKEN_CONTRACT, "testnet", { refresh: true });
  assert.equal(info.validMetadata, true);
  assert.ok(!info.issues.some((issue) => issue.startsWith("get-balance:")));
  assert.ok(!contractFunctions.includes("get-balance"));

  const cacheKey = `adicity.tokeninfo.testnet.${TOKEN_CONTRACT}`;
  const cached = local.data.get(cacheKey);
  assert.ok(cached);
  assert.equal(cached.validMetadata, true);
  assert.ok(!cached.issues.some((issue) => issue.startsWith("get-balance:")));

  balanceFails = true;
  contractFunctions = [];
  let balance = null;
  try {
    balance = await metadata.getTokenBalance(TOKEN_CONTRACT, OWNER, "testnet");
  } finally {
    balanceFails = false;
  }
  assert.equal(balance.balanceUnavailable, true);
  assert.equal(balance.balance, "0");
  assert.match(balance.balanceIssue, /^get-balance:/);
  assert.deepEqual(contractFunctions, ["get-balance"]);
  assert.equal(hiroTokenReads, 1);

  const recoveredBalance = await metadata.getTokenBalance(TOKEN_CONTRACT, OWNER, "testnet");
  assert.equal(recoveredBalance.balanceUnavailable, false);
  assert.equal(recoveredBalance.balance, "123");
  assert.equal(recoveredBalance.balanceIssue, null);

  const recoveredMetadata = await metadata.getTokenMetadata(TOKEN_CONTRACT, "testnet");
  assert.equal(recoveredMetadata.validMetadata, true);

  local.data.set(cacheKey, {
    ...cached,
    validMetadata: false,
    issues: [...cached.issues, "get-balance: legacy", "invalid owner address"],
  });
  const migrated = await metadata.getTokenMetadata(TOKEN_CONTRACT, "testnet");
  assert.equal(migrated.validMetadata, true);
  assert.ok(!migrated.issues.includes("get-balance: legacy"));
  assert.ok(!migrated.issues.includes("invalid owner address"));
});

test("token decimals stay unknown when no source provides them", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  contractFunctions = [];
  hiroTokenReads = 0;
  hiroNftReads = 0;
  remoteMetadata = (url) => {
    assert.equal(url, TOKEN_URI);
    return JSON.stringify({ sip: 16, name: "Metadata Token", symbol: "MTK", image: "https://cdn.example/token.png" });
  };
  let info;
  decimalsFails = true;
  try {
    info = await metadata.getTokenMetadata(TOKEN_CONTRACT, "testnet", { refresh: true });
  } finally {
    decimalsFails = false;
  }
  assert.equal(info.decimals, null);
});

test("token URI absence and read failures are reported separately", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  contractFunctions = [];
  hiroTokenReads = 0;
  hiroNftReads = 0;
  remoteMetadata = (url) => {
    assert.equal(url, TOKEN_URI);
    return JSON.stringify({ sip: 16, name: "Metadata Token", symbol: "MTK", image: "https://cdn.example/token.png" });
  };
  let absent;
  tokenUriNone = true;
  try {
    absent = await metadata.getTokenMetadata(TOKEN_CONTRACT, "testnet", { refresh: true });
  } finally {
    tokenUriNone = false;
  }
  assert.equal(absent.tokenUri, null);
  assert.equal(absent.tokenUriUnavailable, false);

  await local.clear();
  let failed;
  tokenUriFails = true;
  try {
    failed = await metadata.getTokenMetadata(TOKEN_CONTRACT, "testnet", { refresh: true });
  } finally {
    tokenUriFails = false;
  }
  assert.equal(failed.tokenUri, null);
  assert.equal(failed.tokenUriUnavailable, true);
});

test("collectible ownership and URI availability are reported honestly", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  contractFunctions = [];
  hiroTokenReads = 0;
  hiroNftReads = 0;
  let failed;
  ownerFails = true;
  tokenUriFails = true;
  try {
    failed = await nft.getNftInfo(NFT_CONTRACT, "sample", "1", OWNER, "testnet", { refresh: true });
  } finally {
    ownerFails = false;
    tokenUriFails = false;
  }
  assert.equal(failed.ownerUnavailable, true);
  assert.equal(failed.ownerMissing, false);
  assert.equal(failed.tokenUri, null);
  assert.equal(failed.tokenUriUnavailable, true);

  await local.clear();
  ownerNone = true;
  tokenUriNone = true;
  let empty;
  try {
    empty = await nft.getNftInfo(NFT_CONTRACT, "sample", "1", OWNER, "testnet", { refresh: true });
  } finally {
    ownerNone = false;
    tokenUriNone = false;
  }
  assert.equal(empty.ownerUnavailable, false);
  assert.equal(empty.ownerMissing, true);
  assert.equal(empty.tokenUri, null);
  assert.equal(empty.tokenUriUnavailable, false);
});

test("token metadata uses the Hiro fallback when the metadata URI cannot be fetched", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  hiroTokenReads = 0;
  hiroNftReads = 0;
  remoteMetadata = () => {
    throw new Error("metadata gateway unavailable");
  };
  const info = await metadata.getTokenMetadata(TOKEN_CONTRACT, "testnet", { refresh: true });
  assert.equal(info.image, "https://assets.hiro.so/sample-token.png");
  assert.equal(info.name, "On-chain Token");
  assert.equal(info.tokenUri, TOKEN_URI);
  assert.equal(info.validMetadata, true);
  assert.equal(remoteFetches, 1);
  assert.equal(hiroTokenReads, 1);
});

test("collectible metadata uses the Hiro fallback when the metadata URI cannot be fetched", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  hiroTokenReads = 0;
  hiroNftReads = 0;
  remoteMetadata = () => {
    throw new Error("metadata gateway unavailable");
  };
  const info = await nft.getNftInfo(NFT_CONTRACT, "sample", "1", OWNER, "testnet", { refresh: true });
  assert.equal(info.name, "Hiro Collectible");
  assert.equal(info.image, "https://assets.hiro.so/sample-nft.png");
  assert.equal(info.validMetadata, true);
  assert.equal(remoteFetches, 1);
  assert.equal(hiroNftReads, 1);
});

test("collectibles sharing a metadata URI fetch it once, including concurrently", async () => {
  await local.clear();
  remoteFetches = 0;
  contractReads = 0;
  hiroTokenReads = 0;
  hiroNftReads = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  remoteMetadata = async () => {
    await gate;
    return JSON.stringify({ sip: 16, image: "https://cdn.example/shared.png" });
  };
  const first = nft.getNftInfo(NFT_CONTRACT, "sample", "1", OWNER, "testnet", { refresh: true });
  const second = nft.getNftInfo(NFT_CONTRACT, "sample", "2", OWNER, "testnet", { refresh: true });
  await new Promise((resolve) => setTimeout(resolve, 50));
  release();
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.image, "https://cdn.example/shared.png");
  assert.equal(two.image, "https://cdn.example/shared.png");
  assert.equal(remoteFetches, 1);
  assert.equal(hiroNftReads, 0);
});
