import * as adicityMetadata from "../metadata";
import { identiconDataUri } from "../avatar-hash";
import { currentLanguage, displayName, tr } from "../i18n";
import { state } from "./state";
import { formatAmount, pruneDashboardBalances, shortAddress, trackDashboardBalance, untrackDashboardBalance } from "./format";
import { loadActivityPage, loadNftCollections, loadTokens } from "./data";
import { $ } from "./dom";
import { invalidateCachedImage, setSafeImageSource } from "./images";
import { activeAccount, activeNetwork, activeWallet, errorMessage, makeEmptyState, setButtonBusy, showToast, showView } from "./ui";
export let dashboardFetchSeq = 0;

let nftCollectionsRenderer: (() => void) | undefined;

export function registerNftCollectionsRenderer(renderer: () => void) {
  nftCollectionsRenderer = renderer;
}

export async function fetchBalances() {
  const seq = ++dashboardFetchSeq;
  const acct = activeAccount();
  const network = activeNetwork();
  if (!acct) {
    setButtonBusy($("btn-refresh-balance"), false);
    renderDashboard();
    return;
  }
  setButtonBusy($("btn-refresh-balance"), true);
  state.stxStatus = "loading";
  state.tokensStatus = "loading";
  state.activityStatus = "loading";
  state.activityLoadingMore = false;
  state.nftStatus = "loading";
  renderDashboard();

  /**
   * @template T
   * @param {Promise<T>} task
   * @param {(value: T | null, err: unknown) => void} commit
   */
  const load = async <T>(task: Promise<T>, commit: (value: T | null, err: unknown) => void) => {
    try {
      const value = await task;
      if (seq !== dashboardFetchSeq) return;
      commit(value, null);
    } catch (err) {
      if (seq !== dashboardFetchSeq) return;
      commit(null, err);
    }
    renderDashboard();
  };

  await Promise.all([
    load(adicityMetadata.getStxBalance(acct.address, network), (value, err) => {
      if (err || !value) state.stxStatus = "error";
      else {
        state.stxMicroBalance = value.microStx;
        state.stxStatus = "ready";
      }
    }),
    load(loadTokens(network, acct), (value, err) => {
      if (err || !value) state.tokensStatus = "error";
      else {
        state.tokens = value;
        state.tokensStatus = "ready";
      }
    }),
    load(loadActivityPage(network, acct), (value, err) => {
      if (err || !value) state.activityStatus = "error";
      else {
        state.activity = value.items;
        state.activityOffset = value.items.length;
        state.activityHasMore = value.hasMore;
        state.activityStatus = "ready";
      }
    }),
    load(loadNftCollections(network, acct), (value, err) => {
      if (err || !value) state.nftStatus = "error";
      else {
        state.nftCollections = value;
        state.nftStatus = "ready";
      }
    }),
  ]);
  if (seq === dashboardFetchSeq) setButtonBusy($("btn-refresh-balance"), false);
}

export async function loadMoreActivity() {
  const acct = activeAccount();
  const network = activeNetwork();
  if (!acct || state.activityStatus !== "ready" || !state.activityHasMore || state.activityLoadingMore) return;
  const seq = dashboardFetchSeq;
  const offset = state.activityOffset;
  const button = $("btn-load-more-activity");
  state.activityLoadingMore = true;
  setButtonBusy(button, true);
  try {
    const page = await loadActivityPage(network, acct, offset);
    if (seq !== dashboardFetchSeq) return;
    if (activeAccount()?.address !== acct.address || activeNetwork() !== network) return;
    const seen = new Set(state.activity.map((/** @type {any} */ tx) => tx.tx_id).filter(Boolean));
    const additions = page.items.filter((/** @type {any} */ tx) => !tx.tx_id || !seen.has(tx.tx_id));
    state.activity = state.activity.concat(additions);
    state.activityOffset = offset + page.items.length;
    state.activityHasMore = page.hasMore;
  } catch (err) {
    if (seq === dashboardFetchSeq) showToast(errorMessage(err) || "Unable to load more activity");
  } finally {
    state.activityLoadingMore = false;
    if (seq === dashboardFetchSeq) renderActivity();
    setButtonBusy(button, false);
  }
}

