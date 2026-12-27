import * as adicityMetadata from "../metadata";
import * as adicityAssetHoldings from "../asset-holdings";
import * as adicitySend from "../send";
import { state } from "./state";
import { storage } from "./storage";
import { activeToken, fetchBalances, refreshTokenDetail } from "./dashboard";
import { TOKENS_KEY, loadTokenStore } from "./data";
import { $ } from "./dom";
import { appendSuggestionRow } from "./events-shared";
import { activeAccount, activeNetwork, errorMessage, requireInlineConfirm, setButtonBusy, showError, showToast, showView } from "./ui";

export function bindAddTokenEvents() {
  let tokenScanSequence = 0;

  async function scanHeldTokens() {
    const sequence = ++tokenScanSequence;
    const list = $("token-scan-list");
    const acct = activeAccount();
    const network = activeNetwork();
    list.textContent = "";
    if (!acct) return;
    try {
      const [holdings, stored] = await Promise.all([
        adicityAssetHoldings.getAddressAssetHoldings(acct.address, network),
        loadTokenStore(),
      ]);
      if (sequence !== tokenScanSequence) return;
      const saved = new Set(stored[network] || []);
      const suggestions = holdings.fungibleTokens.filter(
        (item) => !saved.has(`${item.contract}::${item.assetName}`)
      );
      for (const item of suggestions) {
        appendSuggestionRow(list, {
          contract: item.contract,
          assetName: item.assetName,
          subtitle: item.contract,
          failureKey: "Unable to add token",
          onAdd: () => saveToken(item.contract, item.assetName),
        });
      }
    } catch {
      // Discovery is optional; the manual form remains usable without it.
    }
  }

  // Add token
  $("btn-go-add-token").addEventListener("click", () => {
    $("token-contract-input").value = "";
    $("token-asset-group").classList.add("hidden");
    $("btn-token-submit").textContent = "Add token";
    showError("token-error", "");
    showView("view-add-token");
    void scanHeldTokens();
  });
  $("token-contract-input").addEventListener("input", () => {
    $("token-asset-group").classList.add("hidden");
    $("btn-token-submit").textContent = "Add token";
  });
  $("btn-token-back").addEventListener("click", () => showView("view-dashboard"));
  /** @param {string} contract @param {string} assetName */
  async function saveToken(contract: string, assetName: string) {
    const network = activeNetwork();
    const stored = await loadTokenStore();
    const entry = `${contract}::${assetName}`;
    const entries = stored[network] || [];
    const normalized = entries.filter((item: any) => {
      const [existingContract, existingAsset = ""] = String(item).split("::");
      return !(existingContract === contract && existingAsset === assetName);
    });
    normalized.push(entry);
    stored[network] = normalized;
    await storage.setLocal(TOKENS_KEY, stored);
    $("token-asset-group").classList.add("hidden");
    $("btn-token-submit").textContent = "Add token";
    await fetchBalances();
    showToast("Token added");
    showView("view-dashboard");
  }

  $("btn-token-submit").addEventListener("click", async () => {
    showError("token-error", "");
    const val = $("token-contract-input").value.trim();
    const network = activeNetwork();
    if (!activeAccount()) return;
    if (!adicityMetadata.isValidContractId(val, network)) {
      showError("token-error", "Invalid contract ID");
      return;
    }
    const button = $("btn-token-submit");
    setButtonBusy(button, true);
    let chooseAsset = false;
    try {
      let assetName = "";
      if ($("token-asset-group").classList.contains("hidden")) {
        const names = await adicitySend.resolveAssetNames(val, network);
        if (!names.length) {
          showError("token-error", "No fungible token found in this contract");
          return;
        }
        if (names.length > 1) {
          const select = $("token-asset-select");
          select.textContent = "";
          for (const name of names) {
            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            select.appendChild(option);
          }
          $("token-asset-group").classList.remove("hidden");
          chooseAsset = true;
          showToast("Select a fungible asset");
          return;
        }
        assetName = names[0];
      } else {
        assetName = $("token-asset-select").value;
      }
      if (!assetName) {
        showError("token-error", "Select a fungible asset");
        return;
      }
      await saveToken(val, assetName);
    } catch (err) {
      showError("token-error", errorMessage(err) || "Unable to add token");
    } finally {
      setButtonBusy(button, false);
      if (chooseAsset) button.textContent = "Add selected asset";
    }
  });
}

export function bindTokenDetailEvents() {
  // Token detail
  $("btn-detail-back").addEventListener("click", () => showView("view-dashboard"));
  $("btn-token-refresh").addEventListener("click", () => void refreshTokenDetail());
  $("btn-token-remove").addEventListener("click", () => {
    const token = activeToken(state.detailToken);
    const network = activeNetwork();
    if (!token) return;
    requireInlineConfirm($("btn-token-remove"), "Confirm remove", async () => {
      const stored = await loadTokenStore();
      const entries = stored[network] || [];
      stored[network] = entries.filter((item: any) => {
        const [contract, assetName = ""] = String(item).split("::");
        return !(contract === token.contract && assetName === (token.assetName || ""));
      });
      await storage.setLocal(TOKENS_KEY, stored);
      await adicityMetadata.deleteTokenCaches(token.contract, network);
      await fetchBalances();
      showToast("Token removed");
      showView("view-dashboard");
    });
  });
}
