import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
    async clear() { data.clear(); },
  };
}

const local = memoryArea();
const session = memoryArea();
globalThis.browser = { storage: { local, session } };
const realFetch = globalThis.fetch;

const directory = mkdtempSync(join(tmpdir(), "adicity-remote-fetch-test-"));
const outfile = join(directory, "remote-fetch.cjs");
await build({ entryPoints: ["src/remote-fetch.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const remote = createRequire(import.meta.url)(outfile);
after(() => {
  globalThis.fetch = realFetch;
  rmSync(directory, { recursive: true, force: true });
});

test("rejects remote origins outside the gateway and RPC allowlist", async () => {
  await assert.rejects(
    () => remote.handleRemoteFetch("https://example.com/metadata.json", "json"),
    /not an allowed gateway or RPC host/
  );
});

test("fetches allowed JSON through a redirect-blocked background request", async () => {
  let init;
  globalThis.fetch = async (url, options) => {
    init = options;
    return new Response(JSON.stringify({ name: "Token" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const result = await remote.handleRemoteFetch("https://ipfs.io/ipfs/cid", "json");
  assert.equal(result.kind, "json");
  assert.deepEqual(JSON.parse(result.text), { name: "Token" });
  assert.equal(init.redirect, "error");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.equal(init.credentials, "omit");
  assert.equal(init.cache, "default");
  init = undefined;
  await remote.handleRemoteFetch("https://ipfs.io/ipfs/cid", "json", true);
  assert.equal(init.cache, "no-store");
});

test("retries failed IPFS reads through a fallback gateway", async () => {
  await local.clear();
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (urls.length === 1) return new Response("blocked", { status: 403, headers: { "content-type": "text/plain" } });
    return new Response(JSON.stringify({ name: "BNS" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const result = await remote.handleRemoteFetch("https://ipfs.io/ipfs/QmTest/metadata.json?x=1", "json");
  assert.equal(result.kind, "json");
  assert.deepEqual(JSON.parse(result.text), { name: "BNS" });
  assert.deepEqual(urls, [
    "https://ipfs.io/ipfs/QmTest/metadata.json?x=1",
    "https://gateway.pinata.cloud/ipfs/QmTest/metadata.json?x=1",
  ]);
});

test("allows direct reads from the built-in IPFS fallback gateway", async () => {
  await local.clear();
  globalThis.fetch = async () => new Response(JSON.stringify({ name: "BNS" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const result = await remote.handleRemoteFetch("https://gateway.pinata.cloud/ipfs/QmFallback", "json");
  assert.equal(result.kind, "json");
});

test("allows the configured RPC host and configured HTTP loopback RPC", async () => {
  local.data.set("adicity.rpc", { mainnet: "https://rpc.example", testnet: "http://127.0.0.1:8898" });
  globalThis.fetch = async () => new Response("{}", { headers: { "content-type": "application/json" } });
  assert.equal((await remote.handleRemoteFetch("https://rpc.example/meta", "json")).kind, "json");
  assert.equal((await remote.handleRemoteFetch("http://127.0.0.1:8898/meta", "json")).kind, "json");
});

test("allows custom gateway origins from the gateway settings", async () => {
  local.data.set("adicity.gateways", { ipfs: "https://gw.example/base", arweave: "https://ar.example" });
  globalThis.fetch = async () => new Response("{}", { headers: { "content-type": "application/json" } });
  assert.equal((await remote.handleRemoteFetch("https://gw.example/base/ipfs/cid", "json")).kind, "json");
  assert.equal((await remote.handleRemoteFetch("https://ar.example/tx", "json")).kind, "json");
});

test("allows the Hiro metadata asset host used by sBTC fallback icons", async () => {
  globalThis.fetch = async () => new Response(new Uint8Array([137, 80, 78, 71]), {
    headers: { "content-type": "image/png" },
  });
  const result = await remote.handleRemoteFetch(
    "https://assets.hiro.so/api/mainnet/token-metadata-api/SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token/1.png",
    "image"
  );
  assert.equal(result.kind, "image");
});

test("rejects HTML metadata and non-image responses", async () => {
  globalThis.fetch = async () => new Response("<html></html>", { headers: { "content-type": "text/html" } });
  await assert.rejects(() => remote.handleRemoteFetch("https://ipfs.io/ipfs/cid", "json"), /not JSON/);
  await assert.rejects(() => remote.handleRemoteFetch("https://ipfs.io/ipfs/cid", "image"), /not a supported image/);
});

test("returns image bytes and rejects oversized declared content", async () => {
  globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } });
  const result = await remote.handleRemoteFetch("https://arweave.net/abc", "image");
  assert.equal(result.kind, "image");
  assert.equal(Buffer.from(result.base64, "base64").toString("hex"), "010203");
  globalThis.fetch = async () => new Response(new Uint8Array([1]), { headers: { "content-type": "image/png", "content-length": "999999999" } });
  await assert.rejects(() => remote.handleRemoteFetch("https://arweave.net/abc", "image"), /exceeds size limit/);
});
