import assert from "node:assert/strict";
import test from "node:test";
import { formatScientificAmount, maximumSignificantDigits, scientificExponent } from "../.build/balance-format-api.js";

test("finds the scientific exponent of an amount", () => {
  assert.equal(scientificExponent("1", 18), -18);
  assert.equal(scientificExponent("123456789012345678901234567890", 6), 23);
  assert.equal(scientificExponent("1000", 0), 3);
  assert.equal(scientificExponent("1000", 6), -3);
  assert.equal(scientificExponent("0", 6), null);
});

test("counts significant raw digits for scientific formatting", () => {
  assert.equal(maximumSignificantDigits("1"), 1);
  assert.equal(maximumSignificantDigits("12345678901234567890"), 19);
  assert.equal(maximumSignificantDigits("1000"), 1);
  assert.equal(maximumSignificantDigits("1200"), 2);
  assert.equal(maximumSignificantDigits("0"), 0);
});

test("formats tiny and large amounts in scientific notation with an approximation marker", () => {
  assert.equal(formatScientificAmount("12345678901234567890", 30), "~1.2346e-11");
  assert.equal(formatScientificAmount("123456789012345678901234567890", 6), "~1.2346e+23");
  assert.equal(formatScientificAmount("12345678901234567890123456789012345678", 6), "~1.2346e+31");
  assert.equal(formatScientificAmount("12345678901234567890123456789012345678", 18), "~1.2346e+19");
});

test("rounds, trims trailing zeros, and handles carry into the exponent", () => {
  assert.equal(formatScientificAmount("999999", 4), "~1e+2");
  assert.equal(formatScientificAmount("12345", 0, 3), "~1.23e+4");
  assert.equal(formatScientificAmount("1200000", 0), "~1.2e+6");
  assert.equal(formatScientificAmount("1", 18, 1), "~1e-18");
  assert.equal(formatScientificAmount("1500", 3), "~1.5e+0");
});

test("supports exact scientific output without an approximation marker", () => {
  assert.equal(formatScientificAmount("0", 6, 5, false), "0");
  assert.equal(formatScientificAmount("-12345", 2, 3, true), "~-1.23e+2");
  assert.equal(formatScientificAmount("12", 7, 2, false), "1.2e-6");
  assert.equal(formatScientificAmount("12345678901234567890", 30, 19, false), "1.234567890123456789e-11");
});
