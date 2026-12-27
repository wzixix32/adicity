import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "adicity-approval-quote-test-"));
const outfile = join(directory, "approval-quote.cjs");
await build({ entryPoints: ["src/approval-quote.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const quoteModule = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

test("approval quotes retain the exact previewed fee amounts", () => {
  const quote = quoteModule.createApprovalQuote(
    {
      fee: { amount: "12345" },
      sponsorFee: { amount: "67890" },
    },
    1000,
    5000
  );
  assert.deepEqual(quote, { fee: "12345", sponsorFee: "67890", expiresAt: 6000 });
  assert.equal(quoteModule.approvalFeeForMethod("stx_transferStx", quote), "12345");
  assert.equal(quoteModule.approvalFeeForMethod("stx_callContract", quote), "12345");
  assert.equal(quoteModule.approvalFeeForMethod("stx_sponsorTransaction", quote), "67890");
  assert.equal(quoteModule.approvalFeeForMethod("stx_signMessage", quote), undefined);
});

test("fee methods require a quoted fee", () => {
  const quote = quoteModule.createApprovalQuote({}, 0, 1000);
  assert.throws(() => quoteModule.approvalFeeForMethod("stx_transferStx", quote), /Network fee is unavailable/);
  assert.throws(() => quoteModule.approvalFeeForMethod("stx_sponsorTransaction", quote), /Network fee is unavailable/);
});

test("approval quotes expire at the end of their lifetime", () => {
  const quote = quoteModule.createApprovalQuote({ fee: { amount: "12345" } }, 1000, 5000);
  assert.equal(quoteModule.isApprovalQuoteExpired(quote, 5999), false);
  assert.equal(quoteModule.isApprovalQuoteExpired(quote, 6000), true);
  assert.equal(quoteModule.isApprovalQuoteExpired(quote, 6001), true);
});
