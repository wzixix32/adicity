import { fetchNonce } from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";
import type { Network } from "./wallet";

const PENDING_NONCES_KEY = "adicity.pendingNonces";
const PENDING_NONCE_TTL_MS = 10 * 60 * 1000;
type PendingNonce = { next: string; updatedAt: number };
type PendingNonces = Record<string, PendingNonce>;

let nonceMutex: Promise<void> = Promise.resolve();
function withNonceLock<T>(task: () => Promise<T>): Promise<T> {
  const run = () => {
    const next = nonceMutex.then(task, task);
    nonceMutex = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks) return locks.request("adicity.nonces", run) as Promise<T>;
  return run();
}

async function readPendingNonces(): Promise<PendingNonces> {
  try {
    const stored = (await browser.storage.local.get(PENDING_NONCES_KEY)) as Record<string, unknown>;
    const value = stored[PENDING_NONCES_KEY];
    if (!value || typeof value !== "object") return {};
    const result: PendingNonces = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object") continue;
      const { next, updatedAt } = entry as { next?: unknown; updatedAt?: unknown };
      if (typeof next === "string" && /^\d+$/.test(next) && typeof updatedAt === "number") {
        result[key] = { next, updatedAt };
      }
    }
    return result;
  } catch {
    return {};
  }
}

async function writePendingNonces(state: PendingNonces): Promise<void> {
  await browser.storage.local.set({ [PENDING_NONCES_KEY]: state });
}

export async function withPendingNonce<T>(
  address: string,
  networkName: Network,
  network: StacksNetwork,
  task: (nonce: bigint) => Promise<T>
): Promise<T> {
  return withNonceLock(async () => {
    const now = Date.now();
    const state = await readPendingNonces();
    const key = `${networkName}:${address}`;
    const previous = state[key];
    const previousFresh = Boolean(previous && now - previous.updatedAt < PENDING_NONCE_TTL_MS);
    const chainNonce = BigInt(await fetchNonce({ address, network }));
    let nonce = chainNonce;
    if (previousFresh && previous) {
      const pending = BigInt(previous.next);
      if (pending > nonce) nonce = pending;
    }
    const nextState: PendingNonces = {};
    for (const [entryKey, entry] of Object.entries(state)) {
      if (now - entry.updatedAt < PENDING_NONCE_TTL_MS) nextState[entryKey] = entry;
    }
    nextState[key] = { next: (nonce + 1n).toString(), updatedAt: now };
    await writePendingNonces(nextState);
    try {
      return await task(nonce);
    } catch (error) {
      const current = await readPendingNonces();
      const latest = current[key];
      if (latest && latest.next === (nonce + 1n).toString()) {
        const reverted = { ...current };
        if (previousFresh && previous) reverted[key] = previous;
        else delete reverted[key];
        await writePendingNonces(reverted);
      }
      throw error;
    }
  });
}
