import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-provider-errors-test-"));
const outfile = join(directory, "provider-errors.cjs");
await build({
  entryPoints: ["src/provider-errors.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile,
  logLevel: "silent",
});
const { PROVIDER_ERROR_CODES, ProviderError, providerErrorPayload } = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("provider errors expose stable JSON-RPC codes", () => {
  assert.deepEqual(PROVIDER_ERROR_CODES, {
    METHOD_NOT_FOUND: -32601,
    INVALID_PARAMS: -32602,
    INTERNAL_ERROR: -32603,
    PROVIDER_BUSY: -32000,
    USER_REJECTED: 4001,
    UNAUTHORIZED: 4100,
  });
  const error = new ProviderError(PROVIDER_ERROR_CODES.INVALID_PARAMS, "bad params");
  assert.equal(error.name, "ProviderError");
  assert.equal(error.code, -32602);
  assert.equal(error.message, "bad params");
});

test("provider error payloads preserve codes and fall back for unknown errors", () => {
  assert.deepEqual(providerErrorPayload(new ProviderError(PROVIDER_ERROR_CODES.USER_REJECTED, "User rejected the request")), {
    code: 4001,
    message: "User rejected the request",
  });
  assert.deepEqual(providerErrorPayload(new Error("boom")), { code: -32603, message: "boom" });
  assert.deepEqual(providerErrorPayload("oops"), { code: -32603, message: "oops" });
  assert.deepEqual(providerErrorPayload(new Error("busy"), PROVIDER_ERROR_CODES.PROVIDER_BUSY), {
    code: -32000,
    message: "busy",
  });
});
