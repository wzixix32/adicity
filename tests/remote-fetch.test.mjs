import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const realFetch = globalThis.fetch;

const directory = mkdtempSync(join(tmpdir(), "adicity-remote-fetch-test-"));
const outfile = join(directory, "remote-fetch.cjs");
await build({ entryPoints: ["src/remote-fetch.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const remote = createRequire(import.meta.url)(outfile);
after(() => {
  globalThis.fetch = realFetch;
  rmSync(directory, { recursive: true, force: true });
});

test("rejects non-HTTPS and credential-bearing remote URLs", async () => {
  await assert.rejects(
    () => remote.handleRemoteFetch("http://example.com/metadata.json", "json"),
    /must use HTTPS/
  );
  await assert.rejects(
    () => remote.handleRemoteFetch("https://user:pass@example.com/metadata.json", "json"),
    /must not include credentials/
  );
});

test("fetches metadata from an arbitrary HTTPS host", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ name: "PLDC" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const result = await remote.handleRemoteFetch("https://wlog.top/sip016/pldc.json", "json");
  assert.equal(result.kind, "json");
  assert.deepEqual(JSON.parse(result.text), { name: "PLDC" });
});

test("fetches JSON through a redirect-blocked background request", async () => {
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

test("reads directly from the built-in IPFS fallback gateway", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ name: "BNS" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const result = await remote.handleRemoteFetch("https://gateway.pinata.cloud/ipfs/QmFallback", "json");
  assert.equal(result.kind, "json");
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
