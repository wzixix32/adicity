import * as adicityWallet from "../wallet";
import { state } from "./state";
import { fetchBalances, loadMoreActivity } from "./dashboard";
import { $ } from "./dom";
import { lockVault, refreshVaultState, unlockVault } from "./session";
import {
  activeNetwork,
  clearUnlockPasswordField,
  errorMessage,
  setButtonBusy,
  setDashboardTab,
  showError,
  showToast,
  showView,
  updateTabActions,
} from "./ui";

export function bindShellEvents() {
  $("btn-toggle-unlock-pw").addEventListener("click", () => {
    // Toggle masking only; the field must remain a text input so browser
    // password managers do not identify it as a login password.
    const inp = $("unlock-password");
    const show = !inp.classList.contains("is-revealed");
    inp.classList.toggle("is-revealed", show);
    $("btn-toggle-unlock-pw").textContent = show ? "Hide" : "Show";
  });

  $("unlock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    showError("unlock-error", "");
    const button = $("btn-unlock-submit");
    const password = $("unlock-password").value;
    clearUnlockPasswordField();
    setButtonBusy(button, true);
    try {
      await unlockVault(password);
      showView("view-dashboard");
      void fetchBalances();
    } catch (err) {
      showError("unlock-error", errorMessage(err) || "Incorrect password");
    } finally {
      setButtonBusy(button, false);
    }
  });

  $("btn-lock-wallet").addEventListener("click", () => void lockVault());

  $("network-switch-cancel").addEventListener("click", () => $("network-switch-dialog").close("cancel"));

  $("btn-refresh-balance").addEventListener("click", () => void fetchBalances());

  $("btn-toggle-network").addEventListener("click", async () => {
    if (!state.unlocked) return;
    const nextNetwork = activeNetwork() === "mainnet" ? "testnet" : "mainnet";
    const button = $("btn-toggle-network");
    setButtonBusy(button, true);
    try {
      await adicityWallet.setNetwork(nextNetwork);
      await refreshVaultState();
      await fetchBalances();
    } catch (err) {
      showToast(errorMessage(err) || "Unable to switch network");
    } finally {
      setButtonBusy(button, false);
    }
  });

  const tabButtons = document.querySelectorAll<HTMLButtonElement>(".tab-btn");
  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => setDashboardTab(btn.dataset.tab));
    btn.addEventListener("keydown", (event) => {
      const tabs = Array.from(tabButtons);
      const currentIndex = tabs.indexOf(btn);
      let nextIndex = -1;
      if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = tabs.length - 1;
      if (nextIndex < 0) return;
      event.preventDefault();
      const next = tabs[nextIndex];
      next.focus();
      setDashboardTab(next.dataset.tab);
    });
  });
  $("btn-load-more-activity").addEventListener("click", () => void loadMoreActivity());
  updateTabActions("assets");
}
