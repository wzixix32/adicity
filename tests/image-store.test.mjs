import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-image-store-test-"));
const outfile = join(directory, "image-store.cjs");
await build({ entryPoints: ["src/image-store.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const imageStore = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("image cache evicts the least recently fetched entries first", () => {
  const entries = [
    { source: "a", bytes: 100, fetchedAt: 1 },
    { source: "b", bytes: 100, fetchedAt: 2 },
    { source: "c", bytes: 100, fetchedAt: 3 },
  ];
  assert.deepEqual(imageStore.planImageCacheEvictions(entries, "d", 100, 250), ["a", "b"]);
  assert.deepEqual(imageStore.planImageCacheEvictions(entries, "d", 100, 400), []);
});

test("replacing an image does not count its previous bytes or evict itself", () => {
  const entries = [
    { source: "a", bytes: 100, fetchedAt: 1 },
    { source: "b", bytes: 100, fetchedAt: 2 },
  ];
  assert.deepEqual(imageStore.planImageCacheEvictions(entries, "b", 100, 200), []);
  assert.deepEqual(imageStore.planImageCacheEvictions(entries, "a", 150, 250), []);
});
