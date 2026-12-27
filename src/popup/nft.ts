import * as adicityNft from "../nft";
import { identiconDataUri } from "../avatar-hash";
import { displayName, tr } from "../i18n";
import { state } from "./state";
import { storage } from "./storage";
import { formatAmount } from "./format";
import { populateAddressBookSelect } from "./address-book";
import { fetchBalances, registerNftCollectionsRenderer, renderDashboard } from "./dashboard";
import {
  COLLECTIBLE_COLLECTIONS_KEY,
  findNftCollection,
  findNftItem,
  loadNftCollectionImage,
  loadNftCollectionStore,
  mapLimit,
  nftCollectionKey,
  nftCollectionName,
  parseNftCollectionEntry,
} from "./data";
import { $ } from "./dom";
import { invalidateCachedImage, setSafeImageSource } from "./images";
import {
  activeAccount,
  activeNetwork,
  errorMessage,
  makeEmptyState,
  setButtonBusy,
  setDashboardTab,
  showError,
  showToast,
  showView,
} from "./ui";
export function renderNftCollections() {
  const list = $("nft-collection-list");
  if (!list) return;
  if (state.nftStatus === "error") {
    list.className = "";
    list.replaceChildren(makeEmptyState("Unable to load collections", ""));
    return;
  }
  if (state.nftStatus !== "ready") {
    list.className = "";
    list.replaceChildren(makeEmptyState("Loading collections…", ""));
    return;
  }
  if (!state.nftCollections.length) {
    list.className = "empty-state";
    list.textContent = "";
    const title = document.createElement("div");
    title.className = "empty-title";
    title.textContent = "No collectibles";
    const desc = document.createElement("div");
    desc.className = "empty-desc";
    desc.textContent = "Add a collection to view its collectibles.";
    list.append(title, desc);
    return;
  }
  list.className = "token-list";
  list.textContent = "";
  for (const col of state.nftCollections) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "token-row token-row-clickable";
    const left = document.createElement("div");
    left.className = "token-left";
    const img = document.createElement("img");
    img.className = "nft-collection-cover";
    img.alt = nftCollectionName(col);
    const fallback = identiconDataUri(col.contract, "circle", 48);
    setSafeImageSource(img, col.coverImage, fallback);
    const meta = document.createElement("div");
    meta.className = "token-meta";
    const nameEl = document.createElement("div");
    nameEl.className = "token-name";
    nameEl.textContent = nftCollectionName(col);
    const subEl = document.createElement("div");
    subEl.className = "token-sub";
    if (col.error) subEl.textContent = "Unable to load holdings";
    else subEl.textContent = tr("{count} owned", { count: col.count ?? 0 });
    meta.append(nameEl, subEl);
    left.append(img, meta);
    row.append(left);
    row.addEventListener("click", () => openNftCollection(col.key));
    list.appendChild(row);
  }
}

registerNftCollectionsRenderer(renderNftCollections);

/** @param {any} item */
export function nftFallbackImage(item: any) {
  return identiconDataUri(item.contract + "::" + item.assetName + "::" + item.tokenId, "circle", 240);
}

/** @param {unknown} value */
export function formatNftAttributeValue(value: unknown) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/** @param {HTMLButtonElement | null} button @param {string} label */
export function resetConfirmButton(button: HTMLButtonElement | null, label: string) {
  if (!button || button.dataset.confirming !== "1") return;
  clearTimeout(Number(button.dataset.confirmTimer));
  delete button.dataset.confirming;
  delete button.dataset.confirmTimer;
  button.classList.remove("confirming");
  button.textContent = label;
}

/** @param {string} key */
export function openNftCollection(key: string) {
  const col = findNftCollection(key);
  if (!col) return;
  state.detailNftCollection = key;
  renderNftCollectionDetail();
  showView("view-nft-collection");
  if (!col.itemsLoaded && !col.itemsLoading && !col.error) {
    void loadNftCollectionItems(col);
  }
}

