import * as adicityWallet from "../wallet";
import { SESSION_EXPIRES_KEY } from "../constants";
import { state } from "./state";
import { storage } from "./storage";
import { scheduleImportedAddressCollection } from "./address-book";
import { $ } from "./dom";
import { clearUnlockPasswordField, showError, showView } from "./ui";
import type { Network } from "../wallet";
export let sessionExpiryTimer: number | null = null;

// --- Session & Vault Operations ---
export async function refreshVaultState() {
  state.vault = (await adicityWallet.getVaultView()) ?? null;
  const sess = await storage.getSession([SESSION_EXPIRES_KEY]);
  const expiresAt = sess[SESSION_EXPIRES_KEY];
  state.unlocked = typeof expiresAt === "number" && Date.now() <= expiresAt && Boolean(state.vault);
  scheduleSessionExpiry(expiresAt);
  if (state.unlocked) scheduleImportedAddressCollection();
}

/** @param {string} mnemonic @param {string} password @param {Network} network @param {string} [walletName] */
export async function createVault(mnemonic: string, password: string, network: Network, walletName?: string) {
  await adicityWallet.createVault(mnemonic, password, network, walletName?.trim() || undefined);
  await touchUiSession();
  await refreshVaultState();
}

/** @param {string} password */
export async function unlockVault(password: string) {
  await adicityWallet.unlockVault(password);
  await touchUiSession();
  await refreshVaultState();
}

export async function lockVault() {
  await adicityWallet.lockVault();
  scheduleSessionExpiry(undefined);
  state.unlocked = false;
  state.sendReview = null;
  $("unlock-password").value = "";
  showError("unlock-error", "");
  showView("view-unlock");
}

/** @param {number | undefined} expiresAt */
export function scheduleSessionExpiry(expiresAt: number | undefined) {
  if (sessionExpiryTimer !== null) {
    clearTimeout(sessionExpiryTimer);
    sessionExpiryTimer = null;
  }
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return;
  const delay = expiresAt - Date.now();
  if (delay <= 0) {
    void expireUiSession();
    return;
  }
  sessionExpiryTimer = setTimeout(
    () => {
      sessionExpiryTimer = null;
      void expireUiSession();
    },
    Math.min(delay, 2_147_483_647)
  );
}

export async function expireUiSession() {
  if (!state.unlocked) return;
  state.unlocked = false;
  state.vault = null;
  clearUnlockPasswordField();
  try {
    await adicityWallet.lockVault();
  } catch {
    // The UI must still lock even if clearing the session marker fails.
  }
  showError("unlock-error", "");
  showView("view-unlock");
}

export async function touchUiSession() {
  try {
    const expiresAt = await adicityWallet.touchSession(state.ttlMinutes * 60 * 1000);
    if (typeof expiresAt === "number") scheduleSessionExpiry(expiresAt);
    else await expireUiSession();
  } catch {
    // Session extension failures are handled by the next storage event or timer.
  }
}
