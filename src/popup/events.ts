import * as adicityWallet from "../wallet";
import * as adicityMetadata from "../metadata";
import * as adicityAssetHoldings from "../asset-holdings";
import * as adicitySend from "../send";
import type { SendFees } from "../send";
import * as adicityNft from "../nft";
import * as adicityRpc from "../rpc";
import * as adicityGateways from "../gateways";
import * as adicityClarityCache from "../clarity-cache";
import * as adicityImageStore from "../image-store";
import * as adicitySitePermissions from "../site-permissions";
import { AUTOLOCK_KEY } from "../constants";
import { MIN_PASSWORD_BITS, meetsPasswordBitFloor } from "../password-bits";
import { identiconDataUri } from "../avatar-hash";
import { displayName, tr } from "../i18n";
import * as adicityBns from "../bns";
import * as adicitySip018 from "../sip018";
import { state } from "./state";
import { storage } from "./storage";
import { formatAmount, shortAddress } from "./format";
import { addAccountPath, importMnemonicIsGenerated, openAddOrImport, openDeriveAccountView, renderAccountsView, setImportMode, submitRename, syncGeneratedMnemonicUi, updateAddAccountPath } from "./accounts";
import { bindAddressBookSelect, openAddressBookView, populateAddressBookSelect, rememberAddressBookCandidates, renderAddressBookView, resetAddressBookForm, submitAddressBookEntry } from "./address-book";
import { activeToken, fetchBalances, loadMoreActivity, refreshTokenDetail, renderDashboard } from "./dashboard";
import { COLLECTIBLE_COLLECTIONS_KEY, TOKENS_KEY, findNftCollection, findNftItem, loadNftCollectionStore, loadTokenStore, nftCollectionKey, nftCollectionName, parseNftCollectionEntry } from "./data";
import { $ } from "./dom";
import { clearImageCache } from "./images";
import { openNftSend, refreshNftCollectionDetail, refreshNftDetail, renderNftCollectionDetail, renderNftDetail, saveNftCollection, showSendReview } from "./nft";
import { createVault, lockVault, refreshVaultState, touchUiSession, unlockVault } from "./session";
import { activeAccount, activeNetwork, activePrivateAccount, activeWallet, bindBnsRecipientHint, clearAddPasswordFields, clearPasswordChangeFields, clearSettingsSecrets, clearSip018Result, clearUnlockPasswordField, copyText, errorMessage, openSip018View, promptVaultPassword, requireInlineConfirm, scheduleRevealedSecretsClear, selectedAddNetwork, setButtonBusy, setDashboardTab, settingsSecretEpoch, showError, showToast, showView, updateTabActions } from "./ui";

declare global {
  interface Window {
    qrcode?: (typeNumber: number, errorCorrectionLevel: string) => {
      addData(data: string): void;
      make(): void;
      createSvgTag(cellSize: number, margin: number): string;
    };
  }
}

export function updateSendAvailable() {
  const selected = $("send-asset").value;
  const token = selected === "STX" ? null : state.tokens.find((item) => item.key === selected);
  const ready = selected === "STX"
    ? state.stxStatus === "ready"
    : state.tokensStatus === "ready" && Boolean(token) && !token.balanceUnavailable;
  if (selected === "STX") {
    $("send-available").textContent = ready ? `${formatAmount(state.stxMicroBalance, 6)} STX` : "Unavailable";
  } else {
    $("send-available").textContent = ready
      ? `${formatAmount(token.balance, token.decimals ?? 0)} ${token.symbol}`
      : "Unavailable";
  }
  $("btn-send-max").disabled = !ready;
}