/** @param {any} col */
export function renderNftGrid(col: any) {
  const grid = $("nft-grid");
  if (!grid) return;
  grid.textContent = "";
  if (col.itemsLoading) {
    grid.className = "nft-grid empty";
    grid.append(makeEmptyState("Loading collectibles…", "Fetching owned collectibles."));
    return;
  }
  if (col.error && !col.itemsLoaded) {
    grid.className = "nft-grid empty";
    grid.append(makeEmptyState("Unable to load collectibles", ""));
    return;
  }
  if (!col.itemsLoaded) {
    grid.className = "nft-grid empty";
    grid.append(makeEmptyState("Loading collectibles…", ""));
    return;
  }
  if (!col.items || !col.items.length) {
    grid.className = "nft-grid empty";
    grid.append(makeEmptyState("No collectibles owned", "Collectibles held by this account in this collection will appear here."));
    return;
  }
  grid.className = "nft-grid";
  for (const item of col.items) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "nft-card";
    const img = document.createElement("img");
    img.className = "nft-card-image";
    img.loading = "lazy";
    img.alt = item.name || nftCollectionName(col);
    const fallback = nftFallbackImage(item);
    setSafeImageSource(img, item.image, fallback);
    const body = document.createElement("div");
    body.className = "nft-card-body";
    const nameEl = document.createElement("div");
    nameEl.className = "nft-card-name";
    nameEl.textContent = item.name || nftCollectionName(col) + " #" + item.tokenId;
    const idEl = document.createElement("div");
    idEl.className = "nft-card-id";
    idEl.textContent = "#" + item.tokenId;
    body.append(nameEl, idEl);
    card.append(img, body);
    card.addEventListener("click", () => openNftDetail(col.key, item.tokenId));
    grid.appendChild(card);
  }
}

export function renderNftCollectionDetail() {
  const col = findNftCollection(state.detailNftCollection);
  if (!col) {
    setDashboardTab("nfts");
    showView("view-dashboard");
    return;
  }
  $("nft-collection-name").textContent = nftCollectionName(col);
  $("nft-collection-contract").textContent = col.contract;
  const assetName = String(col.assetName || "").trim();
  $("nft-collection-asset").textContent = assetName;
  $("nft-collection-asset-row").classList.toggle("hidden", !assetName);
  const ownedEl = $("nft-collection-owned");
  const ownedAvailable = !col.holdingsUnavailable;
  ownedEl.textContent = ownedAvailable ? String(col.count ?? (col.tokenIds ? col.tokenIds.length : 0)) : tr("Unavailable");
  ownedEl.classList.toggle("unavailable", !ownedAvailable);
  $("nft-collection-meta-name").textContent = nftCollectionName(col);
  const collectionInfo = col.collectionInfo;
  const collectionDescription = String(collectionInfo?.description || "");
  $("nft-collection-meta-description").textContent = collectionDescription;
  $("nft-collection-description-row").classList.toggle("hidden", !collectionDescription.trim());
  const collectionUri = String(collectionInfo?.uri || "").trim();
  $("nft-collection-meta-uri").textContent = collectionUri;
  $("nft-collection-uri-row").classList.toggle("hidden", !collectionUri);
  const cover = $("nft-collection-cover");
  const fallback = identiconDataUri(col.contract, "circle", 56);
  setSafeImageSource(cover, col.coverImage, fallback);
  const note = $("nft-collection-note");
  if (note) {
    if (col.error) note.textContent = col.error;
    else if (col.itemsLoading) note.textContent = "Loading collectibles…";
    else note.textContent = "";
  }
  renderNftGrid(col);
  resetConfirmButton($("btn-nft-collection-remove"), "Remove collection");
}

/** @param {any} col */
export async function loadNftCollectionItems(col: any) {
  if (col.itemsLoading) return;
  const acct = activeAccount();
  const network = activeNetwork();
  if (!acct) return;
  col.itemsLoading = true;
  renderNftCollectionDetail();
  try {
    const tokenIds = col.tokenIds || [];
    const items = await mapLimit(tokenIds, 4, async (tokenId: string) => {
      try {
        return await adicityNft.getNftInfo(col.contract, col.assetName, tokenId, acct.address, network);
      } catch (err) {
        return {
          contract: col.contract,
          assetName: col.assetName,
          tokenId,
          owner: acct.address,
          ownerUnavailable: true,
          ownerMissing: false,
          tokenUri: null,
          tokenUriUnavailable: true,
          metadata: null,
          name: nftCollectionName(col) + " #" + tokenId,
          description: "",
          image: null,
          attributes: [],
          externalUrl: null,
          animationUrl: null,
          validMetadata: false,
          issues: [err instanceof Error ? errorMessage(err) : String(err)],
        };
      }
    });
    col.items = items;
    col.itemsLoaded = true;
  } catch (err) {
    col.items = [];
    col.itemsLoaded = true;
    col.error = err instanceof Error ? errorMessage(err) : String(err);
  } finally {
    col.itemsLoading = false;
    if (state.detailNftCollection === col.key) renderNftCollectionDetail();
  }
}

