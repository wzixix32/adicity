import * as adicityWallet from "../wallet";
import { identiconDataUri } from "../avatar-hash";
import { displayName, tr } from "../i18n";
import { state } from "./state";
import { shortAddress } from "./format";
import { fetchBalances, renderDashboard } from "./dashboard";
import { $ } from "./dom";
import { refreshVaultState } from "./session";
import {
  activeNetwork,
  activePrivateAccount,
  activeWallet,
  confirmNetworkSwitch,
  errorMessage,
  promptVaultPassword,
  removeSitePermissionsForAccounts,
  requireInlineConfirm,
  setButtonBusy,
  showError,
  showToast,
  showView,
} from "./ui";
// --- Network & Asset Fetching ---
export function importMnemonicIsGenerated() {
  return Boolean(state.generatedMnemonic) && $("add-wallet-mnemonic").value.trim() === state.generatedMnemonic;
}

export function syncGeneratedMnemonicUi() {
  const generated = importMnemonicIsGenerated();
  $("add-saved-mnemonic-row").classList.toggle("hidden", !generated);
  if (!generated) $("add-saved-mnemonic").checked = false;
}

/** @param {string | undefined} mode */
export function setImportMode(mode: string | undefined) {
  state.importMode = mode === "private" ? "private" : "mnemonic";
  const isMnemonic = state.importMode === "mnemonic";
  const secretTypeButtons = document.querySelectorAll<HTMLButtonElement>("#add-secret-type .seg-btn");
  secretTypeButtons.forEach((button) => {
    const selected = button.dataset.secretType === state.importMode;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  $("add-mnemonic-group").classList.toggle("hidden", !isMnemonic);
  $("add-private-group").classList.toggle("hidden", isMnemonic);
  $("add-wallet-name-label").textContent = isMnemonic ? "Wallet name" : "Account name";
  $("add-wallet-network-label").textContent = isMnemonic ? "Wallet network" : "Network";
  $("add-wallet-network-group").classList.remove("hidden");
  $("add-password-group").classList.toggle("hidden", !state.importSetup);
  $("add-wallet-title").textContent = state.importSetup
    ? isMnemonic
      ? "Set up wallet"
      : "Set up account"
    : isMnemonic
      ? "Add wallet"
      : "Import account";
  let submitLabel = isMnemonic ? "Add wallet" : "Import account";
  if (state.importSetup) submitLabel = isMnemonic ? "Create wallet and unlock" : "Import account and unlock";
  $("btn-add-wallet-submit").textContent = submitLabel;
  syncGeneratedMnemonicUi();
}

/** @param {boolean} isSetup @param {"mnemonic" | "private"} [mode] */
export function openAddOrImport(isSetup: boolean, mode: "mnemonic" | "private" = "mnemonic") {
  state.importSetup = Boolean(isSetup);
  state.importMode = mode;
  state.generatedMnemonic = "";
  $("add-wallet-mnemonic").value = "";
  $("add-saved-mnemonic").checked = false;
  $("add-wallet-private-key").value = "";
  $("add-wallet-name").value = "";
  $("add-wallet-network").value = activeNetwork();
  $("add-password").value = "";
  $("add-password-confirm").value = "";
  $("add-restore-backup-row").classList.toggle("hidden", !isSetup);
  showError("add-wallet-error", "");
  setImportMode(mode);
  showView("view-add-wallet");
}

export function openDeriveAccountView() {
  $("add-account-index").value = "0";
  $("add-address-index").value = "0";
  $("add-account-change").value = "0";
  $("add-account-name").value = "";
  updateAddAccountPath();
  showError("add-account-error", "");
  showView("view-add-account");
}

export function addAccountPath() {
  const account = Number($("add-account-index").value);
  const addressIndex = Number($("add-address-index").value);
  const change = Number($("add-account-change").value);
  if (!Number.isInteger(account) || account < 0) throw new Error("Account index must be a non-negative integer");
  if (!Number.isInteger(addressIndex) || addressIndex < 0) throw new Error("Address index must be a non-negative integer");
  if (!Number.isInteger(change) || change < 0 || change > 1) throw new Error("Change index must be 0 or 1");
  return `m/44'/5757'/${account}'/${change}/${addressIndex}`;
}

export function updateAddAccountPath() {
  try {
    $("add-account-path").textContent = addAccountPath();
  } catch {
    $("add-account-path").textContent = "Invalid path";
  }
}

/**
 * @param {HTMLElement} item
 * @param {HTMLElement} content
 * @param {() => void | Promise<void>} onSelect
 * @param {boolean} current
 */
export function appendListSelectButton(item: HTMLElement, content: HTMLElement, onSelect: () => void | Promise<void>, current: boolean) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "list-item-main";
  if (current) button.setAttribute("aria-current", "true");
  button.append(content);
  button.addEventListener("click", () => {
    void onSelect();
  });
  item.append(button);
}

/** @param {HTMLElement} item @param {string} type @param {string} id @param {string} name */
export function appendRenameButton(item: HTMLElement, type: string, id: string, name: string) {
  const button = document.createElement("button");
  button.className = "item-edit";
  button.type = "button";
  button.title = type === "wallet" ? "Rename wallet" : "Rename account";
  button.setAttribute("aria-label", button.title);
  button.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19.5 8.5l-4-4L4 16v4z"/><path d="M14.5 5.5l4 4"/></svg>';
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    openRenameView(type, id, name);
  });
  item.appendChild(button);
}

