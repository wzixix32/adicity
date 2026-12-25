function normalizeAmount(rawAmount: string | bigint, decimals: number) {
  const value = typeof rawAmount === "bigint" ? rawAmount : BigInt(rawAmount || "0");
  if (value === 0n) return null;
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString();
  const firstSignificantIndex = digits.search(/[1-9]/);
  if (firstSignificantIndex < 0) return null;
  const safeDecimals = Number.isInteger(decimals) && decimals > 0 ? decimals : 0;
  return {
    negative,
    digits,
    firstSignificantIndex,
    exponent: digits.length - firstSignificantIndex - 1 - safeDecimals,
  };
}

/** Position of the first significant digit, expressed as a power of ten. */
export function scientificExponent(rawAmount: string | bigint, decimals: number): number | null {
  return normalizeAmount(rawAmount, decimals)?.exponent ?? null;
}

/** Number of significant raw digits after trailing zeros are removed. */
export function maximumSignificantDigits(rawAmount: string | bigint): number {
  const normalized = normalizeAmount(rawAmount, 0);
  if (!normalized) return 0;
  return normalized.digits.slice(normalized.firstSignificantIndex).replace(/0+$/, "").length;
}

/**
 * Formats a nonzero amount in scientific notation.
 * @param rawAmount Amount in base units, as an integer string or bigint.
 * @param decimals Number of decimal places.
 * @param significantDigits Maximum significant digits in the mantissa.
 * @param approximate Prefix with ~ when the caller has reduced precision.
 */
export function formatScientificAmount(
  rawAmount: string | bigint,
  decimals: number,
  significantDigits = 5,
  approximate = true
): string {
  const normalized = normalizeAmount(rawAmount, decimals);
  if (!normalized) return "0";
  const { negative, digits, firstSignificantIndex } = normalized;
  let exponent = normalized.exponent;
  const precision = Number.isFinite(significantDigits) ? Math.max(1, Math.trunc(significantDigits)) : 5;
  const tail = digits.slice(firstSignificantIndex);
  let mantissaDigits = tail.slice(0, precision);
  if (tail.length > precision && tail.charCodeAt(precision) >= 0x35) {
    let rounded = (BigInt(mantissaDigits) + 1n).toString();
    if (rounded.length > precision) {
      rounded = rounded.slice(0, precision);
      exponent += 1;
    }
    mantissaDigits = rounded.padStart(precision, "0");
  }
  const trimmed = mantissaDigits.replace(/0+$/, "");
  const mantissa = trimmed.length > 1 ? `${trimmed[0]}.${trimmed.slice(1)}` : trimmed;
  const exponentText = exponent >= 0 ? `+${exponent}` : String(exponent);
  const sign = negative ? "-" : "";
  return `${approximate ? `~${sign}` : sign}${mantissa}e${exponentText}`;
}