export async function refreshNftCollectionDetail() {
  const col = findNftCollection(state.detailNftCollection);
  const acct = activeAccount();
  const network = activeNetwork();
  if (!col || !acct) return;
  const button = $("btn-nft-collection-refresh");
  const note = $("nft-collection-note");
  setButtonBusy(button, true);
  if (note) note.textContent = "";
  try {
    const previousCover = col.coverImage;
    let tokenIds;
    try {
      tokenIds = await adicityNft.getNftHoldings(col.contract, col.assetName, acct.address, network);
    } catch (err) {
      col.holdingsUnavailable = true;
      throw err;
    }
    col.holdingsUnavailable = false;
    col.tokenIds = tokenIds;
    col.count = tokenIds.length;
    col.error = null;
    col.items = [];
    col.itemsLoaded = false;
    col.itemsLoading = false;
    const coverImage = await loadNftCollectionImage(col, network, acct.address, true);
    col.coverImage = coverImage || identiconDataUri(col.contract, "circle", 48);
    invalidateCachedImage(previousCover, col.coverImage);
    renderDashboard();
    if (tokenIds.length) await loadNftCollectionItems(col);
    else renderNftCollectionDetail();
  } catch (err) {
    col.error = err instanceof Error ? errorMessage(err) : String(err);
    renderNftCollectionDetail();
  } finally {
    setButtonBusy(button, false);
  }
}

export function renderNftDetail() {
  if (!state.detailNft) return;
  const col = findNftCollection(state.detailNft.collectionKey);
  const item = col ? findNftItem(col, state.detailNft.tokenId) : null;
  if (!col || !item) return;
  const acct = activeAccount();
  const image = $("nft-detail-image");
  const fallback = nftFallbackImage(item);
  setSafeImageSource(image, item.image, fallback);
  const displayName = item.name || item.tokenId;
  $("nft-detail-name").textContent = displayName;
  $("nft-detail-collection").textContent = nftCollectionName(col);
  $("nft-detail-meta-name").textContent = displayName;
  const ownerEl = $("nft-detail-owner");
  const ownerUnavailable = Boolean(item.ownerUnavailable);
  ownerEl.textContent = ownerUnavailable ? tr("Unavailable") : item.ownerMissing ? tr("None") : item.owner || tr("None");
  ownerEl.classList.toggle("unavailable", ownerUnavailable);
  $("nft-detail-token-id").textContent = "#" + item.tokenId;
  $("nft-detail-contract").textContent = item.contract;
  $("nft-detail-asset").textContent = item.assetName;
  const description = String(item.description || "");
  $("nft-detail-description").textContent = description;
  $("nft-detail-description-row").classList.toggle("hidden", !description.trim());
  const tokenUri = String(item.tokenUri || "").trim();
  const tokenUriUnavailable = Boolean(item.tokenUriUnavailable) && !tokenUri;
  const tokenUriEl = $("nft-detail-uri");
  tokenUriEl.textContent = tokenUriUnavailable ? tr("Unavailable") : tokenUri || tr("None");
  tokenUriEl.classList.toggle("unavailable", tokenUriUnavailable);
  const externalRow = $("nft-detail-external-row");
  const external = $("nft-detail-external");
  external.textContent = "";
  if (item.externalUrl) {
    const link = document.createElement("a");
    link.href = item.externalUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = item.externalUrl;
    external.appendChild(link);
    externalRow.classList.remove("hidden");
  } else {
    externalRow.classList.add("hidden");
  }
  const mediaRow = $("nft-detail-media-row");
  const media = $("nft-detail-media");
  media.textContent = "";
  if (item.animationUrl) {
    const link = document.createElement("a");
    link.href = item.animationUrl;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = item.animationUrl;
    media.appendChild(link);
    mediaRow.classList.remove("hidden");
  } else {
    mediaRow.classList.add("hidden");
  }
  const attrsWrap = $("nft-detail-attributes-wrap");
  const attrs = $("nft-detail-attributes");
  attrs.textContent = "";
  if (item.attributes && item.attributes.length) {
    attrsWrap.classList.remove("hidden");
    for (const attr of item.attributes) {
      const row = document.createElement("div");
      row.className = "nft-attribute";
      const key = document.createElement("div");
      key.className = "nft-attribute-key";
      key.textContent = attr.trait_type || "Trait";
      const value = document.createElement("div");
      value.className = "nft-attribute-value";
      value.textContent = formatNftAttributeValue(attr.value);
      row.append(key, value);
      attrs.appendChild(row);
    }
  } else {
    attrsWrap.classList.add("hidden");
  }
  const sendButton = $("btn-nft-send");
  const ownerKnown = !item.ownerUnavailable && !item.ownerMissing;
  const owned = ownerKnown && item.owner === acct?.address;
  if (sendButton) {
    sendButton.disabled = !owned;
    sendButton.title = owned || !ownerKnown ? "" : "This account does not own this collectible";
  }
  $("nft-detail-note").textContent = "";
}

