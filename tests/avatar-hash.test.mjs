import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-avatar-hash-test-"));
const outfile = join(directory, "avatar-hash.cjs");
await build({ entryPoints: ["src/avatar-hash.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const avatar = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("sha3-256 hashes empty input to the standard digest", () => {
  assert.equal(Buffer.from(avatar.sha3_256Bytes("")).toString("hex"), "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a");
});

test("identicons are stable per identity and honor shape and size", () => {
  const stripGradientCounter = (uri) => decodeURIComponent(uri.split(",")[1]).replace(/bg-[0-9a-f]{2}-\d+/g, "bg");
  const first = avatar.identiconDataUri("STtest", "circle", 48);
  const second = avatar.identiconDataUri("STtest", "circle", 48);
  assert.ok(first.startsWith("data:image/svg+xml;charset=utf-8,"));
  assert.equal(stripGradientCounter(first), stripGradientCounter(second));
  assert.notEqual(stripGradientCounter(first), stripGradientCounter(avatar.identiconDataUri("other", "circle", 48)));
  const svg = decodeURIComponent(avatar.identiconDataUri("x", "squircle", 64).split(",")[1]);
  assert.ok(svg.includes('width="64"') && svg.includes('height="64"') && svg.includes('rx="22"'));
});
