import { formatFittedAmount } from "../balance-format";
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
  let formatted: string;
  try {
    formatted = formatFittedAmount(
      data.raw,
      data.decimals,
      (text) => {
        element.textContent = text;
        return !dashboardBalanceOverflows(element);
      },
      { groupSeparator: true }
    );
  } catch {
    formatted = formatAmount(data.raw, data.decimals);
  }
  element.textContent = formatted;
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