/** @param {string} type @param {string} id @param {string} name */
export function openRenameView(type: string, id: string, name: string) {
  state.renameTarget = { type, id };
  $("rename-title").textContent = type === "wallet" ? "Rename wallet" : "Rename account";
  $("rename-name").value = name;
  showError("rename-error", "");
  showView("view-rename");
  $("rename-name").focus();
  $("rename-name").select();
}

export async function submitRename() {
  const target = state.renameTarget;
  if (!target) {
    showView("view-accounts");
    return;
  }
  showError("rename-error", "");
  const name = $("rename-name").value.trim();
  const button = $("btn-rename-submit");
  setButtonBusy(button, true);
  try {
    if (target.type === "wallet") await adicityWallet.renameWallet(target.id, name);
    else await adicityWallet.renameAccount(target.id, name);
    await refreshVaultState();
    renderAccountsView();
    renderDashboard();
    state.renameTarget = null;
    showToast(target.type === "wallet" ? "Wallet renamed" : "Account renamed");
    showView("view-accounts");
  } catch (err) {
    showError("rename-error", errorMessage(err) || "Unable to rename");
  } finally {
    setButtonBusy(button, false);
  }
}

export function renderAccountsView() {
  const wallet = activeWallet();
  const activePrivate = activePrivateAccount();
  if (!state.vault) return;
  const vault = state.vault;
  const totalEntities = (vault.wallets?.length ?? 0) + (vault.privateAccounts?.length ?? 0);

  const hasWallets = Boolean(vault.wallets?.length);
  $("wallets-section-head").classList.toggle("hidden", !hasWallets);
  const wList = $("wallets-list");
  wList.classList.toggle("hidden", !hasWallets);
  wList.innerHTML = "";
  for (const w of vault.wallets || []) {
    const isActive = wallet?.id === w.id;
    const item = document.createElement("div");
    item.className = `list-item${isActive ? " active" : ""}`;
    const left = document.createElement("div");
    left.className = "token-left";
    const img = document.createElement("img");
    img.className = "avatar-sm";
    img.width = 30;
    img.height = 30;
    img.alt = "";
    img.src = identiconDataUri(w.accounts[0]?.address ?? w.id, "circle", 30);
    const meta = document.createElement("div");
    meta.className = "token-meta";
    const nm = document.createElement("div");
    nm.className = "token-name";
    nm.textContent = displayName(w.name);
    const sb = document.createElement("div");
    sb.className = "token-sub";
    sb.textContent = tr("Wallet · {network} · {count} account(s)", {
      network: w.network === "mainnet" ? tr("Mainnet") : tr("Testnet"),
      count: w.accounts.length,
    });
    meta.append(nm, sb);
    left.append(img, meta);
    appendListSelectButton(
      item,
      left,
      async () => {
        try {
          if (w.network !== activeNetwork()) {
            const confirmed = await confirmNetworkSwitch(w.network);
            if (!confirmed) return;
          }
          await adicityWallet.selectWallet(w.id);
          await refreshVaultState();
          renderAccountsView();
          void fetchBalances();
        } catch (err) {
          showToast(errorMessage(err) || "Unable to switch wallet");
        }
      },
      isActive
    );
    appendRenameButton(item, "wallet", w.id, w.name);
    if (totalEntities > 1) {
      const remove = document.createElement("button");
      remove.className = "item-delete";
      remove.type = "button";
      remove.title = "Remove wallet";
      remove.setAttribute("aria-label", remove.title);
      remove.textContent = "×";
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        requireInlineConfirm(remove, "Confirm", async () => {
          const password = await promptVaultPassword();
          if (password === null) return;
          try {
            await adicityWallet.removeWallet(w.id, password);
            await removeSitePermissionsForAccounts((w.accounts || []).map((account) => ({ address: account.address, network: w.network })));
            await refreshVaultState();
            renderAccountsView();
            renderDashboard();
            await fetchBalances();
            showToast("Wallet removed");
          } catch (err) {
            showToast(errorMessage(err) || "Unable to remove wallet");
          }
        });
      });
      item.appendChild(remove);
    }
    wList.appendChild(item);
  }

  const accountsHead = $("accounts-section-head");
  const aList = $("accounts-list");
  accountsHead.classList.toggle("hidden", !wallet);
  aList.classList.toggle("hidden", !wallet);
  aList.innerHTML = "";
  if (wallet) {
    $("accounts-section-heading").textContent = tr("Accounts in {wallet}", { wallet: displayName(wallet.name) });
    if (!wallet.accounts.length) {
      aList.className = "empty-state";
      const title = document.createElement("div");
      title.className = "empty-title";
      title.textContent = "No accounts yet";
      const desc = document.createElement("div");
      desc.className = "empty-desc";
      desc.textContent = "Derive an account to get started.";
      aList.append(title, desc);
    } else {
      aList.className = "item-list";
      for (const acc of wallet.accounts) {
        const isActive = acc.id === wallet.activeAccountId;
        const item = document.createElement("div");
        item.className = `list-item${isActive ? " active" : ""}`;
        const left = document.createElement("div");
        left.className = "token-left";
        const img = document.createElement("img");
        img.className = "avatar-sm";
        img.width = 30;
        img.height = 30;
        img.alt = "";
        img.src = identiconDataUri(acc.address, "circle", 30);
        const meta = document.createElement("div");
        meta.className = "token-meta";
        const nm = document.createElement("div");
        nm.className = "token-name";
        nm.textContent = displayName(acc.name);
        const sb = document.createElement("div");
        sb.className = "token-sub";
        sb.textContent = shortAddress(acc.address);
        sb.title = acc.address;
        meta.append(nm, sb);
        left.append(img, meta);
        appendListSelectButton(
          item,
          left,
          async () => {
            try {
              if (wallet.network !== activeNetwork()) {
                const confirmed = await confirmNetworkSwitch(wallet.network);
                if (!confirmed) return;
              }
              await adicityWallet.selectAccount(acc.id);
              await refreshVaultState();
              showView("view-dashboard");
              void fetchBalances();
            } catch (err) {
              showToast(errorMessage(err) || "Unable to switch account");
            }
          },
          isActive
        );
        appendRenameButton(item, "account", acc.id, acc.name);
        const remove = document.createElement("button");
        remove.className = "item-delete";
        remove.type = "button";
        remove.title = "Remove account";
        remove.setAttribute("aria-label", remove.title);
        remove.textContent = "×";
        remove.addEventListener("click", (event) => {
          event.stopPropagation();
          requireInlineConfirm(remove, "Confirm", async () => {
            const password = await promptVaultPassword();
            if (password === null) return;
            try {
              await adicityWallet.removeAccount(acc.id, password);
              await removeSitePermissionsForAccounts([{ address: acc.address, network: wallet.network }]);
              await refreshVaultState();
              renderAccountsView();
              renderDashboard();
              await fetchBalances();
              showToast("Account removed");
            } catch (err) {
              showToast(errorMessage(err) || "Unable to remove account");
            }
          });
        });
        item.appendChild(remove);
        aList.appendChild(item);
      }
    }
  }

  const hasPrivateAccounts = Boolean(vault.privateAccounts?.length);
  $("private-accounts-section-head").classList.toggle("hidden", !hasPrivateAccounts);
  const pList = $("private-accounts-list");
  pList.classList.toggle("hidden", !hasPrivateAccounts);
  pList.innerHTML = "";
  for (const account of vault.privateAccounts || []) {
    const isActive = activePrivate?.id === account.id;
    const item = document.createElement("div");
    item.className = `list-item${isActive ? " active" : ""}`;
    const left = document.createElement("div");
    left.className = "token-left";
    const img = document.createElement("img");
    img.className = "avatar-sm";
    img.width = 30;
    img.height = 30;
    img.alt = "";
    img.src = identiconDataUri(account.address, "circle", 30);
    const meta = document.createElement("div");
    meta.className = "token-meta";
    const nm = document.createElement("div");
    nm.className = "token-name";
    nm.textContent = displayName(account.name);
    const sb = document.createElement("div");
    sb.className = "token-sub";
    sb.textContent = `${shortAddress(account.address)} · ${tr(account.network === "mainnet" ? "Mainnet" : "Testnet")}`;
    sb.title = account.address;
    meta.append(nm, sb);
    left.append(img, meta);
    appendListSelectButton(
      item,
      left,
      async () => {
        try {
          if (account.network !== activeNetwork()) {
            const confirmed = await confirmNetworkSwitch(account.network);
            if (!confirmed) return;
          }
          await adicityWallet.selectAccount(account.id);
          await refreshVaultState();
          showView("view-dashboard");
          void fetchBalances();
        } catch (err) {
          showToast(errorMessage(err) || "Unable to switch account");
        }
      },
      isActive
    );
    appendRenameButton(item, "account", account.id, account.name);
    if (totalEntities > 1) {
      const remove = document.createElement("button");
      remove.className = "item-delete";
      remove.type = "button";
      remove.title = "Remove account";
      remove.setAttribute("aria-label", remove.title);
      remove.textContent = "×";
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        requireInlineConfirm(remove, "Confirm", async () => {
          const password = await promptVaultPassword();
          if (password === null) return;
          try {
            await adicityWallet.removeAccount(account.id, password);
            await removeSitePermissionsForAccounts([{ address: account.address, network: account.network }]);
            await refreshVaultState();
            renderAccountsView();
            renderDashboard();
            await fetchBalances();
            showToast("Account removed");
          } catch (err) {
            showToast(errorMessage(err) || "Unable to remove account");
          }
        });
      });
      item.appendChild(remove);
    }
    pList.appendChild(item);
  }
}
