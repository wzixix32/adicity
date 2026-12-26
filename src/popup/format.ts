import { formatScientificAmount, maximumSignificantDigits, scientificExponent } from "../balance-format";
import { formatTokenAmount } from "../metadata";

export function shortAddress(addr: string): string {
  if (!addr || addr.length < 12) return addr || "";
  return `${addr.slice(0, 6)}...${addr.slice(-5)}`;
}

export function formatAmount(raw: string | bigint, decimals = 6): string {
  try {
    return formatTokenAmount(raw, decimals, { groupSeparator: true });
  } catch {
    return "0";
  }
}

// Balances whose first significant digit is at or below 10^-6 use scientific
// notation even when the ordinary decimal form fits.
const DASHBOARD_SCIENTIFIC_EXPONENT = -6;

const dashboardBalanceData = new WeakMap<HTMLElement, { raw: string; decimals: number }>();
const observedDashboardBalances = new Set<HTMLElement>();
const dashboardBalanceObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    if (entry.target instanceof HTMLElement) updateDashboardBalance(entry.target);
  }
});

function dashboardBalanceOverflows(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth;
}

function updateDashboardBalance(element: HTMLElement): void {
  const data = dashboardBalanceData.get(element);
  if (!data || !element.isConnected || element.clientWidth === 0) return;
  element.textContent = formatAmount(data.raw, data.decimals);
  let exponent: number | null = null;
  try {
    exponent = scientificExponent(data.raw, data.decimals);
  } catch {
    exponent = null;
  }
  const lowSignificantDigit = exponent !== null && exponent <= DASHBOARD_SCIENTIFIC_EXPONENT;
  if (!lowSignificantDigit && !dashboardBalanceOverflows(element)) return;
  let precision = 1;
  try {
    precision = Math.max(1, maximumSignificantDigits(data.raw));
  } catch {
    precision = 1;
  }
  // Use as many significant digits as fit; only the raw maximum is exact.
  for (let significantDigits = precision; significantDigits >= 1; significantDigits -= 1) {
    let formatted: string;
    try {
      formatted = formatScientificAmount(data.raw, data.decimals, significantDigits, significantDigits < precision);
    } catch {
      break;
    }
    element.textContent = formatted;
    if (!dashboardBalanceOverflows(element)) return;
  }
}

export function trackDashboardBalance(element: HTMLElement, raw: string, decimals: number): void {
  dashboardBalanceData.set(element, { raw, decimals });
  if (!observedDashboardBalances.has(element)) {
    observedDashboardBalances.add(element);
    dashboardBalanceObserver.observe(element);
  }
  updateDashboardBalance(element);
}

export function untrackDashboardBalance(element: HTMLElement): void {
  dashboardBalanceData.delete(element);
  if (observedDashboardBalances.delete(element)) dashboardBalanceObserver.unobserve(element);
}

export function pruneDashboardBalances(): void {
  for (const element of [...observedDashboardBalances]) {
    if (element.isConnected) continue;
    observedDashboardBalances.delete(element);
    dashboardBalanceData.delete(element);
    dashboardBalanceObserver.unobserve(element);
  }
}