/** @param {string} collectionKey @param {string} tokenId */
export function openNftDetail(collectionKey: string, tokenId: string) {
  const col = findNftCollection(collectionKey);
  if (!col || !findNftItem(col, tokenId)) return;
  state.detailNft = { collectionKey, tokenId };
  renderNftDetail();
  showView("view-nft-detail");
}

export async function refreshNftDetail() {
  if (!state.detailNft) return;
  const col = findNftCollection(state.detailNft.collectionKey);
  const acct = activeAccount();
  const network = activeNetwork();
  if (!col || !acct) return;
  const index = (col.items || []).findIndex((item: any) => item.tokenId === state.detailNft.tokenId);
  if (index < 0) return;
  const button = $("btn-nft-refresh");
  const note = $("nft-detail-note");
  setButtonBusy(button, true);
  if (note) note.textContent = "";
  try {
    const previousImage = col.items[index].image;
    const info = await adicityNft.getNftInfo(col.contract, col.assetName, state.detailNft.tokenId, acct.address, network, {
      refresh: true,
    });
    invalidateCachedImage(previousImage, info.image);
    col.items[index] = info;
    renderNftDetail();
  } catch (err) {
    if (note) note.textContent = err instanceof Error ? errorMessage(err) : String(err);
  } finally {
    setButtonBusy(button, false);
  }
}

export function renderSendReview() {
  const review = state.sendReview;
  if (!review) return;
  $("send-review-asset").textContent = review.assetLabel;
  $("send-review-amount").textContent = review.amountLabel;
  $("send-review-recipient").textContent = review.recipientBns ? `${review.recipientBns} → ${review.recipient}` : review.recipient;
  $("send-review-account").textContent = `${displayName(review.accountName)} · ${review.accountAddress}`;
  $("send-review-network").textContent = tr(review.network === "mainnet" ? "Mainnet" : "Testnet");
  let feeText =
    review.feePreview === null ? tr("Unable to estimate the network fee.") : `${formatAmount(String(review.feePreview), 6)} STX`;
  if (review.feeMode === "custom") {
    feeText += ` · ${tr("Custom")}`;
  } else {
    const priority = review.feePriority === "high" ? "High" : review.feePriority === "standard" ? "Standard" : "Low";
    feeText += ` · ${tr(priority)}`;
    if (review.feePreview !== null) feeText += ` · ${tr("Estimated")}`;
  }
  $("send-review-fee").textContent = feeText;
}

/** @param {any} review */
export function showSendReview(review: any) {
  state.sendReview = review;
  renderSendReview();
  showError("send-review-error", "");
  showView("view-send-review");
}

export function openNftSend() {
  if (!state.detailNft) return;
  const col = findNftCollection(state.detailNft.collectionKey);
  const item = col ? findNftItem(col, state.detailNft.tokenId) : null;
  const network = activeNetwork();
  if (!col || !item || !activeAccount()) return;
  state.nftSendTarget = { collectionKey: col.key, tokenId: item.tokenId };
  const fallback = nftFallbackImage(item);
  const image = $("nft-send-preview-image");
  setSafeImageSource(image, item.image, fallback);
  $("nft-send-preview-name").textContent = item.name || item.tokenId;
  $("nft-send-preview-collection").textContent = nftCollectionName(col) + " · #" + item.tokenId;
  $("nft-send-recipient").value = "";
  $("nft-send-recipient").dispatchEvent(new Event("input", { bubbles: true }));
  populateAddressBookSelect("nft-send-address-book", "nft-send-address-book-group", network);
  $("nft-send-fee-priority").value = "low";
  $("nft-send-custom-fee").value = "";
  $("nft-send-custom-fee").classList.add("hidden");
  $("nft-send-network-label").textContent = network === "mainnet" ? "Mainnet" : "Testnet";
  showError("nft-send-error", "");
  showView("view-send-nft");
}

/** @param {string} contract @param {string} assetName */
export async function saveNftCollection(contract: string, assetName: string) {
  const network = activeNetwork();
  if (!activeAccount()) throw new Error("Account not found");
  const stored = await loadNftCollectionStore();
  const entries = stored[network] || [];
  const key = nftCollectionKey(contract, assetName);
  const filtered = entries.filter((entry: any) => {
    const parsed = parseNftCollectionEntry(entry);
    return !(parsed.contract === contract && parsed.assetName === assetName);
  });
  filtered.push(key);
  stored[network] = filtered;
  await storage.setLocal(COLLECTIBLE_COLLECTIONS_KEY, stored);
  await fetchBalances();
  setDashboardTab("nfts");
  showToast("Collection added");
  showView("view-dashboard");
}