// --- Renderers ---
export function renderDashboard() {
  const wallet = activeWallet();
  const acct = activeAccount();
  const network = activeNetwork();
  const netBtn = $("btn-toggle-network");
  netBtn.textContent = network === "mainnet" ? "Mainnet" : "Testnet";
  netBtn.classList.toggle("testnet", network === "testnet");
  $("dashboard-content").classList.toggle("hidden", !acct);
  $("dashboard-empty").classList.toggle("hidden", Boolean(acct));

  if (!acct) {
    $("btn-dashboard-derive").classList.toggle("hidden", !wallet);
    if (wallet) {
      $("dash-avatar").src = identiconDataUri(wallet.id, "circle", 28);
      $("dash-account-name").textContent = displayName(wallet.name);
      $("dash-wallet-name").classList.add("hidden");
      $("btn-open-accounts").title = displayName(wallet.name);
    }
    pruneDashboardBalances();
    return;
  }

  $("dash-avatar").src = identiconDataUri(acct.address, "circle", 28);
  $("dash-account-name").textContent = displayName(acct.name);
  if (wallet) {
    $("dash-wallet-name").textContent = displayName(wallet.name);
    $("dash-wallet-name").classList.remove("hidden");
    $("btn-open-accounts").title = `${displayName(wallet.name)} · ${displayName(acct.name)}`;
  } else {
    $("dash-wallet-name").classList.add("hidden");
    $("btn-open-accounts").title = displayName(acct.name);
  }

  const balanceEl = $("dash-stx-balance");
  if (state.stxStatus === "ready") {
    trackDashboardBalance(balanceEl, state.stxMicroBalance, 6);
  } else {
    untrackDashboardBalance(balanceEl);
    balanceEl.textContent = state.stxStatus === "error" ? "Unavailable" : "Loading…";
  }
  balanceEl.classList.toggle("unavailable", state.stxStatus !== "ready");

  renderTokenList();
  nftCollectionsRenderer?.();
  renderActivity();
  pruneDashboardBalances();
}

export function renderTokenList() {
  const list = $("token-list");
  if (!list) return;
  if (state.tokensStatus === "error") {
    list.className = "";
    list.replaceChildren(makeEmptyState("Unable to load tokens", ""));
    return;
  }
  if (state.tokensStatus !== "ready") {
    list.className = "";
    list.replaceChildren(makeEmptyState("Loading tokens…", ""));
    return;
  }
  if (!state.tokens.length) {
    list.className = "";
    list.replaceChildren(makeEmptyState("No tokens", ""));
    return;
  }
  list.className = "token-list";
  list.textContent = "";

  for (const tok of state.tokens) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "token-row token-row-clickable";
    const left = document.createElement("div");
    left.className = "token-left";

    const img = document.createElement("img");
    img.className = "token-icon";
    img.alt = tok.symbol;
    const fallback = identiconDataUri(tok.contract, "circle", 34);
    setSafeImageSource(img, tok.image, fallback);

    const meta = document.createElement("div");
    meta.className = "token-meta";
    const nameEl = document.createElement("div");
    nameEl.className = "token-name";
    nameEl.textContent = tok.name;
    const subEl = document.createElement("div");
    subEl.className = "token-sub";
    subEl.textContent = tok.symbol;
    meta.append(nameEl, subEl);

    left.append(img, meta);
    const amt = document.createElement("div");
    amt.className = "token-amt";
    const balanceAvailable = !tok.balanceUnavailable;
    amt.textContent = balanceAvailable ? formatAmount(tok.balance, tok.decimals ?? 0) : "Unavailable";
    amt.classList.toggle("unavailable", !balanceAvailable);
    row.addEventListener("click", () => openTokenDetail(tok.key));
    row.append(left, amt);
    list.appendChild(row);
    if (balanceAvailable) trackDashboardBalance(amt, tok.balance, tok.decimals ?? 0);
  }
}

export function updateActivityLoadMoreVisibility() {
  const button = $("btn-load-more-activity");
  if (!button) return;
  button.classList.toggle("hidden", !(state.activityStatus === "ready" && state.activityHasMore && state.activity.length > 0));
}

