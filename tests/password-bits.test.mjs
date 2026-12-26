import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-password-bits-test-"));
const outfile = join(directory, "password-bits.cjs");
await build({ entryPoints: ["src/password-bits.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const policy = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("measures the UTF-8 encoded bit length", () => {
  assert.equal(policy.passwordBitLength(""), 0);
  assert.equal(policy.passwordBitLength("12345678"), 64);
  assert.equal(policy.passwordBitLength("1234567"), 56);
  assert.equal(policy.passwordBitLength("é"), 16);
  assert.equal(policy.passwordBitLength("中"), 24);
  assert.equal(policy.passwordBitLength("😀"), 32);
  assert.equal(policy.passwordBitLength("😀😀"), 64);
});

test("applies the UTF-8 bit-length floor", () => {
  assert.equal(policy.meetsPasswordBitFloor("12345678"), true);
  assert.equal(policy.meetsPasswordBitFloor("1234567"), false);
  assert.equal(policy.meetsPasswordBitFloor("😀"), false);
  assert.equal(policy.meetsPasswordBitFloor("😀😀"), true);
  assert.equal(policy.meetsPasswordBitFloor("ééé"), false);
  assert.equal(policy.meetsPasswordBitFloor("éééé"), true);
});

test("password UI labels match the configured floor", () => {
  const popup = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
  assert.ok(popup.includes(`Password (min. ${policy.MIN_PASSWORD_BITS} bits, UTF-8)`));
  assert.ok(popup.includes(`New password (min. ${policy.MIN_PASSWORD_BITS} bits, UTF-8)`));
});
