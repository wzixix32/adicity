import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../popup.js", import.meta.url), "utf8");
const groups = [
  ["Wallet", "wallet-api.js"],
  ["Metadata", "metadata-api.js"],
  ["AssetHoldings", "asset-holdings-api.js"],
  ["Send", "send-api.js"],
  ["Nft", "nft-api.js"],
  ["Rpc", "rpc-api.js"],
  ["Gateways", "gateways-api.js"],
  ["AddressBook", "address-book-api.js"],
  ["SitePermissions", "site-permissions-api.js"],
  ["ClarityCache", "clarity-cache-api.js"],
  ["ImageStore", "image-store-api.js"],
  ["Bns", "bns-api.js"],
  ["Sip018", "sip018-api.js"],
];

test("popup namespace imports resolve to generated API exports", async () => {
  for (const [prefix, file] of groups) {
    const pattern = new RegExp(`\\badicity${prefix}\\.([A-Za-z0-9_]+)`, "g");
    const used = [...new Set([...source.matchAll(pattern)].map((match) => match[1]))];
    assert.ok(used.length > 0, `no popup usages found for ${prefix}`);
    const module = await import(new URL(`../${file}`, import.meta.url));
    for (const name of used) assert.ok(name in module, `${file} is missing export ${name}`);
  }
  const avatar = await import(new URL("../avatar-hash-api.js", import.meta.url));
  assert.equal(typeof avatar.sha3_256Bytes, "function");
});

test("popup modular helpers resolve to generated API exports", async () => {
  const previousBrowser = globalThis.browser;
  const previousResizeObserver = globalThis.ResizeObserver;
  globalThis.browser = {
    storage: {
      local: { get: async () => ({}), set: async () => {}, remove: async () => {}, clear: async () => {} },
      session: { get: async () => ({}), set: async () => {}, remove: async () => {}, clear: async () => {} },
    },
  };
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const groups = [
    ["popup-state-api.js", ["state"]],
    ["popup-storage-api.js", ["storage"]],
    ["popup-theme-api.js", ["bindThemeSwitch"]],
    ["popup-format-api.js", ["formatAmount", "shortAddress", "trackDashboardBalance", "untrackDashboardBalance", "pruneDashboardBalances"]],
  ];
  try {
    for (const [file, names] of groups) {
      const module = await import(new URL(`../${file}`, import.meta.url));
      for (const name of names) assert.ok(name in module, `${file} is missing export ${name}`);
    }
  } finally {
    globalThis.browser = previousBrowser;
    globalThis.ResizeObserver = previousResizeObserver;
  }
});