export function renderActivity() {
  const list = $("activity-list");
  const account = activeAccount();
  const network = activeNetwork();
  updateActivityLoadMoreVisibility();
  if (!list || !account) return;
  if (state.activityStatus === "error") {
    list.className = "";
    list.replaceChildren(makeEmptyState("Unable to load activity", ""));
    return;
  }
  if (state.activityStatus !== "ready") {
    list.className = "";
    list.replaceChildren(makeEmptyState("Loading activity…", ""));
    return;
  }
  if (!state.activity.length) {
    list.className = "empty-state";
    list.textContent = "";
    const title = document.createElement("div");
    title.className = "empty-title";
    title.textContent = "No recent transactions";
    const desc = document.createElement("div");
    desc.className = "empty-desc";
    desc.textContent = tr("Confirmed activity on {network} will appear here.", {
      network: network === "mainnet" ? tr("Mainnet") : tr("Testnet"),
    });
    list.append(title, desc);
    return;
  }
  list.className = "item-list";
  list.textContent = "";
  for (const tx of state.activity) {
    /** @type {HTMLElement} */
    let row;
    if (tx.tx_id) {
      const link = document.createElement("a");
      link.href = `https://explorer.hiro.so/txid/${encodeURIComponent(tx.tx_id)}?chain=${encodeURIComponent(network)}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = tx.tx_id;
      row = link;
    } else {
      row = document.createElement("div");
    }
    row.className = "activity-row";
    const icon = document.createElement("div");
    icon.className = "activity-icon";
    const meta = document.createElement("div");
    meta.className = "activity-meta";
    const title = document.createElement("div");
    title.className = "activity-title";
    const sub = document.createElement("div");
    sub.className = "activity-sub";
    const side = document.createElement("div");
    side.className = "activity-side";
    const amount = document.createElement("div");
    amount.className = "activity-amount";
    const status = document.createElement("div");
    status.className = "activity-status";
    const outgoing = tx.sender_address === account.address;
    let iconOutgoing = outgoing;
    let kind = "Transaction";
    let detail = "";
    let value = "";
    const nftEvent =
      Array.isArray(tx.nft_transfers) && tx.nft_transfers.length
        ? tx.nft_transfers[0]
        : Array.isArray(tx.events)
          ? tx.events.find((event: any) => event.event_type === "nft_transfer")
          : null;
    const ftTransfer = Array.isArray(tx.ft_transfers) && tx.ft_transfers.length ? tx.ft_transfers[0] : null;
    if (nftEvent) {
      const nftOutgoing = nftEvent.sender === account.address;
      iconOutgoing = nftOutgoing;
      kind = nftOutgoing ? "Sent collectible" : "Received collectible";
      const assetId = String(nftEvent.asset_identifier || "");
      const [assetContract, assetName = ""] = assetId.split("::");
      const tokenRepr = nftEvent.value?.repr || nftEvent.value?.hex || "";
      const tokenMatch = String(tokenRepr).match(/^u(\d+)$/);
      detail = `${assetName || assetContract.split(".")[1] || assetId}${tokenMatch ? ` #${tokenMatch[1]}` : ""}`;
    } else if (ftTransfer) {
      const ftOutgoing = ftTransfer.sender === account.address;
      iconOutgoing = ftOutgoing;
      const assetId = String(ftTransfer.asset_identifier || "");
      const matched = activeToken(assetId);
      const label = matched ? matched.symbol : assetId.split("::")[1] || "token";
      kind = tr(ftOutgoing ? "Sent {label}" : "Received {label}", { label });
      const counterparty = ftOutgoing ? ftTransfer.recipient : ftTransfer.sender;
      detail = counterparty ? tr(ftOutgoing ? "To {address}" : "From {address}", { address: shortAddress(counterparty) }) : "";
      value = matched
        ? `${formatAmount(ftTransfer.amount || "0", matched.decimals ?? 0)} ${matched.symbol}`
        : `${ftTransfer.amount || "0"} ${label}`;
    } else if (tx.tx_type === "token_transfer") {
      kind = outgoing ? "Sent STX" : "Received STX";
      value = `${formatAmount(tx.token_transfer?.amount ?? "0", 6)} STX`;
      const counterparty = outgoing ? tx.token_transfer?.recipient_address : tx.sender_address;
      detail = counterparty ? tr(outgoing ? "To {address}" : "From {address}", { address: shortAddress(counterparty) }) : "";
    } else if (tx.tx_type === "contract_call") {
      kind = "Contract call";
      detail = `${tx.contract_call?.contract_id ?? ""} · ${tx.contract_call?.function_name ?? ""}`;
    } else if (tx.tx_type === "smart_contract") {
      kind = "Contract deploy";
      detail = tx.smart_contract?.contract_id ?? "";
    } else if (tx.tx_type === "coinbase") {
      kind = "Coinbase";
    }
    icon.textContent = iconOutgoing ? "↗" : "↙";
    title.textContent = kind;
    sub.textContent = detail;
    amount.textContent = value;
    status.textContent =
      tx.tx_status === "success"
        ? tx.block_time
          ? new Date(tx.block_time * 1000).toLocaleString(currentLanguage() === "zh" ? "zh-Hant" : "en-US")
          : ""
        : tx.tx_status || "pending";
    meta.append(title, sub);
    side.append(amount, status);
    row.append(icon, meta, side);
    list.appendChild(row);
  }
}

/** @param {string | null} key */
export function activeToken(key: string | null) {
  return state.tokens.find((item) => item.key === key);
}

/** @param {string} key */
export function openTokenDetail(key: string) {
  if (!activeToken(key)) return;
  state.detailToken = key;
  renderTokenDetail();
  showView("view-token-detail");
}

export function renderTokenDetail() {
  const token = activeToken(state.detailToken);
  if (!token) return;
  const fallback = identiconDataUri(token.contract, "circle", 64);
  const image = $("detail-token-image");
  setSafeImageSource(image, token.image, fallback);
  const displayName = token.nameUnavailable ? tr("Unavailable") : token.name;
  const displaySymbol = token.symbolUnavailable ? tr("Unavailable") : token.symbol;
  $("detail-token-name").textContent = displayName;
  $("detail-token-symbol").textContent = displaySymbol;
  const metaName = $("detail-token-meta-name");
  const metaSymbol = $("detail-token-meta-symbol");
  metaName.textContent = displayName;
  metaSymbol.textContent = displaySymbol;
  metaName.classList.toggle("unavailable", Boolean(token.nameUnavailable));
  metaSymbol.classList.toggle("unavailable", Boolean(token.symbolUnavailable));
  $("detail-token-contract").textContent = token.contract;
  const assetName = String(token.assetName || "").trim();
  $("detail-token-asset").textContent = assetName;
  $("detail-token-asset-row").classList.toggle("hidden", !assetName);
  const decimals = typeof token.decimals === "number" && Number.isFinite(token.decimals) && token.decimals >= 0 ? token.decimals : null;
  const decimalsEl = $("detail-token-decimals");
  decimalsEl.textContent = decimals === null ? tr("Unavailable") : String(decimals);
  decimalsEl.classList.toggle("unavailable", decimals === null);
  const balanceEl = $("detail-token-balance");
  const balanceAvailable = !token.balanceUnavailable;
  balanceEl.textContent = balanceAvailable ? formatAmount(token.balance, decimals ?? 0) : "Unavailable";
  balanceEl.classList.toggle("unavailable", !balanceAvailable);
  const tokenUri = String(token.tokenUri || "").trim();
  const tokenUriUnavailable = Boolean(token.tokenUriUnavailable);
  const tokenUriEl = $("detail-token-uri");
  tokenUriEl.textContent = tokenUriUnavailable ? tr("Unavailable") : tokenUri || tr("None");
  tokenUriEl.classList.toggle("unavailable", tokenUriUnavailable);
  $("detail-token-balance-note").textContent = "";
  $("detail-token-note").textContent = "";
  const removeButton = $("btn-token-remove");
  if (removeButton.dataset.confirming === "1") {
    clearTimeout(Number(removeButton.dataset.confirmTimer));
    delete removeButton.dataset.confirming;
    delete removeButton.dataset.confirmTimer;
    removeButton.classList.remove("confirming");
    removeButton.textContent = "Remove token";
  }
}

export async function refreshTokenDetail() {
  const token = activeToken(state.detailToken);
  const account = activeAccount();
  const network = activeNetwork();
  if (!token || !account) return;
  const previousImage = token.image;
  const button = $("btn-token-refresh");
  const metadataNote = $("detail-token-note");
  const balanceNote = $("detail-token-balance-note");
  setButtonBusy(button, true);
  metadataNote.textContent = "";
  balanceNote.textContent = "";
  try {
    const [metadataResult, balanceResult] = await Promise.allSettled([
      adicityMetadata.getTokenMetadata(token.contract, network, { refresh: true }),
      adicityMetadata.getTokenBalance(token.contract, account.address, network),
    ]);
    let metadataError = "";
    let balanceError = "";
    if (metadataResult.status === "fulfilled") {
      const info = metadataResult.value;
      invalidateCachedImage(previousImage, info.image);
      Object.assign(token, {
        name: info.name,
        nameUnavailable: info.nameUnavailable,
        symbol: info.symbol,
        symbolUnavailable: info.symbolUnavailable,
        decimals: info.decimals,
        image: info.image,
        tokenUri: info.tokenUri,
        tokenUriUnavailable: info.tokenUriUnavailable,
      });
    } else {
      metadataError = errorMessage(metadataResult.reason) || "Unable to refresh metadata.";
    }
    if (balanceResult.status === "fulfilled") {
      const info = balanceResult.value;
      Object.assign(token, {
        balance: info.balance,
        balanceUnavailable: info.balanceUnavailable,
        balanceIssue: info.balanceIssue,
      });
      if (info.balanceUnavailable) balanceError = info.balanceIssue || "Unable to refresh balance.";
    } else {
      balanceError = errorMessage(balanceResult.reason) || "Unable to refresh balance.";
    }
    renderTokenDetail();
    renderDashboard();
    metadataNote.textContent = metadataError;
    balanceNote.textContent = balanceError;
  } catch (err) {
    metadataNote.textContent = errorMessage(err) || "Unable to refresh metadata.";
  } finally {
    setButtonBusy(button, false);
  }
}
