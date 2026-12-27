import assert from "node:assert/strict";
import test from "node:test";
import {
  formatFittedAmount,
  formatPlainAmount,
  formatScientificAmount,
  maximumSignificantDigits,
  scientificExponent,
} from "../.build/balance-format-api.js";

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

test("scientific formatting uses full significant digits by default", () => {
  assert.equal(formatScientificAmount("12345678901234567890", 30), "1.234567890123456789e-11");
  assert.equal(formatScientificAmount("123456789012345678901234567890", 6), "1.2345678901234567890123456789e+23");
  assert.equal(formatScientificAmount("1200000", 0), "1.2e+6");
  assert.equal(formatScientificAmount("1500", 3), "1.5e+0");
  assert.equal(formatScientificAmount("12", 7, 2), "1.2e-6");
  assert.equal(formatScientificAmount("999999", 4), "9.99999e+1");
  assert.equal(formatScientificAmount("0", 6), "0");
});

test("scientific formatting marks only reduced precision and preserves its chosen digit budget", () => {
  assert.equal(formatScientificAmount("12345678901234567890", 30, 5), "~1.2346e-11");
  assert.equal(formatScientificAmount("12345", 0, 3), "~1.23e+4");
  assert.equal(formatScientificAmount("-12345", 2, 3), "~-1.23e+2");
  assert.equal(formatScientificAmount("999999", 4, 5), "~1.0000e+2");
  assert.equal(formatScientificAmount("999999", 4, 6), "9.99999e+1");
  assert.equal(formatScientificAmount("999999", 4, 7), "9.99999e+1");
  assert.equal(formatScientificAmount("1", 18, 1), "1e-18");
  assert.equal(formatScientificAmount("1000", 0, 1), "1e+3");
});

test("plain formatting uses full significant digits by default", () => {
  assert.equal(formatPlainAmount("1234567890123456789", 18), "1.234567890123456789");
  assert.equal(formatPlainAmount("1200000000000000000", 18), "1.2");
  assert.equal(formatPlainAmount("1500", 3), "1.5");
  assert.equal(formatPlainAmount("12345678901234567890", 0, undefined, { groupSeparator: true }), "12,345,678,901,234,567,890");
  assert.equal(formatPlainAmount("0", 6), "0");
});

test("plain formatting marks reduced precision and preserves its chosen digit budget", () => {
  assert.equal(formatPlainAmount("1234567890123456789", 18, 6), "~1.23457");
  assert.equal(formatPlainAmount("1234567890123456789", 18, 10), "~1.234567890");
  assert.equal(formatPlainAmount("1229999999", 9, 5), "~1.2300");
  assert.equal(formatPlainAmount("999999", 4, 5), "~100.00");
  assert.equal(formatPlainAmount("12345", 0, 3, { groupSeparator: true }), "~12,300");
  assert.equal(formatPlainAmount("-12345", 2, 3), "~-123");
});

test("fitted formatting uses the same significant-digit budget for both notations", () => {
  const fits = (limit) => (text) => text.length <= limit;
  const value = "1234567890123456789";
  assert.equal(formatFittedAmount(value, 18, fits(25), { groupSeparator: true }), "1.234567890123456789");
  assert.equal(formatFittedAmount(value, 18, fits(20), { groupSeparator: true }), "1.234567890123456789");
  assert.equal(formatFittedAmount(value, 18, fits(11), { groupSeparator: true }), "~1.23456789");
  assert.equal(formatFittedAmount(value, 18, fits(8), { groupSeparator: true }), "~1.23457");
  assert.equal(formatFittedAmount(value, 18, fits(6), { groupSeparator: true }), "~1.235");
  assert.equal(formatFittedAmount(value, 18, fits(4), { groupSeparator: true }), "~1.2");

  const tiny = "123456789012345678";
  assert.equal(formatFittedAmount(tiny, 24, fits(30)), "1.23456789012345678e-7");
  assert.equal(formatFittedAmount(tiny, 24, fits(12)), "~1.234568e-7");
  assert.equal(formatFittedAmount(tiny, 24, fits(8)), "~1.23e-7");

  const large = "12345678901234567890";
  assert.equal(formatFittedAmount(large, 0, fits(35), { groupSeparator: true }), "12,345,678,901,234,567,890");
  assert.equal(formatFittedAmount(large, 0, fits(10)), "~1.235e+19");
  assert.equal(formatFittedAmount(large, 0, fits(9)), "~1.23e+19");
  assert.equal(formatFittedAmount("1200000000000000000", 18, fits(20)), "1.2");
  assert.equal(formatFittedAmount("0", 18, fits(20)), "0");
});
