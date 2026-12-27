import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-sender-origin-test-"));
const outfile = join(directory, "sender-origin.cjs");
await build({ entryPoints: ["src/sender-origin.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const { senderOrigin } = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("sender origin prefers the sending frame over the top-level tab", () => {
  assert.equal(
    senderOrigin({ origin: "https://frame.example", url: "https://frame.example/path", tab: { url: "https://tab.example/" } }),
    "https://frame.example"
  );
  assert.equal(senderOrigin({ url: "https://frame.example/path", tab: { url: "https://tab.example/" } }), "https://frame.example");
  assert.equal(senderOrigin({ tab: { url: "https://tab.example/path" } }), "https://tab.example");
});

test("sender origin ignores opaque origins and malformed candidates", () => {
  assert.equal(senderOrigin({ origin: "null", url: "https://frame.example/path" }), "https://frame.example");
  assert.equal(senderOrigin({ origin: "not a url", url: "https://frame.example/path" }), "https://frame.example");
  assert.equal(senderOrigin({ origin: "about:blank", url: "about:srcdoc" }), "");
  assert.equal(senderOrigin(undefined), "");
});
