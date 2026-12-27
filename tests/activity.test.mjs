import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-activity-test-"));
const outfile = join(directory, "activity.cjs");
await build({ entryPoints: ["src/activity.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const activity = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("normalizes activity pages and pagination flags", () => {
  const page = activity.normalizeActivityPage(
    {
      total: 45,
      results: [{ tx: { tx_id: "a", nft_transfers: null, ft_transfers: undefined }, stx_transfers: [{ to: "x" }] }, { tx_id: "b" }],
    },
    20,
    20
  );
  assert.equal(page.items.length, 2);
  assert.equal(page.items[0].tx_id, "a");
  assert.deepEqual(page.items[0].nft_transfers, []);
  assert.deepEqual(page.items[0].ft_transfers, []);
  assert.deepEqual(page.items[0].stx_transfers, [{ to: "x" }]);
  assert.equal(page.items[1].tx_id, "b");
  assert.equal(page.hasMore, true);
  assert.equal(activity.normalizeActivityPage({ total: 2, results: [{}] }, 1, 20).hasMore, false);
  const fullPage = activity.normalizeActivityPage({ results: Array.from({ length: 20 }, (_, index) => ({ tx_id: index })) }, 0, 20);
  assert.equal(fullPage.hasMore, true);
  assert.equal(activity.normalizeActivityPage({ results: [] }, 0, 20).hasMore, false);
});
