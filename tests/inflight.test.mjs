import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-inflight-test-"));
const outfile = join(directory, "inflight.cjs");
await build({ entryPoints: ["src/inflight.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const inflight = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("reuses one promise for concurrent work with the same key", async () => {
  const map = new Map();
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const first = inflight.runInFlight(map, "key", async () => {
    calls += 1;
    await gate;
    return "first";
  });
  const second = inflight.runInFlight(map, "key", async () => {
    calls += 1;
    return "second";
  });
  assert.equal(first, second);
  assert.equal(calls, 1);
  release();
  assert.equal(await first, "first");
  assert.equal(map.size, 0);
});

test("cleans up after failures so the next call retries", async () => {
  const map = new Map();
  await assert.rejects(
    () =>
      inflight.runInFlight(map, "key", async () => {
        throw new Error("boom");
      }),
    /boom/
  );
  assert.equal(map.size, 0);
  assert.equal(await inflight.runInFlight(map, "key", async () => "ok"), "ok");
});
