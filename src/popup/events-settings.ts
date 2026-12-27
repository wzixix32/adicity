import * as adicityWallet from "../wallet";
import * as adicityMetadata from "../metadata";
import * as adicityRpc from "../rpc";
import * as adicityGateways from "../gateways";
import * as adicityClarityCache from "../clarity-cache";
import * as adicityImageStore from "../image-store";
import * as adicitySitePermissions from "../site-permissions";
import { AUTOLOCK_KEY } from "../constants";
import { MIN_PASSWORD_BITS, meetsPasswordBitFloor } from "../password-bits";
import { identiconDataUri } from "../avatar-hash";
import { tr } from "../i18n";
import * as adicitySip018 from "../sip018";
import { state } from "./state";
import { storage } from "./storage";
import { shortAddress } from "./format";
import { openAddressBookView, renderAddressBookView, resetAddressBookForm, submitAddressBookEntry } from "./address-book";
import { fetchBalances } from "./dashboard";
import { $ } from "./dom";
import { clearImageCache } from "./images";
import { refreshVaultState, touchUiSession } from "./session";
import {
  activeAccount,
  activePrivateAccount,
  activeWallet,
  clearPasswordChangeFields,
  clearSettingsSecrets,
  clearSip018Result,
  copyText,
  errorMessage,
  openSip018View,
  promptVaultPassword,
  requireInlineConfirm,
  scheduleRevealedSecretsClear,
  setButtonBusy,
  settingsSecretEpoch,
  showError,
  showToast,
  showView,
} from "./ui";

