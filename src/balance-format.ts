type NormalizedAmount = {
  negative: boolean;
  digits: string;
  firstSignificantIndex: number;
  exponent: number;
  significantCount: number;
};

function normalizeAmount(rawAmount: string | bigint, decimals: number): NormalizedAmount | null {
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
    significantCount: digits.slice(firstSignificantIndex).replace(/0+$/, "").length,
  };
}

/** Position of the first significant digit, expressed as a power of ten. */
export function scientificExponent(rawAmount: string | bigint, decimals: number): number | null {
  return normalizeAmount(rawAmount, decimals)?.exponent ?? null;
}

/** Number of significant raw digits after trailing zeros are removed. */
export function maximumSignificantDigits(rawAmount: string | bigint): number {
  return normalizeAmount(rawAmount, 0)?.significantCount ?? 0;
}

type RoundedAmount = {
  negative: boolean;
  digits: string;
  exponent: number;
  approximate: boolean;
};

function roundSignificant(normalized: NormalizedAmount, significantDigits?: number): RoundedAmount {
  const requested =
    significantDigits === undefined || !Number.isFinite(significantDigits) ? normalized.significantCount : Math.trunc(significantDigits);
  const precision = Math.min(normalized.significantCount, Math.max(1, requested));
  let exponent = normalized.exponent;
  const tail = normalized.digits.slice(normalized.firstSignificantIndex);
  let mantissaDigits = tail.slice(0, precision);
  if (tail.length > precision && tail.charCodeAt(precision) >= 0x35) {
    let rounded = (BigInt(mantissaDigits) + 1n).toString();
    if (rounded.length > precision) {
      rounded = rounded.slice(0, precision);
      exponent += 1;
    }
    mantissaDigits = rounded.padStart(precision, "0");
  }
  return {
    negative: normalized.negative,
    digits: mantissaDigits,
    exponent,
    approximate: precision < normalized.significantCount,
  };
}

function displayedDigits(rounded: RoundedAmount): string {
  return rounded.approximate ? rounded.digits : rounded.digits.replace(/0+$/, "");
}

/**
 * Formats an amount in scientific notation using a shared significant-digit budget.
 * Precision defaults to the value's full significant digits. Rounded output is
 * marked with ~ and keeps its padded trailing zeros to show the chosen precision.
 */
export function formatScientificAmount(
  rawAmount: string | bigint,
  decimals: number,
  significantDigits = maximumSignificantDigits(rawAmount)
): string {
  const normalized = normalizeAmount(rawAmount, decimals);
  if (!normalized) return "0";
  const rounded = roundSignificant(normalized, significantDigits);
  const digits = displayedDigits(rounded);
  const mantissa = digits.length > 1 ? digits[0] + "." + digits.slice(1) : digits;
  const exponentText = rounded.exponent >= 0 ? "+" + String(rounded.exponent) : String(rounded.exponent);
  const approximate = rounded.approximate ? "~" : "";
  const sign = rounded.negative ? "-" : "";
  return approximate + sign + mantissa + "e" + exponentText;
}

function plainDecimalParts(digits: string, exponent: number): { whole: string; fraction: string } {
  if (exponent >= 0) {
    if (digits.length <= exponent + 1) {
      return { whole: digits + "0".repeat(exponent + 1 - digits.length), fraction: "" };
    }
    return { whole: digits.slice(0, exponent + 1), fraction: digits.slice(exponent + 1) };
  }
  return { whole: "0", fraction: "0".repeat(-exponent - 1) + digits };
}

/**
 * Formats an amount as a plain decimal using a shared significant-digit budget.
 * Precision defaults to the value's full significant digits. Rounded output is
 * marked with ~ and keeps its padded trailing zeros to show the chosen precision.
 */
export function formatPlainAmount(
  rawAmount: string | bigint,
  decimals: number,
  significantDigits = maximumSignificantDigits(rawAmount),
  options: { groupSeparator?: boolean } = {}
): string {
  const normalized = normalizeAmount(rawAmount, decimals);
  if (!normalized) return "0";
  const rounded = roundSignificant(normalized, significantDigits);
  const parts = plainDecimalParts(displayedDigits(rounded), rounded.exponent);
  const whole = options.groupSeparator ? parts.whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : parts.whole;
  const approximate = rounded.approximate ? "~" : "";
  const sign = rounded.negative ? "-" : "";
  return approximate + sign + whole + (parts.fraction ? "." + parts.fraction : "");
}

const SCIENTIFIC_EXPONENT_THRESHOLD = -6;

/**
 * Formats an amount for a width-constrained balance display. Plain and scientific
 * candidates use the same significant-digit budget; the highest budget with a
 * fitting representation is selected. Reduced precision is marked with ~.
 */
export function formatFittedAmount(
  rawAmount: string | bigint,
  decimals: number,
  fits: (text: string) => boolean,
  options: { groupSeparator?: boolean } = {}
): string {
  const normalized = normalizeAmount(rawAmount, decimals);
  if (!normalized) return "0";
  const preferScientific = normalized.exponent <= SCIENTIFIC_EXPONENT_THRESHOLD;
  for (let precision = normalized.significantCount; precision >= 1; precision -= 1) {
    const plain = () => formatPlainAmount(rawAmount, decimals, precision, options);
    const scientific = () => formatScientificAmount(rawAmount, decimals, precision);
    const attempts = preferScientific ? [scientific, plain] : [plain, scientific];
    for (const attempt of attempts) {
      const text = attempt();
      if (fits(text)) return text;
    }
  }
  const plainFallback = formatPlainAmount(rawAmount, decimals, 1, options);
  const scientificFallback = formatScientificAmount(rawAmount, decimals, 1);
  return scientificFallback.length < plainFallback.length ? scientificFallback : plainFallback;
}