/** Fallback arrow state for browsers without select:open. */
export function bindSelectIndicators() {
  try {
    if (typeof CSS !== "undefined" && CSS.supports("selector(select:open)")) return;
  } catch {
    // Fall back to class-based arrow state when selector support cannot be detected.
  }
  const selects = document.querySelectorAll<HTMLSelectElement>("select.input");
  selects.forEach((select) => {
    const close = () => select.classList.remove("select-open");
    select.addEventListener("mousedown", () => select.classList.add("select-open"));
    select.addEventListener("touchstart", () => select.classList.add("select-open"), { passive: true });
    select.addEventListener("keydown", (event) => {
      if (["Enter", " ", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        select.classList.add("select-open");
      } else if (event.key === "Escape" || event.key === "Tab") {
        close();
      }
    });
    select.addEventListener("change", close);
    select.addEventListener("blur", close);
  });
}

export function bindEvents() {
  bindSelectIndicators();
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

  // Receive
  $("btn-go-receive").addEventListener("click", () => {
    const wallet = activeWallet();
    const acct = activeAccount();
    const network = activeNetwork();
    if (!acct) return;
    $("receive-avatar").src = identiconDataUri(acct.address, "circle", 28);
    $("receive-account-name").textContent = displayName(acct.name);
    if (wallet) {
      $("receive-wallet-name").textContent = displayName(wallet.name);
      $("receive-wallet-name").classList.remove("hidden");
    } else {
      $("receive-wallet-name").classList.add("hidden");
    }
    $("receive-network-pill").textContent = network === "mainnet" ? "Mainnet" : "Testnet";
    $("receive-network-pill").classList.toggle("testnet", network === "testnet");
    $("receive-address-full").textContent = acct.address;
  const qrEl = $("receive-qr");
  const makeQr = typeof window !== "undefined" ? window.qrcode : undefined;
  if (makeQr) {
    try {
      const qr = makeQr(0, "M");
        qr.addData(acct.address);
        qr.make();
        qrEl.innerHTML = qr.createSvgTag(4, 2);
      } catch {
        qrEl.innerHTML = "";
      }
    }
    showView("view-receive");
  });
  $("btn-receive-back").addEventListener("click", () => showView("view-dashboard"));
  $("btn-receive-copy").addEventListener("click", () => {
    const acct = activeAccount();
    if (acct) void copyText(acct.address, "Address copied");
  });

  // Send
  $("btn-go-send").addEventListener("click", () => {
    const network = activeNetwork();
    if (!activeAccount()) return;
    const sel = $("send-asset");
    sel.textContent = "";
    const stxOption = document.createElement("option");
    stxOption.value = "STX";
    stxOption.textContent = "STX (Stacks)";
    sel.appendChild(stxOption);
    for (const t of state.tokens) {
      const opt = document.createElement("option");
      opt.value = t.key || `${t.contract}::${t.assetName || ""}`;
      opt.textContent = t.assetName ? `${t.symbol} (${t.name}) · ${t.assetName}` : `${t.symbol} (${t.name})`;
      sel.appendChild(opt);
    }
    updateSendAvailable();
    $("send-network-label").textContent = network === "mainnet" ? "Mainnet" : "Testnet";
    populateAddressBookSelect("send-address-book", "send-address-book-group", network);
    $("send-recipient").value = "";
    $("send-recipient").dispatchEvent(new Event("input", { bubbles: true }));
    $("send-amount").value = "";
    $("send-fee-priority").value = "low";
    $("send-custom-fee").value = "";
    $("send-custom-fee").classList.add("hidden");
    showError("send-error", "");
    showView("view-send");
  });
  bindAddressBookSelect("send-address-book", "send-recipient");
  bindAddressBookSelect("nft-send-address-book", "nft-send-recipient");
  bindBnsRecipientHint("send-recipient", "send-recipient-hint");
  bindBnsRecipientHint("nft-send-recipient", "nft-send-recipient-hint");
  $("send-asset").addEventListener("change", updateSendAvailable);
  $("btn-send-back").addEventListener("click", () => showView("view-dashboard"));
  $("send-fee-priority").addEventListener("change", () => {
    $("send-custom-fee").classList.toggle("hidden", $("send-fee-priority").value !== "custom");
  });
  $("btn-send-max").addEventListener("click", () => {
    const selected = $("send-asset").value;
    if (selected === "STX") {
      if (state.stxStatus !== "ready") return;
      $("send-amount").value = formatAmount(state.stxMicroBalance, 6).replace(/,/g, "");
      return;
    }
    if (state.tokensStatus !== "ready") return;
    const token = state.tokens.find((item) => item.key === selected);
    if (token && !token.balanceUnavailable) {
      $("send-amount").value = formatAmount(token.balance, token.decimals ?? 0).replace(/,/g, "");
    }
  });
  $("btn-send-submit").addEventListener("click", async () => {
    showError("send-error", "");
    const sender = activeAccount();
    const recipient = $("send-recipient").value.trim();
    const amount = $("send-amount").value.trim();
    const asset = $("send-asset").value;
    const feePriority = $("send-fee-priority").value as "low" | "standard" | "high" | "custom";
    const customFeeText = $("send-custom-fee").value.trim();
    if (!sender) { showError("send-error", "Wallet is locked"); return; }
    if (!adicityBns.parseBnsRecipient(recipient) && !adicityMetadata.isValidPrincipalOrContract(recipient, sender.network)) {
      showError("send-error", "Invalid Stacks recipient address or BNS name");
      return;
    }
    if (!/^\d+(\.\d+)?$/.test(amount) || Number(amount) <= 0) {
      showError("send-error", "Enter a valid positive amount");
      return;
    }
    let feeOptions: SendFees;
    try {
      if (feePriority === "custom") {
        if (!/^\d+(\.\d+)?$/.test(customFeeText)) throw new Error("Enter a valid custom fee in STX");
        const fee = adicityMetadata.parseTokenAmount(customFeeText, 6);
        if (fee <= 0n) throw new Error("Custom fee must be greater than zero");
        feeOptions = { fee: fee.toString() };
      } else {
        feeOptions = { feePriority };
      }
    } catch (err) {
      showError("send-error", errorMessage(err) || "Invalid fee");
      return;
    }
    const button = $("btn-send-submit");
    setButtonBusy(button, true);
    try {
      const resolvedRecipient = await adicityBns.resolveRecipient(recipient, sender.network);
      if (!adicityMetadata.isValidPrincipalOrContract(resolvedRecipient.address, sender.network)) {
        throw new Error("BNS name resolves to an unsupported owner address");
      }
      const recipientBns = resolvedRecipient.bns?.fqdn || null;
      const previewAccount = { address: sender.address, publicKey: sender.publicKey, network: sender.network };
      const feeMode = feePriority === "custom" ? "custom" : "priority";
      let review;
      if (asset === "STX") {
        const raw = adicityMetadata.parseTokenAmount(amount, 6).toString();
        const feePreview = await adicitySend.previewStxTransfer(resolvedRecipient.address, raw, previewAccount, feeOptions);
        review = {
          kind: "fungible",
          method: "stx",
          assetLabel: "STX",
          amountLabel: `${amount} STX`,
          recipient: resolvedRecipient.address,
          recipientBns,
          rawAmount: raw,
          accountAddress: sender.address,
          accountName: sender.name,
          network: sender.network,
          feeOptions,
          feeMode,
          feePriority,
          feePreview,
          returnView: "view-send",
        };
      } else {
        const token = state.tokens.find((item) => item.key === asset);
        if (!token) throw new Error("Selected token not found");
        const raw = adicityMetadata.parseTokenAmount(amount, token.decimals ?? 0).toString();
        const feePreview = await adicitySend.previewSip10Transfer(
          token.contract,
          resolvedRecipient.address,
          raw,
          token.assetName,
          previewAccount,
          feeOptions
        );
        review = {
          kind: "fungible",
          method: "sip10",
          assetLabel: token.name ? `${token.symbol} (${token.name})` : token.symbol,
          amountLabel: `${amount} ${token.symbol}`,
          recipient: resolvedRecipient.address,
          recipientBns,
          rawAmount: raw,
          contract: token.contract,
          assetName: token.assetName,
          accountAddress: sender.address,
          accountName: sender.name,
          network: sender.network,
          feeOptions,
          feeMode,
          feePriority,
          feePreview,
          returnView: "view-send",
        };
      }
      showSendReview(review);
    } catch (err) {
      showError("send-error", errorMessage(err) || "Unable to review transaction");
    } finally {
      setButtonBusy(button, false);
    }
  });

  let tokenScanSequence = 0;
  let nftScanSequence = 0;

  /**
   * @param {HTMLElement} list
   * @param {{ contract: string, assetName: string, subtitle: string, failureKey: string, onAdd: () => Promise<void> }} option
   */
  function appendSuggestionRow(list: HTMLElement, option: { contract: string, assetName: string, subtitle: string, failureKey: string, onAdd: () => Promise<void> }) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "token-row token-row-clickable suggestion-row";
    row.title = `${option.assetName} — ${option.contract}`;
    const left = document.createElement("div");
    left.className = "token-left";
    const img = document.createElement("img");
    img.className = "token-icon";
    img.alt = "";
    img.src = identiconDataUri(option.contract, "circle", 34);
    const meta = document.createElement("div");
    meta.className = "token-meta";
    const nameEl = document.createElement("div");
    nameEl.className = "token-name suggestion-name";
    nameEl.textContent = option.assetName;
    const subEl = document.createElement("div");
    subEl.className = "token-sub suggestion-contract";
    subEl.textContent = option.subtitle;
    meta.append(nameEl, subEl);
    left.append(img, meta);
    const action = document.createElement("span");
    action.className = "suggestion-action";
    action.textContent = tr("Add");
    row.append(left, action);
    row.addEventListener("click", async () => {
      const rows = [...list.querySelectorAll<HTMLButtonElement>(".suggestion-row")];
      for (const button of rows) button.disabled = true;
      try {
        await option.onAdd();
      } catch {
        for (const button of rows) button.disabled = false;
        showToast(tr(option.failureKey));
      }
    });
    list.appendChild(row);
  }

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

  async function scanHeldNfts() {
    const sequence = ++nftScanSequence;
    const list = $("nft-scan-list");
    const acct = activeAccount();
    const network = activeNetwork();
    list.textContent = "";
    if (!acct) return;
    try {
      const [holdings, stored] = await Promise.all([
        adicityAssetHoldings.getAddressAssetHoldings(acct.address, network),
        loadNftCollectionStore(),
      ]);
      if (sequence !== nftScanSequence) return;
      const saved = new Set(stored[network] || []);
      const suggestions = holdings.nftCollections.filter(
        (item) => !saved.has(nftCollectionKey(item.contract, item.assetName))
      );
      for (const item of suggestions) {
        appendSuggestionRow(list, {
          contract: item.contract,
          assetName: item.assetName,
          subtitle: `${tr("{count} owned", { count: item.count })} · ${item.contract}`,
          failureKey: "Unable to add collection",
          onAdd: () => saveNftCollection(item.contract, item.assetName),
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
    const phrase = isMnemonic
      ? $("add-wallet-mnemonic").value.trim()
      : $("add-wallet-private-key").value.trim();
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

  // Collectibles
  $("btn-go-add-collection").addEventListener("click", () => {
    $("nft-contract-input").value = "";
    $("nft-asset-group").classList.add("hidden");
    $("btn-nft-add-submit").textContent = "Add collection";
    showError("nft-add-error", "");
    showView("view-add-nft");
    void scanHeldNfts();
  });
  $("nft-contract-input").addEventListener("input", () => {
    $("nft-asset-group").classList.add("hidden");
    $("btn-nft-add-submit").textContent = "Add collection";
  });
  $("btn-nft-add-back").addEventListener("click", () => {
    setDashboardTab("nfts");
    showView("view-dashboard");
  });
  $("btn-nft-add-submit").addEventListener("click", async () => {
    showError("nft-add-error", "");
    const val = $("nft-contract-input").value.trim();
    const network = activeNetwork();
    if (!activeAccount()) return;
    if (!adicityMetadata.isValidContractId(val, network)) {
      showError("nft-add-error", "Invalid contract ID");
      return;
    }
    const button = $("btn-nft-add-submit");
    setButtonBusy(button, true);
    let chooseAsset = false;
    try {
      let assetName = "";
      if ($("nft-asset-group").classList.contains("hidden")) {
        const names = await adicityNft.resolveNftAssetNames(val, network);
        if (!names.length) {
          showError("nft-add-error", "No non-fungible token found in this contract");
          return;
        }
        if (names.length > 1) {
          const assetSelect = $("nft-asset-select");
          assetSelect.textContent = "";
          for (const name of names) {
            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            assetSelect.appendChild(option);
          }
          $("nft-asset-group").classList.remove("hidden");
          chooseAsset = true;
          showToast("Select a collectible asset");
          return;
        }
        assetName = names[0];
      } else {
        assetName = $("nft-asset-select").value;
      }
      if (!assetName) {
        showError("nft-add-error", "Select a collectible asset");
        return;
      }
      await saveNftCollection(val, assetName);
    } catch (err) {
      showError("nft-add-error", errorMessage(err) || "Unable to add collection");
    } finally {
      setButtonBusy(button, false);
      if (chooseAsset) button.textContent = "Add selected collection";
    }
  });

  $("btn-nft-collection-back").addEventListener("click", () => {
    setDashboardTab("nfts");
    showView("view-dashboard");
  });
  $("btn-nft-collection-refresh").addEventListener("click", () => void refreshNftCollectionDetail());
  $("btn-nft-collection-remove").addEventListener("click", () => {
    const col = findNftCollection(state.detailNftCollection);
    const network = activeNetwork();
    if (!col) return;
    requireInlineConfirm($("btn-nft-collection-remove"), "Confirm remove", async () => {
      const stored = await loadNftCollectionStore();
      const entries = stored[network] || [];
      stored[network] = entries.filter((entry: any) => {
        const parsed = parseNftCollectionEntry(entry);
        return !(parsed.contract === col.contract && parsed.assetName === col.assetName);
      });
      await storage.setLocal(COLLECTIBLE_COLLECTIONS_KEY, stored);
      await adicityNft.deleteNftCollectionCache(col.contract, col.assetName, network);
      await fetchBalances();
      setDashboardTab("nfts");
      showToast("Collection removed");
      showView("view-dashboard");
    });
  });

  $("btn-nft-detail-back").addEventListener("click", () => {
    if (state.detailNftCollection) {
      renderNftCollectionDetail();
      showView("view-nft-collection");
    } else {
      setDashboardTab("nfts");
      showView("view-dashboard");
    }
  });
  $("btn-nft-refresh").addEventListener("click", () => void refreshNftDetail());
  $("btn-nft-send").addEventListener("click", () => openNftSend());

  $("btn-send-nft-back").addEventListener("click", () => {
    renderNftDetail();
    showView("view-nft-detail");
  });
  $("nft-send-fee-priority").addEventListener("change", () => {
    $("nft-send-custom-fee").classList.toggle("hidden", $("nft-send-fee-priority").value !== "custom");
  });
  $("btn-nft-send-submit").addEventListener("click", async () => {
    showError("nft-send-error", "");
    if (!state.nftSendTarget) return;
    const col = findNftCollection(state.nftSendTarget.collectionKey);
    const item = col ? findNftItem(col, state.nftSendTarget.tokenId) : null;
    const sender = activeAccount();
    if (!col || !item || !sender) {
      showError("nft-send-error", "This collectible is no longer available.");
      return;
    }
    if (item.owner && item.owner !== sender.address) {
      showError("nft-send-error", "This account does not own this collectible");
      return;
    }
    const recipient = $("nft-send-recipient").value.trim();
    if (!adicityBns.parseBnsRecipient(recipient) && !adicityMetadata.isValidPrincipalOrContract(recipient, sender.network)) {
      showError("nft-send-error", "Invalid Stacks recipient address or BNS name");
      return;
    }
    const feePriority = $("nft-send-fee-priority").value as "low" | "standard" | "high" | "custom";
    const customFeeText = $("nft-send-custom-fee").value.trim();
    let feeOptions: SendFees;
    try {
      if (feePriority === "custom") {
        if (!/^\d+(\.\d+)?$/.test(customFeeText)) throw new Error("Enter a valid custom fee in STX");
        const fee = adicityMetadata.parseTokenAmount(customFeeText, 6);
        if (fee <= 0n) throw new Error("Custom fee must be greater than zero");
        feeOptions = { fee: fee.toString() };
      } else {
        feeOptions = { feePriority };
      }
    } catch (err) {
      showError("nft-send-error", errorMessage(err) || "Invalid fee");
      return;
    }
    const button = $("btn-nft-send-submit");
    setButtonBusy(button, true);
    try {
      const resolvedRecipient = await adicityBns.resolveRecipient(recipient, sender.network);
      if (!adicityMetadata.isValidPrincipalOrContract(resolvedRecipient.address, sender.network)) {
        throw new Error("BNS name resolves to an unsupported owner address");
      }
      const recipientBns = resolvedRecipient.bns?.fqdn || null;
      const previewAccount = { address: sender.address, publicKey: sender.publicKey, network: sender.network };
      const feePreview = await adicitySend.previewNftTransfer(
        item.contract,
        item.assetName,
        item.tokenId,
        resolvedRecipient.address,
        previewAccount,
        feeOptions
      );
      showSendReview({
        kind: "nft",
        method: "nft",
        assetLabel: adicityBns.isBnsCollection(item.contract, item.assetName)
          ? item.name || item.tokenId
          : `${nftCollectionName(col)} · #${item.tokenId}`,
        amountLabel: "1",
        recipient: resolvedRecipient.address,
        recipientBns,
        contract: item.contract,
        assetName: item.assetName,
        tokenId: item.tokenId,
        accountAddress: sender.address,
        accountName: sender.name,
        network: sender.network,
        feeOptions,
        feeMode: feePriority === "custom" ? "custom" : "priority",
        feePriority,
        feePreview,
        returnView: "view-send-nft",
      });
    } catch (err) {
      showError("nft-send-error", errorMessage(err) || "Unable to review transaction");
    } finally {
      setButtonBusy(button, false);
    }
  });

  $("btn-send-review-back").addEventListener("click", () => {
    const returnView = state.sendReview?.returnView === "view-send-nft" ? "view-send-nft" : "view-send";
    state.sendReview = null;
    showView(returnView);
  });
  $("btn-send-review-confirm").addEventListener("click", async () => {
    showError("send-review-error", "");
    const review = state.sendReview;
    if (!review) return;
    const sender = activeAccount();
    if (!sender || sender.address !== review.accountAddress || sender.network !== review.network) {
      showError("send-review-error", "Account or network changed. Review the transaction again.");
      return;
    }
    const button = $("btn-send-review-confirm");
    const password = await promptVaultPassword();
    if (password === null) return;
    setButtonBusy(button, true);
    try {
      const sendOptions = { ...review.feeOptions, password, address: review.accountAddress, network: review.network };
      let result;
      if (review.method === "stx") {
        result = await adicitySend.sendStx(review.recipient, review.rawAmount, sendOptions);
      } else if (review.method === "sip10") {
        result = await adicitySend.sendSip10(review.contract, review.recipient, review.rawAmount, review.assetName, sendOptions);
      } else {
        result = await adicitySend.sendNft(review.contract, review.assetName, review.tokenId, review.recipient, sendOptions);
      }
      await rememberAddressBookCandidates([{ address: review.recipient, name: review.recipientBns || undefined }]);
      state.sendReview = null;
      showToast(tr("Sent {txid}…", { txid: result.txid.slice(0, 10) }));
      if (review.kind === "nft") {
        await fetchBalances();
        setDashboardTab("nfts");
      } else {
        void fetchBalances();
      }
      showView("view-dashboard");
    } catch (err) {
      showError("send-review-error", errorMessage(err) || "Unable to send transaction");
    } finally {
      setButtonBusy(button, false);
    }
  });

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
      if (
        state.gatewayConfig.ipfs !== previous.ipfs ||
        state.gatewayConfig.arweave !== previous.arweave
      ) {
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
