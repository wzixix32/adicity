import * as adicityMetadata from "../metadata";
import * as adicitySitePermissions from "../site-permissions";
import { tr } from "../i18n";
import * as adicityBns from "../bns";
import * as adicitySip018 from "../sip018";
import { state } from "./state";
import { $ } from "./dom";
import type { Network } from "../wallet";
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") clearRevealedSecrets();
});

export let settingsSecretEpoch = 0;

export let revealedSecretsTimer: number | null = null;

export const REVEALED_SECRET_TTL_MS = 60_000;

/** @param {Array<{ address: string; network: Network }>} accounts */
export async function removeSitePermissionsForAccounts(accounts: Array<{ address: string; network: Network }>) {
  if (!accounts.length) return;
  try {
    await adicitySitePermissions.removeConnectedSitePermissionsForAccounts(accounts);
  } catch {
    // Account removal has already succeeded; the site will be prompted to reconnect if cleanup fails later.
  }
}

export function clearUnlockPasswordField() {
  const input = $("unlock-password");
  if (!input) return;
  input.value = "";
  input.classList.remove("is-revealed");
  const toggle = $("btn-toggle-unlock-pw");
  if (toggle) toggle.textContent = "Show";
}

export function clearAddFormSecrets() {
  state.generatedMnemonic = "";
  for (const id of ["add-wallet-mnemonic", "add-wallet-private-key"]) {
    const field = $(id) as HTMLInputElement;
    if (field) field.value = "";
  }
  clearAddPasswordFields();
  const saved = $("add-saved-mnemonic");
  if (saved) saved.checked = false;
  const savedRow = $("add-saved-mnemonic-row");
  if (savedRow) savedRow.classList.add("hidden");
}

export function clearAddPasswordFields() {
  for (const id of ["add-password", "add-password-confirm"]) {
    const field = $(id) as HTMLInputElement;
    if (field) field.value = "";
  }
}

export function clearPasswordChangeFields() {
  for (const id of ["chg-old-pw", "chg-new-pw"]) {
    const field = $(id) as HTMLInputElement;
    if (field) field.value = "";
  }
}

export function clearRevealedSecrets() {
  if (revealedSecretsTimer !== null) {
    window.clearTimeout(revealedSecretsTimer);
    revealedSecretsTimer = null;
  }
  settingsSecretEpoch += 1;
  const mnemonic = $("revealed-mnemonic-box");
  if (mnemonic) {
    mnemonic.textContent = "";
    mnemonic.classList.add("hidden");
  }
  const pathWrap = $("revealed-path-wrap");
  if (pathWrap) pathWrap.classList.add("hidden");
  const path = $("revealed-path-box");
  if (path) path.textContent = "";
  const privateKey = $("revealed-private-box");
  if (privateKey) {
    privateKey.textContent = "";
    privateKey.classList.add("hidden");
  }
}

export function scheduleRevealedSecretsClear() {
  if (revealedSecretsTimer !== null) window.clearTimeout(revealedSecretsTimer);
  revealedSecretsTimer = window.setTimeout(() => {
    revealedSecretsTimer = null;
    clearRevealedSecrets();
  }, REVEALED_SECRET_TTL_MS);
}

/** @param {unknown} error @returns {string} */
export function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(error);
}

export function clearSettingsSecrets() {
  clearRevealedSecrets();
  for (const id of ["reveal-pw", "reveal-private-pw"]) {
    const field = $(id) as HTMLInputElement;
    if (field) field.value = "";
  }
  clearPasswordChangeFields();
}

export function promptVaultPassword(): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    const dialog = $("vault-password-dialog");
    const input = $("vault-password-input");
    if (!dialog || !input || dialog.open) {
      resolve(null);
      return;
    }
    input.value = "";
    dialog.returnValue = "";
    const onClose = () => {
      dialog.removeEventListener("close", onClose);
      const password = dialog.returnValue === "confirm" ? input.value : null;
      input.value = "";
      resolve(password);
    };
    dialog.addEventListener("close", onClose);
    dialog.showModal();
    input.focus();
  });
}

$("vault-password-cancel")?.addEventListener("click", () => {
  $("vault-password-dialog")?.close("cancel");
});