export function bindSettingsEvents() {
  // Settings
  $("btn-open-settings").addEventListener("click", () => {
    const privateAccount = activePrivateAccount();
    const wallet = activeWallet();
    $("mnemonic-reveal-card").classList.toggle("hidden", !wallet);
    $("private-reveal-card").classList.toggle("hidden", !privateAccount);
    showError("settings-error", "");
    clearSettingsSecrets();
    $("rpc-mainnet").value = state.rpcConfig.mainnet;
    $("rpc-testnet").value = state.rpcConfig.testnet;
    $("gateway-ipfs").value = state.gatewayConfig.ipfs;
    $("gateway-arweave").value = state.gatewayConfig.arweave;
    void updateContractCacheStats();
    void updateMetadataCacheStats();
    void updateImageCacheStats();
    showView("view-settings");
  });
  $("btn-settings-back").addEventListener("click", () => showView("view-dashboard"));
  $("btn-open-connected-sites").addEventListener("click", () => {
    showError("connected-sites-error", "");
    void renderConnectedSites();
    showView("view-connected-sites");
  });
  $("btn-connected-sites-back").addEventListener("click", () => showView("view-settings"));
  $("btn-open-address-book").addEventListener("click", openAddressBookView);
  $("btn-open-sip018").addEventListener("click", openSip018View);
  $("btn-sip018-back").addEventListener("click", () => showView("view-settings"));
  $("btn-sip018-copy-signature").addEventListener("click", () => {
    const signature = $("sip018-signature").textContent || "";
    if (signature) void copyText(signature, tr("Signature copied"));
  });
  $("btn-sip018-copy-public-key").addEventListener("click", () => {
    const publicKey = $("sip018-public-key").textContent || "";
    if (publicKey) void copyText(publicKey, tr("Public key copied"));
  });
  $("btn-sip018-sign").addEventListener("click", async () => {
    showError("sip018-error", "");
    clearSip018Result();
    const button = $("btn-sip018-sign");
    const password = await promptVaultPassword();
    if (password === null) return;
    setButtonBusy(button, true);
    try {
      const account = activeAccount();
      const result = await adicitySip018.signSip018Input(password, {
        name: $("sip018-name").value,
        version: $("sip018-version").value,
        additionalFields: $("sip018-extra").value,
        message: $("sip018-message").value,
      });
      const current = activeAccount();
      if (!account || !current || result.address !== account.address || result.network !== account.network) {
        throw new Error("Account or network changed");
      }
      if (!$("view-sip018").classList.contains("active")) return;
      $("sip018-signature").textContent = result.signature;
      $("sip018-public-key").textContent = result.publicKey;
      $("sip018-result").classList.remove("hidden");
    } catch (err) {
      showError("sip018-error", errorMessage(err) || "Unable to sign");
    } finally {
      setButtonBusy(button, false);
    }
  });
  $("btn-address-book-back").addEventListener("click", () => showView("view-settings"));
  $("btn-address-book-save").addEventListener("click", () => void submitAddressBookEntry());
  $("btn-address-book-cancel").addEventListener("click", () => {
    resetAddressBookForm();
    renderAddressBookView();
  });
  const autolockSelect = $("settings-autolock");
  autolockSelect.addEventListener("change", () => {
    state.ttlMinutes = Number(autolockSelect.value) || 15;
    void storage.setLocal(AUTOLOCK_KEY, state.ttlMinutes);
    if (state.unlocked) void touchUiSession();
    showToast(tr("Auto-lock set to {n} min", { n: state.ttlMinutes }));
  });

  async function renderConnectedSites() {
    const list = $("connected-sites-list");
    if (!list) return;
    list.textContent = "";
    const sites = await adicitySitePermissions.listConnectedSitePermissions();
    if (!sites.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No connected sites";
      list.append(empty);
      return;
    }
    for (const site of sites) {
      const row = document.createElement("div");
      row.className = "list-item";
      const left = document.createElement("div");
      left.className = "token-left";
      const img = document.createElement("img");
      img.className = "avatar-sm";
      img.width = 30;
      img.height = 30;
      img.alt = "";
      img.src = identiconDataUri(site.address, "circle", 30);
      const meta = document.createElement("div");
      meta.className = "token-meta";
      const label = document.createElement("div");
      label.className = "token-name mono";
      label.textContent = site.origin;
      label.title = site.origin;
      const sub = document.createElement("div");
      sub.className = "token-sub";
      sub.textContent = `${shortAddress(site.address)} · ${tr(site.network === "mainnet" ? "Mainnet" : "Testnet")}`;
      sub.title = site.address;
      meta.append(label, sub);
      left.append(img, meta);
      const disconnect = document.createElement("button");
      disconnect.type = "button";
      disconnect.className = "item-delete";
      disconnect.title = "Disconnect";
      disconnect.setAttribute("aria-label", disconnect.title);
      disconnect.textContent = "×";
      disconnect.addEventListener("click", () => {
        requireInlineConfirm(disconnect, "Confirm", async () => {
          try {
            await adicitySitePermissions.removeConnectedSitePermission(site.origin, site.address, site.network);
            showToast("Site disconnected");
            await renderConnectedSites();
          } catch (err) {
            showError("connected-sites-error", errorMessage(err) || "Unable to disconnect site");
          }
        });
      });
      row.append(left, disconnect);
      list.append(row);
    }
  }

  /** @param {number} bytes */
  function formatCacheSize(bytes: number) {
    if (!bytes) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function updateContractCacheStats() {
    const target = $("contract-cache-size");
    if (!target) return;
    try {
      const stats = await adicityClarityCache.getClarityCacheStats();
      target.textContent = formatCacheSize(stats.bytes);
    } catch {
      target.textContent = "Unavailable";
    }
  }

  async function updateMetadataCacheStats() {
    const target = $("metadata-cache-size");
    if (!target) return;
    try {
      const stats = await adicityMetadata.getMetadataCacheStats();
      target.textContent = formatCacheSize(stats.bytes);
    } catch {
      target.textContent = "Unavailable";
    }
  }

  async function updateImageCacheStats() {
    const target = $("image-cache-size");
    if (!target) return;
    try {
      const stats = await adicityImageStore.getImageStoreStats();
      target.textContent = formatCacheSize(stats.bytes);
    } catch {
      target.textContent = "Unavailable";
    }
  }

  $("btn-clear-contract-cache").addEventListener("click", async () => {
    showError("settings-error", "");
    const button = $("btn-clear-contract-cache");
    setButtonBusy(button, true);
    try {
      await adicityClarityCache.clearClarityCache();
      showToast("Contract cache cleared");
      await updateContractCacheStats();
    } catch (err) {
      showError("settings-error", errorMessage(err) || "Unable to clear contract cache");
    } finally {
      setButtonBusy(button, false);
    }
  });
  $("btn-clear-metadata-cache").addEventListener("click", async () => {
    showError("settings-error", "");
    const button = $("btn-clear-metadata-cache");
    setButtonBusy(button, true);
    try {
      await adicityMetadata.clearMetadataCaches();
      showToast("Metadata cache cleared");
      await updateMetadataCacheStats();
    } catch (err) {
      showError("settings-error", errorMessage(err) || "Unable to clear metadata cache");
    } finally {
      setButtonBusy(button, false);
    }
  });
  $("btn-clear-image-cache").addEventListener("click", async () => {
    showError("settings-error", "");
    const button = $("btn-clear-image-cache");
    setButtonBusy(button, true);
    try {
      await clearImageCache();
      showToast("Image cache cleared");
      await updateImageCacheStats();
    } catch (err) {
      showError("settings-error", errorMessage(err) || "Unable to clear image cache");
    } finally {
      setButtonBusy(button, false);
    }
  });
  $("btn-save-rpc").addEventListener("click", async () => {
    showError("settings-error", "");
    const button = $("btn-save-rpc");
    setButtonBusy(button, true);
    try {
      state.rpcConfig = await adicityRpc.setRpcConfig({
        mainnet: $("rpc-mainnet").value,
        testnet: $("rpc-testnet").value,
      });
      $("rpc-mainnet").value = state.rpcConfig.mainnet;
      $("rpc-testnet").value = state.rpcConfig.testnet;
      showToast("RPC saved");
      if (activeAccount()) void fetchBalances();
    } catch (err) {
      showError("settings-error", errorMessage(err) || "Unable to save RPC");
    } finally {
      setButtonBusy(button, false);
    }
  });

  $("btn-save-gateway").addEventListener("click", async () => {
    showError("settings-error", "");
    const button = $("btn-save-gateway");
    setButtonBusy(button, true);
    try {
      const previous = state.gatewayConfig;
      state.gatewayConfig = await adicityGateways.setGatewayConfig({
        ipfs: $("gateway-ipfs").value,
        arweave: $("gateway-arweave").value,
      });
      $("gateway-ipfs").value = state.gatewayConfig.ipfs;
      $("gateway-arweave").value = state.gatewayConfig.arweave;
      if (state.gatewayConfig.ipfs !== previous.ipfs || state.gatewayConfig.arweave !== previous.arweave) {
        await adicityMetadata.clearMetadataCaches();
        await clearImageCache().catch(() => undefined);
        await updateMetadataCacheStats();
        await updateImageCacheStats();
        if (activeAccount()) void fetchBalances();
      }
      showToast("Gateways saved");
    } catch (err) {
      showError("settings-error", errorMessage(err) || "Unable to save gateways");
    } finally {
      setButtonBusy(button, false);
    }
  });

  $("btn-reveal-mnemonic").addEventListener("click", async () => {
    showError("settings-error", "");
    const button = $("btn-reveal-mnemonic");
    const epoch = settingsSecretEpoch;
    const password = $("reveal-pw").value;
    $("reveal-pw").value = "";
    setButtonBusy(button, true);
    try {
      const phrase = await adicityWallet.exportMnemonic(password);
      if (epoch !== settingsSecretEpoch || !$("view-settings").classList.contains("active")) return;
      const account = activeAccount();
      const path = account && "path" in account ? account.path || "" : "";
      $("revealed-mnemonic-box").textContent = phrase;
      $("revealed-mnemonic-box").classList.remove("hidden");
      $("revealed-path-box").textContent = path;
      $("revealed-path-wrap").classList.toggle("hidden", !path);
      scheduleRevealedSecretsClear();
    } catch (err) {
      if (epoch === settingsSecretEpoch) showError("settings-error", errorMessage(err) || "Incorrect password");
    } finally {
      setButtonBusy(button, false);
    }
  });
  $("btn-reveal-private").addEventListener("click", async () => {
    showError("settings-error", "");
    const button = $("btn-reveal-private");
    const epoch = settingsSecretEpoch;
    const password = $("reveal-private-pw").value;
    $("reveal-private-pw").value = "";
    setButtonBusy(button, true);
    try {
      const privateKey = await adicityWallet.exportPrivateKey(password);
      if (epoch !== settingsSecretEpoch || !$("view-settings").classList.contains("active")) return;
      $("revealed-private-box").textContent = privateKey;
      $("revealed-private-box").classList.remove("hidden");
      scheduleRevealedSecretsClear();
    } catch (err) {
      if (epoch === settingsSecretEpoch) showError("settings-error", errorMessage(err) || "Incorrect password");
    } finally {
      setButtonBusy(button, false);
    }
  });
  $("btn-change-pw").addEventListener("click", async () => {
    showError("settings-error", "");
    const oldPw = $("chg-old-pw").value;
    const newPw = $("chg-new-pw").value;
    clearPasswordChangeFields();
    if (!meetsPasswordBitFloor(newPw)) {
      showError("settings-error", tr("New password must be at least {n} bits when encoded as UTF-8", { n: MIN_PASSWORD_BITS }));
      return;
    }
    const button = $("btn-change-pw");
    setButtonBusy(button, true);
    try {
      await adicityWallet.changePassword(oldPw, newPw);
      await refreshVaultState();
      showToast("Password updated");
      if (!state.unlocked) showView("view-unlock");
    } catch (err) {
      showError("settings-error", errorMessage(err) || "Failed to update password");
    } finally {
      setButtonBusy(button, false);
    }
  });
}
