import * as adicityWallet from "../wallet";
import { MIN_PASSWORD_BITS, meetsPasswordBitFloor } from "../password-bits";
import { tr } from "../i18n";
import { state } from "./state";
import {
  addAccountPath,
  importMnemonicIsGenerated,
  openAddOrImport,
  openDeriveAccountView,
  renderAccountsView,
  setImportMode,
  submitRename,
  syncGeneratedMnemonicUi,
  updateAddAccountPath,
} from "./accounts";
import { fetchBalances, renderDashboard } from "./dashboard";
import { $ } from "./dom";
import { createVault, refreshVaultState, touchUiSession } from "./session";
import {
  clearAddPasswordFields,
  copyText,
  errorMessage,
  promptVaultPassword,
  selectedAddNetwork,
  setButtonBusy,
  showError,
  showToast,
  showView,
} from "./ui";

export function bindAccountEvents() {
  // Accounts Drawer
  $("btn-open-accounts").addEventListener("click", () => {
    renderAccountsView();
    showView("view-accounts");
  });
  $("btn-accounts-back").addEventListener("click", () => showView("view-dashboard"));
  $("btn-rename-back").addEventListener("click", () => {
    state.renameTarget = null;
    renderAccountsView();
    showView("view-accounts");
  });
  $("btn-rename-submit").addEventListener("click", () => void submitRename());
  $("rename-name").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void submitRename();
    }
  });
  $("btn-add-derived-account").addEventListener("click", openDeriveAccountView);
  $("btn-dashboard-derive").addEventListener("click", openDeriveAccountView);
  $("btn-add-account-back").addEventListener("click", () => {
    renderAccountsView();
    showView("view-accounts");
  });
  for (const id of ["add-account-index", "add-address-index", "add-account-change"]) {
    $(id).addEventListener("input", updateAddAccountPath);
  }
  $("btn-add-account-submit").addEventListener("click", async () => {
    showError("add-account-error", "");
    const password = await promptVaultPassword();
    if (password === null) return;
    const button = $("btn-add-account-submit");
    setButtonBusy(button, true);
    try {
      const path = addAccountPath();
      await adicityWallet.addDerivedAccount(path, $("add-account-name").value, password);
      await refreshVaultState();
      renderAccountsView();
      renderDashboard();
      showToast("Account derived");
      showView("view-accounts");
      void fetchBalances();
    } catch (err) {
      showError("add-account-error", errorMessage(err) || "Unable to derive account");
    } finally {
      setButtonBusy(button, false);
    }
  });

  // Shared Add / Import flow
  $("btn-open-add").addEventListener("click", () => openAddOrImport(false, "mnemonic"));
  const secretTypeButtons = document.querySelectorAll<HTMLButtonElement>("#add-secret-type .seg-btn");
  secretTypeButtons.forEach((button) => {
    button.addEventListener("click", () => setImportMode(button.dataset.secretType));
  });
  $("btn-generate-mnemonic").addEventListener("click", () => {
    const phrase = adicityWallet.newMnemonic();
    $("add-wallet-mnemonic").value = phrase;
    state.generatedMnemonic = phrase;
    $("add-saved-mnemonic").checked = false;
    setImportMode("mnemonic");
  });
  $("add-wallet-mnemonic").addEventListener("input", syncGeneratedMnemonicUi);
  $("btn-copy-add-mnemonic").addEventListener("click", () => copyText($("add-wallet-mnemonic").value.trim(), "Phrase copied"));
  $("btn-add-wallet-back").addEventListener("click", () => {
    if (state.importSetup) {
      showView("view-language");
    } else {
      renderAccountsView();
      showView("view-accounts");
    }
  });
  $("btn-add-wallet-submit").addEventListener("click", async () => {
    showError("add-wallet-error", "");
    const isMnemonic = state.importMode === "mnemonic";
    const password = $("add-password").value;
    const passwordConfirm = $("add-password-confirm").value;
    clearAddPasswordFields();
    const phrase = isMnemonic ? $("add-wallet-mnemonic").value.trim() : $("add-wallet-private-key").value.trim();
    if (!phrase) {
      showError("add-wallet-error", isMnemonic ? "Enter a recovery phrase" : "Enter a private key");
      return;
    }
    const createsWallet = isMnemonic && importMnemonicIsGenerated();
    if (createsWallet && !$("add-saved-mnemonic").checked) {
      showError("add-wallet-error", "Please confirm you backed up your recovery phrase");
      return;
    }
    if (state.importSetup) {
      if (password !== passwordConfirm) {
        showError("add-wallet-error", "Passwords do not match");
        return;
      }
      if (!meetsPasswordBitFloor(password)) {
        showError("add-wallet-error", tr("Password must be at least {n} bits when encoded as UTF-8", { n: MIN_PASSWORD_BITS }));
        return;
      }
    }
    let vaultPassword = password;
    if (!state.importSetup) {
      const prompted = await promptVaultPassword();
      if (prompted === null) return;
      vaultPassword = prompted;
    }
    const button = $("btn-add-wallet-submit");
    setButtonBusy(button, true);
    try {
      if (state.importSetup) {
        if (isMnemonic) {
          await createVault(phrase, password, selectedAddNetwork(), $("add-wallet-name").value);
        } else {
          await adicityWallet.createVaultFromPrivateKey(phrase, password, selectedAddNetwork(), $("add-wallet-name").value);
          await touchUiSession();
          await refreshVaultState();
        }
        renderDashboard();
        void fetchBalances();
        showToast(isMnemonic ? "Wallet created" : "Account imported");
        showView("view-dashboard");
      } else {
        if (isMnemonic) {
          await adicityWallet.addWallet(phrase, selectedAddNetwork(), $("add-wallet-name").value, vaultPassword);
        } else {
          await adicityWallet.importPrivateAccount(phrase, selectedAddNetwork(), $("add-wallet-name").value, vaultPassword);
        }
        await refreshVaultState();
        renderAccountsView();
        renderDashboard();
        await fetchBalances();
        showToast(isMnemonic ? (createsWallet ? "Wallet created" : "Wallet imported") : "Account imported");
        showView("view-accounts");
      }
    } catch (err) {
      showError("add-wallet-error", errorMessage(err) || "Unable to complete action");
    } finally {
      setButtonBusy(button, false);
    }
  });
}