/** @param {string} viewId */
export function showView(viewId: string) {
  if (viewId === "view-unlock") {
    const passwordDialog = $("vault-password-dialog");
    if (passwordDialog?.open) passwordDialog.close("cancel");
    const networkDialog = $("network-switch-dialog");
    if (networkDialog?.open) networkDialog.close("cancel");
  }
  const backupDialog = $("backup-import-dialog");
  if (backupDialog?.open && viewId !== "view-backup") backupDialog.close("cancel");
  clearUnlockPasswordField();
  if (viewId !== "view-add-wallet") clearAddFormSecrets();
  if (viewId !== "view-settings") clearSettingsSecrets();
  if (viewId !== "view-sip018") clearSip018Result();
  document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
  $(viewId)?.classList.add("active");
  if (!document.querySelector("dialog[open]")) focusActiveView(viewId);
}

/** @param {string} viewId */
export function focusActiveView(viewId: string) {
  const view = $(viewId);
  if (!view) return;
  let target: HTMLElement | null = null;
  if (viewId === "view-unlock") target = $("unlock-password");
  else if (viewId === "view-language") target = view.querySelector("button");
  target?.focus({ preventScroll: true });
}

export function clearSip018Result() {
  const result = $("sip018-result");
  if (!result) return;
  result.classList.add("hidden");
  $("sip018-signature").textContent = "";
  $("sip018-public-key").textContent = "";
}

export function openSip018View() {
  clearSip018Result();
  showError("sip018-error", "");
  $("sip018-name").value = "";
  $("sip018-version").value = "";
  $("sip018-chain-hint").textContent = tr("Chain ID: {chainId}", { chainId: adicitySip018.sip018ChainIdText(activeNetwork()) });
  $("sip018-extra").value = "";
  $("sip018-message").value = "";
  showView("view-sip018");
}

/** @param {string} inputId @param {string} hintId */
export function bindBnsRecipientHint(inputId: string, hintId: string) {
  const input = $(inputId) as HTMLInputElement | null;
  const hint = $(hintId) as HTMLElement | null;
  if (!input || !hint) return;
  let timer = 0;
  let seq = 0;
  const clearHint = () => {
    hint.classList.add("hidden");
    hint.textContent = "";
  };
  const update = async () => {
    const request = ++seq;
    const raw = input.value.trim();
    const account = activeAccount();
    if (!raw || !account) {
      clearHint();
      return;
    }
    if (adicityMetadata.isValidPrincipalOrContract(raw, account.network)) {
      clearHint();
      return;
    }
    if (!adicityBns.parseBnsRecipient(raw)) {
      clearHint();
      return;
    }
    hint.textContent = tr("Resolving BNS name…");
    hint.classList.remove("hidden");
    try {
      const resolved = await adicityBns.resolveRecipient(raw, account.network);
      if (request !== seq || input.value.trim() !== raw || !resolved.bns) return;
      hint.textContent = tr("{name} resolves to {address}", { name: resolved.bns.fqdn, address: resolved.address });
      hint.classList.remove("hidden");
    } catch {
      if (request !== seq || input.value.trim() !== raw) return;
      hint.textContent = tr("Unable to resolve BNS name");
      hint.classList.remove("hidden");
    }
  };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void update(), 350);
  });
  input.addEventListener("blur", () => {
    clearTimeout(timer);
    void update();
  });
}

/** @param {Network} nextNetwork */
export function confirmNetworkSwitch(nextNetwork: Network): Promise<boolean> {
  const dialog = $("network-switch-dialog");
  $("network-switch-message").textContent = tr("This account uses {network}. Switching will change the active network.", {
    network: tr(nextNetwork === "mainnet" ? "Mainnet" : "Testnet"),
  });
  return new Promise<boolean>((resolve) => {
    const onClose = () => {
      dialog.removeEventListener("close", onClose);
      resolve(dialog.returnValue === "confirm");
    };
    dialog.returnValue = "";
    dialog.addEventListener("close", onClose);
    if (!dialog.open) dialog.showModal();
  });
}

export let toastTimer: number | null = null;

