import { init, SDK, getSessionProxy, defaultVfs, type Simnet } from "@stacks/clarinet-sdk-browser";
import { SDKOptions } from "@stacks/clarinet-sdk-wasm-browser";
import { cvToString, deserializeCV } from "@stacks/transactions";
import { loadClarityCache, type ClarityVfsCache } from "./clarity-cache";
import type {
  ClaritySimulationField,
  ClaritySimulationMessage,
  ClaritySimulationRequest,
  ClaritySimulationResult,
} from "./clarity-simulation";

type WorkerScope = {
  window?: unknown;
  vfs?: unknown;
  postMessage: (message: ClaritySimulationMessage) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<ClaritySimulationMessage>) => void) => void;
};

const scope = globalThis as unknown as WorkerScope;
scope.window = globalThis;

const MAX_TEXT = 4000;
const MAX_EVENT_LINES = 20;
const MAX_EVENT_LINE = 1200;

function clip(text: string, max = MAX_TEXT): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message || String(error);
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
    try {
      const json = JSON.stringify(error);
      if (json && json !== "{}") return clip(json, 1000);
    } catch {
      // Fall through to String below.
    }
  }
  return String(error);
}

function simulationErrorText(error: unknown): string {
  const text = errorText(error);
  const marker = "Post-condition check failure";
  const index = text.indexOf(marker);
  return clip(index >= 0 ? text.slice(index) : text, 1200);
}

function clarityValueText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return cvToString(value as Parameters<typeof cvToString>[0], "hex");
  } catch {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
}

function eventText(event: unknown): string {
  const item = event && typeof event === "object" ? event as { event?: unknown; data?: Record<string, unknown> } : {};
  const name = typeof item.event === "string" ? item.event : "event";
  const data = item.data || {};
  const address = (key: string) => String(data[key] ?? "");
  if (name === "print_event") {
    const value = data.value ?? data.raw_value;
    return `Print: ${clarityValueText(value)}`;
  }
  if (name === "ft_transfer_event") {
    return `Token transfer: ${address("amount")} ${address("asset_identifier")} from ${address("sender")} to ${address("recipient")}`;
  }
  if (name === "ft_mint_event") {
    return `Token mint: ${address("amount")} ${address("asset_identifier")} to ${address("recipient")}`;
  }
  if (name === "ft_burn_event") {
    return `Token burn: ${address("amount")} ${address("asset_identifier")} from ${address("sender")}`;
  }
  if (name === "nft_transfer_event") {
    return `Collectible transfer: ${address("asset_identifier")} #${address("value")} from ${address("sender")} to ${address("recipient")}`;
  }
  if (name === "nft_mint_event") {
    return `Collectible mint: ${address("asset_identifier")} #${address("value")} to ${address("recipient")}`;
  }
  if (name === "nft_burn_event") {
    return `Collectible burn: ${address("asset_identifier")} #${address("value")} from ${address("sender")}`;
  }
  if (name === "stx_transfer_event") {
    return `STX transfer: ${address("amount")} uSTX from ${address("sender")} to ${address("recipient")}`;
  }
  if (name === "stx_mint_event") {
    return `STX mint: ${address("amount")} uSTX to ${address("recipient")}`;
  }
  if (name === "stx_burn_event") {
    return `STX burn: ${address("amount")} uSTX from ${address("sender")}`;
  }
  if (name === "smart_contract_event") {
    return `Contract event: ${clarityValueText(data.value ?? data.raw_value)}`;
  }
  let detail = "";
  try {
    detail = JSON.stringify(data);
  } catch {
    detail = "";
  }
  return detail && detail !== "{}" ? `${name}: ${detail}` : name;
}

function eventLines(events: unknown[]): string[] {
  const lines = events.slice(0, MAX_EVENT_LINES).map((event) => clip(eventText(event), MAX_EVENT_LINE));
  if (events.length > MAX_EVENT_LINES) lines.push(`… ${events.length - MAX_EVENT_LINES} more`);
  return lines;
}

function executionCostText(costs: unknown): string {
  if (!costs || typeof costs !== "object") return "";
  const total = (costs as { total?: Record<string, unknown> }).total;
  if (!total) return "";
  const read = Number(total.readLength);
  const write = Number(total.writeLength);
  const runtime = Number(total.runtime);
  if (![read, write, runtime].every(Number.isFinite)) return "";
  return `Runtime ${runtime.toLocaleString("en-US")} · Read ${read.toLocaleString("en-US")} B · Write ${write.toLocaleString("en-US")} B`;
}

function formatExecution(result: { result: unknown; events?: unknown[]; costs?: unknown }): ClaritySimulationResult {
  const resultValue = result.result as { type?: unknown } | null;
  const resultText = clarityValueText(result.result);
  const wouldRevert = Boolean(resultValue && typeof resultValue === "object" && resultValue.type === "err") || /^\(err[\s)]/.test(resultText);
  const fields: ClaritySimulationField[] = [
    { label: "Result", value: clip(resultText), mono: true, multiline: true },
  ];
  const events = Array.isArray(result.events) ? result.events : [];
  if (events.length) fields.push({ label: "Events", value: clip(eventLines(events).join("\n"), 6000), multiline: true });
  const costText = executionCostText(result.costs);
  if (costText) fields.push({ label: "Execution cost", value: costText });
  return { fields, warnings: wouldRevert ? ["Transaction would revert."] : [] };
}

async function simulate(request: ClaritySimulationRequest): Promise<ClaritySimulationResult> {
  if (!request || request.kind !== "call") throw new Error("Unsupported simulation request");
  const [initOutcome, cacheOutcome] = await Promise.allSettled([
    init(),
    loadClarityCache(request.network, request.apiUrl),
  ]);
  if (initOutcome.status === "rejected") throw initOutcome.reason;
  let cache: ClarityVfsCache | undefined;
  if (cacheOutcome.status === "fulfilled") cache = cacheOutcome.value;
  const vfs = cache ? cache.vfs : defaultVfs;
  scope.vfs = vfs;
  try {
    const simnet = new Proxy(new SDK(vfs, new SDKOptions(true, false)), getSessionProxy()) as unknown as Simnet;
    await simnet.initEmptySession({
      enabled: true,
      api_url: request.apiUrl,
      use_mainnet_wallets: request.network === "mainnet",
    });
    const args = request.functionArgs.map((value) => deserializeCV(value));
    const result = simnet.callPublicFn(
      request.contract,
      request.functionName,
      args,
      request.sender,
      { postConditions: request.postConditions, postConditionMode: request.postConditionMode },
    );
    return formatExecution(result);
  } finally {
    if (cache) {
      try {
        await cache.flush();
      } catch {
        // The cache is best-effort; a cache failure must not hide the simulation result.
      }
    }
  }
}

scope.addEventListener("message", (event) => {
  const message = event.data;
  if (!message || message.type !== "simulate") return;
  void (async () => {
    try {
      const result = await simulate(message.request);
      scope.postMessage({ type: "result", id: message.id, result });
    } catch (error) {
      scope.postMessage({ type: "error", id: message.id, error: simulationErrorText(error) });
    }
  })();
});
