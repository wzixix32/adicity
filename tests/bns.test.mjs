import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cl, cvToHex } from "@stacks/transactions";

const directory = mkdtempSync(join(tmpdir(), "adicity-bns-test-"));
const outfile = join(directory, "bns.cjs");
await build({ entryPoints: ["src/bns.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const bns = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("parses and normalizes BNS names", () => {
  assert.deepEqual(bns.parseBnsName("Alice.BTC"), { name: "alice", namespace: "btc", fqdn: "alice.btc" });
  assert.deepEqual(bns.parseBnsName("  my-name_2.btc  "), { name: "my-name_2", namespace: "btc", fqdn: "my-name_2.btc" });
  assert.equal(bns.parseBnsName("sub.alice.btc"), null);
  assert.equal(bns.parseBnsName("alice"), null);
  assert.equal(bns.parseBnsName("alice..btc"), null);
  assert.equal(bns.parseBnsName("alice.b t c"), null);
  assert.deepEqual(bns.parseBnsName("-bad.btc"), { name: "-bad", namespace: "btc", fqdn: "-bad.btc" });
  assert.equal(bns.parseBnsName("bad!.btc"), null);
  assert.equal(bns.parseBnsName("a".repeat(49) + ".btc"), null);
  assert.equal(bns.parseBnsName("alice." + "b".repeat(21)), null);
});

test("parses one-level BNSv2 subdomains", () => {
  assert.deepEqual(bns.parseBnsSubdomain("Pay.Alice.BTC"), {
    label: "pay",
    name: "alice",
    namespace: "btc",
    parentFqdn: "alice.btc",
    fqdn: "pay.alice.btc",
  });
  assert.equal(bns.parseBnsSubdomain("alice.btc"), null);
  assert.equal(bns.parseBnsSubdomain("a.b.alice.btc"), null);
  assert.equal(bns.parseBnsSubdomain("pay..btc"), null);
  assert.equal(bns.parseBnsSubdomain("pay.bad!.btc"), null);
  assert.equal(bns.parseBnsSubdomain("pay.alice.btc."), null);
  assert.deepEqual(bns.parseBnsRecipient("pay.alice.btc"), {
    label: "pay",
    name: "alice",
    namespace: "btc",
    parentFqdn: "alice.btc",
    fqdn: "pay.alice.btc",
  });
  assert.deepEqual(bns.parseBnsRecipient("Alice.BTC"), { name: "alice", namespace: "btc", fqdn: "alice.btc" });
  const longLabel = "a".repeat(49);
  assert.equal(bns.parseBnsSubdomain(`${longLabel}.alice.btc`).label, longLabel);
});

test("does not retain BNS lookups in memory", async () => {
  const realFetch = globalThis.fetch;
  const requests = [];
  const info = Cl.some(Cl.tuple({ name: Cl.bufferFromAscii("alice"), namespace: Cl.bufferFromAscii("btc") }));
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    return new Response(JSON.stringify({ okay: true, result: cvToHex(info) }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    await bns.getBnsNameById("424242", "mainnet");
    await bns.getBnsNameById("424242", "mainnet");
    assert.equal(requests.length, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("extracts subdomain owners from inline BNSv2 zonefiles", () => {
  const owner = "SP21ZAPC0GE45J0ZQYV716MX89WRA2QR7YX2C1Y50";
  const fromArray = JSON.stringify({
    owner,
    subdomains: [{ pay: { owner } }, { Team: { owner, bio: "Team payments" } }],
  });
  assert.deepEqual(Object.fromEntries(bns.parseBnsZonefileSubdomains(fromArray)), { pay: owner, team: owner });
  const fromObject = JSON.stringify({ subdomains: { pay: { owner } } });
  assert.equal(bns.parseBnsZonefileSubdomains(fromObject).get("pay"), owner);
});

test("rejects unsupported or malformed zonefile subdomain data", () => {
  const external = JSON.stringify({ externalSubdomainsFile: "https://example.com/subdomains.json" });
  assert.throws(() => bns.parseBnsZonefileSubdomains(external), /External BNS subdomain files are not supported/);
  assert.throws(() => bns.parseBnsZonefileSubdomains("not json"), /not valid JSON/);
  assert.equal(bns.parseBnsZonefileSubdomains(JSON.stringify({ subdomains: [] })).size, 0);
  assert.throws(
    () => bns.parseBnsZonefileSubdomains(JSON.stringify({ owner: "SP21ZAPC0GE45J0ZQYV716MX89WRA2QR7YX2C1Y50" })),
    /does not contain subdomains/
  );
  assert.throws(() => bns.parseBnsZonefileSubdomains(JSON.stringify({ subdomains: { pay: {} } })), /missing an owner/);
  assert.throws(
    () =>
      bns.parseBnsZonefileSubdomains(
        JSON.stringify({
          subdomains: [
            { pay: { owner: "SP21ZAPC0GE45J0ZQYV716MX89WRA2QR7YX2C1Y50" } },
            { pay: { owner: "SP21ZAPC0GE45J0ZQYV716MX89WRA2QR7YX2C1Y50" } },
          ],
        })
      ),
    /duplicate subdomain labels/
  );
});

test("resolves a BNSv2 subdomain through the zonefile resolver", async () => {
  const owner = "SP21ZAPC0GE45J0ZQYV716MX89WRA2QR7YX2C1Y50";
  const zonefile = JSON.stringify({ subdomains: { pay: { owner } } });
  const result = Cl.ok(Cl.some(Cl.bufferFromAscii(zonefile)));
  const realFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), body: JSON.parse(String(init?.body ?? "{}")) };
    return new Response(JSON.stringify({ okay: true, result: cvToHex(result) }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const resolved = await bns.resolveBnsSubdomain("pay.alice.btc", "mainnet");
    assert.deepEqual(resolved, {
      label: "pay",
      name: "alice",
      namespace: "btc",
      parentFqdn: "alice.btc",
      fqdn: "pay.alice.btc",
      owner,
    });
    assert.match(request.url, /\/v2\/contracts\/call-read\/SP2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D96YPGZF\/zonefile-resolver\/resolve-name$/);
    assert.equal(request.body.sender, "SP2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D96YPGZF");
    assert.deepEqual(request.body.arguments, [cvToHex(Cl.bufferFromAscii("alice")), cvToHex(Cl.bufferFromAscii("btc"))]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("surfaces zonefile resolver errors", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        okay: true,
        result: cvToHex(Cl.error(Cl.uint(101n))),
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      }
    );
  try {
    await assert.rejects(bns.resolveBnsSubdomain("pay.missing.btc", "mainnet"), /BNS zonefile not found/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("identifies default BNS collections and asset identifiers", () => {
  assert.equal(bns.isBnsCollection(bns.BNS_V2_CONTRACTS.mainnet, bns.BNS_V2_ASSET_NAME), true);
  assert.equal(bns.isBnsCollection(bns.BNS_V2_CONTRACTS.testnet, bns.BNS_V2_ASSET_NAME), true);
  assert.equal(bns.isBnsCollection(bns.BNS_V2_CONTRACTS.mainnet, "other"), false);
  assert.equal(bns.isBnsCollection("SP000.other", bns.BNS_V2_ASSET_NAME), false);
  const defaults = bns.defaultBnsCollections();
  assert.deepEqual(defaults.mainnet, [bns.BNS_V2_CONTRACTS.mainnet + "::BNS-V2"]);
  assert.deepEqual(defaults.testnet, [bns.BNS_V2_CONTRACTS.testnet + "::BNS-V2"]);
});