/** @param {string} msg */
export function showToast(msg: string) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2000);
}

/** @param {string} elId @param {string} msg */
export function showError(elId: string, msg: string) {
  const el = $(elId);
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

/** @param {HTMLButtonElement | null} button @param {boolean} busy */
export function setButtonBusy(button: HTMLButtonElement | null, busy: boolean) {
  if (!button) return;
  if (busy) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  } else if (button.getAttribute("aria-busy") === "true") {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

/** @param {string} text @param {string} [label] */
export async function copyText(text: string, label: string = "Copied to clipboard") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    showToast("Copy unavailable");
  }
}

export function activePrivateAccount() {
  const vault = state.vault;
  if (!vault?.activePrivateAccountId) return null;
  return (vault.privateAccounts || []).find((account) => account.id === vault.activePrivateAccountId) ?? null;
}

export function activeWallet() {
  if (!state.vault) return null;
  if (activePrivateAccount()) return null;
  const vault = state.vault;
  if (!vault.wallets?.length) return null;
  return vault.wallets.find((w) => w.id === vault.activeWalletId) ?? vault.wallets[0];
}

export function activeNetwork() {
  return activePrivateAccount()?.network ?? activeWallet()?.network ?? "mainnet";
}

/** @returns {"mainnet" | "testnet"} */
export function selectedAddNetwork() {
  return $("add-wallet-network").value === "mainnet" ? "mainnet" : "testnet";
}

export function activeAccount() {
  const privateAccount = activePrivateAccount();
  if (privateAccount) return privateAccount;
  const w = activeWallet();
  if (!w?.accounts?.length) return null;
  const account = w.accounts.find((a) => a.id === w.activeAccountId) ?? w.accounts[0];
  return account ? { ...account, network: w.network } : null;
}

/** @param {string} tab */
export function updateTabActions(tab: string) {
  $("btn-go-add-token")?.classList.toggle("hidden", tab !== "assets");
  $("btn-go-add-collection")?.classList.toggle("hidden", tab !== "nfts");
}

/** @param {string} [tab] */
export function setDashboardTab(tab?: string) {
  const target = tab === "nfts" || tab === "activity" ? tab : "assets";
  const tabButtons = document.querySelectorAll<HTMLButtonElement>(".tab-btn");
  tabButtons.forEach((button) => {
    const selected = button.dataset.tab === target;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  document.querySelectorAll(".tab-pane").forEach((pane) => {
    pane.classList.toggle("active", pane.id === "tab-" + target);
  });
  updateTabActions(target);
}

/** @param {string} titleText @param {string} descText */
export function makeEmptyState(titleText: string, descText: string) {
  const wrap = document.createElement("div");
  wrap.className = "empty-state";
  const title = document.createElement("div");
  title.className = "empty-title";
  title.textContent = titleText;
  const desc = document.createElement("div");
  desc.className = "empty-desc";
  desc.textContent = descText || "";
  wrap.append(title, desc);
  return wrap;
}

// --- Event Wiring ---
/** @param {HTMLButtonElement} button @param {string} label @param {() => any} action */
export function requireInlineConfirm(button: HTMLButtonElement, label: string, action: () => any) {
  if (button.dataset.confirming === "1") {
    clearTimeout(Number(button.dataset.confirmTimer));
    delete button.dataset.confirming;
    delete button.dataset.confirmTimer;
    button.classList.remove("confirming");
    button.textContent = button.dataset.originalLabel || button.textContent;
    setButtonBusy(button, true);
    Promise.resolve()
      .then(action)
      .catch((err) => showToast(err?.message || "Unable to complete action"))
      .finally(() => setButtonBusy(button, false));
    return;
  }
  button.dataset.originalLabel = button.textContent;
  button.dataset.confirming = "1";
  button.textContent = label;
  button.classList.add("confirming");
  const timer = setTimeout(() => {
    if (!button.isConnected || button.dataset.confirming !== "1") return;
    delete button.dataset.confirming;
    delete button.dataset.confirmTimer;
    button.classList.remove("confirming");
    button.textContent = button.dataset.originalLabel || button.textContent;
  }, 4000);
  button.dataset.confirmTimer = String(timer);
}
