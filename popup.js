import * as adicityWallet from "./wallet-api.js";
import * as adicityMetadata from "./metadata-api.js";
import * as adicityBalanceFormat from "./balance-format-api.js";
import * as adicityAssetHoldings from "./asset-holdings-api.js";
import * as adicitySend from "./send-api.js";
import * as adicityNft from "./nft-api.js";
import * as adicityRpc from "./rpc-api.js";
import * as adicityGateways from "./gateways-api.js";
import * as adicityAddressBook from "./address-book-api.js";
import * as adicityClarityCache from "./clarity-cache-api.js";
import * as adicityImageStore from "./image-store-api.js";
import * as adicitySitePermissions from "./site-permissions-api.js";
import {
  ACTIVITY_PAGE_LIMIT,
  ADDRESS_BOOK_IMPORTED_IDS_KEY,
  AUTOLOCK_KEY,
  AUTOLOCK_MINUTES,
  DEFAULT_AUTOLOCK_MINUTES,
  IMAGE_FAILURE_TTL_MS,
  MAX_CACHED_IMAGES,
  MIN_PASSWORD_LENGTH,
  SESSION_EXPIRES_KEY,
  THEME_KEY,
} from "./constants-api.js";
import { identiconDataUri } from "./avatar-hash-api.js";
import { normalizeActivityPage } from "./activity-api.js";
import { bindLanguageSwitch, currentLanguage, displayName, getStoredLanguage, markLanguageButtons, startDomTranslations, tr } from "./i18n-api.js";
import * as adicityBns from "./bns-api.js";
import * as adicitySip018 from "./sip018-api.js";
const TOKENS_KEY = "adicity.tokens";
const COLLECTIBLE_COLLECTIONS_KEY = "adicity.nftcollections";

const DEFAULT_TOKENS = {
  mainnet: ["SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token"],
  testnet: ["SN3VMHXEN64ZZF71JQ5VESXDWTR301XTTXGF4J8F1.sbtc-token::sbtc-token"],
};
const DEFAULT_NFT_COLLECTIONS = adicityBns.defaultBnsCollections();

// --- Storage Adapter ---
const storage = (() => {
  const api = browser.storage;
  if (api?.local && api?.session) {
    return {
      /** @param {string} key */
      async getLocal(key) {
        const res = await api.local.get(key);
        return res[key];
      },
      /** @param {string} key @param {any} val */
      async setLocal(key, val) {
        await api.local.set({ [key]: val });
      },
      /** @param {string | string[]} keys */
      async getSession(keys) {
        return api.session.get(keys);
      },
      /** @param {string | string[]} keys */
      async removeSession(keys) {
        await api.session.remove(keys);
      },
    };
  }
  return {
    /** @param {string} key */
    async getLocal(key) {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : undefined;
    },
    /** @param {string} key @param {any} val */
    async setLocal(key, val) {
      localStorage.setItem(key, JSON.stringify(val));
    },
    /** @param {string | string[]} keys */
    async getSession(keys) {
      /** @type {Record<string, any>} */
      const out = {};
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        const raw = sessionStorage.getItem(k);
        if (raw !== null) out[k] = JSON.parse(raw);
      }
      return out;
    },
    /** @param {string | string[]} keys */
    async removeSession(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        sessionStorage.removeItem(k);
      }
    },
  };
})();

/** @returns {"dark" | "light"} */
function getStoredTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/** @param {"dark" | "light"} theme */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelectorAll("[data-set-theme]").forEach((button) => {
    const active = button.getAttribute("data-set-theme") === theme;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

/** @param {string} theme */
function setTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // The switch still works in this window if storage is unavailable.
  }
  applyTheme(next);
}

function bindThemeSwitch() {
  applyTheme(getStoredTheme());
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-set-theme]") : null;
    if (!target) return;
    setTheme(target.getAttribute("data-set-theme") || "dark");
  });
  window.addEventListener("storage", (event) => {
    if (event.key === THEME_KEY) applyTheme(getStoredTheme());
  });
}

/** @param {string} addr */
function shortAddress(addr) {
  if (!addr || addr.length < 12) return addr || "";
  return `${addr.slice(0, 6)}...${addr.slice(-5)}`;
}

const imageLoadTokens = new WeakMap();
/** @type {Map<string, { objectUrl: string }>} */
const cachedImages = new Map();
/** @type {Map<string, Promise<string>>} */
const pendingImages = new Map();
/** @type {Map<string, number>} */
const failedImages = new Map();
const invalidatedImages = new Set();
/** @type {Set<string>} */
const imageObjectUrls = new Set();
let imageTrimScheduled = false;
let imageCacheGeneration = 0;

window.addEventListener("pagehide", () => {
  for (const objectUrl of imageObjectUrls) URL.revokeObjectURL(objectUrl);
  imageObjectUrls.clear();
  cachedImages.clear();
  pendingImages.clear();
  failedImages.clear();
  invalidatedImages.clear();
  clearUnlockPasswordField();
  clearAddFormSecrets();
  clearSettingsSecrets();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") clearRevealedSecrets();
});

/** @param {...(string | null | undefined)} sources */
function invalidateCachedImage(...sources) {
  for (const source of sources) {
    if (typeof source !== "string" || !source || source.startsWith("data:")) continue;
    cachedImages.delete(source);
    pendingImages.delete(source);
    failedImages.delete(source);
    invalidatedImages.add(source);
  }
}

/** @param {string} objectUrl */
function imageObjectUrlInUse(objectUrl) {
  return Array.from(document.querySelectorAll("img")).some((img) => img.getAttribute("src") === objectUrl);
}

function trimImageCache() {
  while (cachedImages.size > MAX_CACHED_IMAGES) {
    const oldest = cachedImages.entries().next().value;
    if (!oldest) return;
    const [source, entry] = oldest;
    cachedImages.delete(source);
    if (!imageObjectUrlInUse(entry.objectUrl)) {
      imageObjectUrls.delete(entry.objectUrl);
      URL.revokeObjectURL(entry.objectUrl);
    }
  }
}

function scheduleImageCacheTrim() {
  if (imageTrimScheduled) return;
  imageTrimScheduled = true;
  window.setTimeout(() => {
    imageTrimScheduled = false;
    trimImageCache();
  }, 0);
}

async function clearImageCache() {
  imageCacheGeneration += 1;
  for (const source of cachedImages.keys()) invalidatedImages.add(source);
  cachedImages.clear();
  pendingImages.clear();
  failedImages.clear();
  await adicityImageStore.clearImageStore();
}

/** @param {string} source @returns {Promise<string>} */
function loadImageObjectUrl(source) {
  const cached = cachedImages.get(source);
  if (cached) {
    cachedImages.delete(source);
    cachedImages.set(source, cached);
    return Promise.resolve(cached.objectUrl);
  }
  const failedAt = failedImages.get(source);
  if (failedAt && Date.now() - failedAt < IMAGE_FAILURE_TTL_MS) {
    return Promise.reject(new Error("Image failed recently"));
  }
  const pending = pendingImages.get(source);
  if (pending) return pending;
  const noCache = invalidatedImages.delete(source);
  const generation = imageCacheGeneration;
  /** @type {Promise<string>} */
  let promise;
  const blobPromise = (async () => {
    if (!noCache) {
      try {
        const stored = await adicityImageStore.getImageBlob(source);
        if (stored) return { blob: stored, persist: false };
      } catch {
        // Persistent cache failures must not block network loading.
      }
    }
    let blob;
    try {
      blob = await adicityMetadata.fetchSafeImageBlob(source, { noCache });
    } catch (error) {
      if (noCache) {
        try {
          const stored = await adicityImageStore.getImageBlob(source);
          if (stored) return { blob: stored, persist: false };
        } catch {
          // Ignore persistent cache failures and surface the network error.
        }
      }
      throw error;
    }
    return { blob, persist: true };
  })();
  promise = blobPromise.then(async ({ blob, persist }) => {
    if (persist && generation === imageCacheGeneration && pendingImages.get(source) === promise) {
      try {
        await adicityImageStore.storeImageBlob(source, blob);
        if (generation !== imageCacheGeneration) {
          await adicityImageStore.deleteImages([source]);
        }
      } catch {
        // Persistent cache failures must not block display.
      }
    }
    const objectUrl = URL.createObjectURL(blob);
    imageObjectUrls.add(objectUrl);
    if (pendingImages.get(source) === promise) {
      pendingImages.delete(source);
      failedImages.delete(source);
      cachedImages.set(source, { objectUrl });
      scheduleImageCacheTrim();
    }
    return objectUrl;
  }).catch((error) => {
    if (pendingImages.get(source) === promise) {
      pendingImages.delete(source);
      failedImages.set(source, Date.now());
    }
    throw error;
  });
  pendingImages.set(source, promise);
  return promise;
}

/** @param {HTMLImageElement} img @param {string | null} source @param {string} fallback */
function setSafeImageSource(img, source, fallback) {
  const token = (imageLoadTokens.get(img) || 0) + 1;
  imageLoadTokens.set(img, token);
  img.onload = null;
  img.onerror = null;
  img.decoding = "async";
  if (!source) {
    img.src = fallback;
    return;
  }
  if (source.startsWith("data:")) {
    img.onerror = () => {
      if (imageLoadTokens.get(img) !== token) return;
      img.src = fallback;
    };
    img.src = source;
    return;
  }
  loadImageObjectUrl(source).then((objectUrl) => {
    if (imageLoadTokens.get(img) !== token) return;
    img.onerror = () => {
      if (imageLoadTokens.get(img) !== token) return;
      const cached = cachedImages.get(source);
      if (cached?.objectUrl === objectUrl) cachedImages.delete(source);
      failedImages.set(source, Date.now());
      invalidatedImages.add(source);
      void adicityImageStore.deleteImages([source]).catch(() => undefined);
      img.src = fallback;
    };
    img.src = objectUrl;
  }).catch(() => {
    if (imageLoadTokens.get(img) !== token) return;
    img.src = fallback;
  });
}

/** @param {string} raw @param {number} [decimals] */
function formatAmount(raw, decimals = 6) {
  try {
    return adicityMetadata.formatTokenAmount(raw, decimals, { groupSeparator: true });
  } catch {
    return "0";
  }
}

// Balances whose first significant digit is at or below 10^-6 use scientific
// notation even when the ordinary decimal form fits.
const DASHBOARD_SCIENTIFIC_EXPONENT = -6;

/** @type {WeakMap<HTMLElement, { raw: string, decimals: number }>} */
const dashboardBalanceData = new WeakMap();
/** @type {Set<HTMLElement>} */
const observedDashboardBalances = new Set();
const dashboardBalanceObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    if (entry.target instanceof HTMLElement) updateDashboardBalance(entry.target);
  }
});

/** @param {HTMLElement} element */
function dashboardBalanceOverflows(element) {
  return element.scrollWidth > element.clientWidth;
}

/** @param {HTMLElement} element */
function updateDashboardBalance(element) {
  const data = dashboardBalanceData.get(element);
  if (!data || !element.isConnected || element.clientWidth === 0) return;
  const normal = formatAmount(data.raw, data.decimals);
  element.textContent = normal;
  let exponent = null;
  try {
    exponent = adicityBalanceFormat.scientificExponent(data.raw, data.decimals);
  } catch {
    exponent = null;
  }
  const lowSignificantDigit = exponent !== null && exponent <= DASHBOARD_SCIENTIFIC_EXPONENT;
  if (!lowSignificantDigit && !dashboardBalanceOverflows(element)) return;
  let precision = 1;
  try {
    precision = Math.max(1, adicityBalanceFormat.maximumSignificantDigits(data.raw));
  } catch {
    precision = 1;
  }
  // Use as many significant digits as fit; only the raw maximum is exact.
  for (let significantDigits = precision; significantDigits >= 1; significantDigits -= 1) {
    let formatted;
    try {
      formatted = adicityBalanceFormat.formatScientificAmount(
        data.raw,
        data.decimals,
        significantDigits,
        significantDigits < precision
      );
    } catch {
      break;
    }
    element.textContent = formatted;
    if (!dashboardBalanceOverflows(element)) return;
  }
}

/** @param {HTMLElement} element @param {string} raw @param {number} decimals */
function trackDashboardBalance(element, raw, decimals) {
  dashboardBalanceData.set(element, { raw, decimals });
  if (!observedDashboardBalances.has(element)) {
    observedDashboardBalances.add(element);
    dashboardBalanceObserver.observe(element);
  }
  updateDashboardBalance(element);
}

/** @param {HTMLElement} element */
function untrackDashboardBalance(element) {
  dashboardBalanceData.delete(element);
  if (observedDashboardBalances.delete(element)) dashboardBalanceObserver.unobserve(element);
}

function pruneDashboardBalances() {
  for (const element of [...observedDashboardBalances]) {
    if (element.isConnected) continue;
    observedDashboardBalances.delete(element);
    dashboardBalanceData.delete(element);
    dashboardBalanceObserver.unobserve(element);
  }
}

// --- App State ---
/**
 * @typedef {Object} PopupState
 * @property {string} generatedMnemonic
 * @property {import("./wallet-api").StoredVault | null} vault
 * @property {boolean} unlocked
 * @property {string} stxMicroBalance
 * @property {"idle" | "loading" | "ready" | "error"} stxStatus
 * @property {"idle" | "loading" | "ready" | "error"} tokensStatus
 * @property {"idle" | "loading" | "ready" | "error"} activityStatus
 * @property {"idle" | "loading" | "ready" | "error"} nftStatus
 * @property {any[]} activity
 * @property {number} activityOffset
 * @property {boolean} activityHasMore
 * @property {boolean} activityLoadingMore
 * @property {any[]} tokens
 * @property {string | null} detailToken
 * @property {any[]} nftCollections
 * @property {string | null} detailNftCollection
 * @property {any | null} detailNft
 * @property {any | null} nftSendTarget
 * @property {any | null} sendReview
 * @property {"mnemonic" | "private"} importMode
 * @property {boolean} importSetup
 * @property {any | null} renameTarget
 * @property {import("./rpc-api").RpcConfig} rpcConfig
 * @property {import("./gateways-api").GatewayConfig} gatewayConfig
 * @property {number} ttlMinutes
 * @property {import("./address-book-api").AddressBookEntry[]} addressBook
 * @property {string | null} addressBookEditId
 */
/** @type {PopupState} */
const state = {
  generatedMnemonic: "",
  vault: null,
  unlocked: false,
  stxMicroBalance: "0",
  stxStatus: "idle",
  tokensStatus: "idle",
  activityStatus: "idle",
  nftStatus: "idle",
  activity: [],
  activityOffset: 0,
  activityHasMore: false,
  activityLoadingMore: false,
  tokens: [],
  detailToken: null,
  nftCollections: [],
  detailNftCollection: null,
  detailNft: null,
  nftSendTarget: null,
  sendReview: null,
  importMode: "mnemonic",
  importSetup: false,
  renameTarget: null,
  rpcConfig: { mainnet: "", testnet: "" },
  gatewayConfig: { ipfs: "https://ipfs.io", arweave: "https://arweave.net" },
  ttlMinutes: DEFAULT_AUTOLOCK_MINUTES,
  addressBook: [],
  addressBookEditId: null,
};

/** @type {<K extends string>(id: K) => K extends keyof PopupElementMap ? PopupElementMap[K] : HTMLElement} */
const $ = (id) => /** @type {any} */ (document.getElementById(id));

let settingsSecretEpoch = 0;
/** @type {number | null} */
let revealedSecretsTimer = null;
const REVEALED_SECRET_TTL_MS = 60_000;
/** @type {number | null} */
let sessionExpiryTimer = null;

/** @param {Array<{ address: string; network: import("./wallet-api").Network }>} accounts */
async function removeSitePermissionsForAccounts(accounts) {
  if (!accounts.length) return;
  try {
    await adicitySitePermissions.removeConnectedSitePermissionsForAccounts(accounts);
  } catch {
    // Account removal has already succeeded; the site will be prompted to reconnect if cleanup fails later.
  }
}

function clearUnlockPasswordField() {
  const input = $("unlock-password");
  if (!input) return;
  input.value = "";
  input.classList.remove("is-revealed");
  const toggle = $("btn-toggle-unlock-pw");
  if (toggle) toggle.textContent = "Show";
}

function clearAddFormSecrets() {
  state.generatedMnemonic = "";
  for (const id of ["add-wallet-mnemonic", "add-wallet-private-key"]) {
    const field = /** @type {HTMLInputElement} */ ($(id));
    if (field) field.value = "";
  }
  clearAddPasswordFields();
  const saved = $("add-saved-mnemonic");
  if (saved) saved.checked = false;
  const savedRow = $("add-saved-mnemonic-row");
  if (savedRow) savedRow.classList.add("hidden");
}

function clearAddPasswordFields() {
  for (const id of ["add-password", "add-password-confirm"]) {
    const field = /** @type {HTMLInputElement} */ ($(id));
    if (field) field.value = "";
  }
}

function clearPasswordChangeFields() {
  for (const id of ["chg-old-pw", "chg-new-pw"]) {
    const field = /** @type {HTMLInputElement} */ ($(id));
    if (field) field.value = "";
  }
}

function clearRevealedSecrets() {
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

function scheduleRevealedSecretsClear() {
  if (revealedSecretsTimer !== null) window.clearTimeout(revealedSecretsTimer);
  revealedSecretsTimer = window.setTimeout(() => {
    revealedSecretsTimer = null;
    clearRevealedSecrets();
  }, REVEALED_SECRET_TTL_MS);
}

/** @param {unknown} error @returns {string} */
function errorMessage(error) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = /** @type {{ message?: unknown }} */ (error).message;
    if (typeof message === "string") return message;
  }
  return String(error);
}

function clearSettingsSecrets() {
  clearRevealedSecrets();
  for (const id of ["reveal-pw", "reveal-private-pw"]) {
    const field = /** @type {HTMLInputElement} */ ($(id));
    if (field) field.value = "";
  }
  clearPasswordChangeFields();
}

/** @returns {Promise<string | null>} */
function promptVaultPassword() {
  return new Promise((resolve) => {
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
function showView(viewId) {
  if (viewId === "view-unlock") {
    const passwordDialog = $("vault-password-dialog");
    if (passwordDialog?.open) passwordDialog.close("cancel");
    const networkDialog = $("network-switch-dialog");
    if (networkDialog?.open) networkDialog.close("cancel");
  }
  clearUnlockPasswordField();
  if (viewId !== "view-add-wallet") clearAddFormSecrets();
  if (viewId !== "view-settings") clearSettingsSecrets();
  if (viewId !== "view-sip018") clearSip018Result();
  document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
  $(viewId)?.classList.add("active");
  if (!document.querySelector("dialog[open]")) focusActiveView(viewId);
}

/** @param {string} viewId */
function focusActiveView(viewId) {
  const view = $(viewId);
  if (!view) return;
  /** @type {HTMLElement | null} */
  let target = null;
  if (viewId === "view-unlock") target = $("unlock-password");
  else if (viewId === "view-language") target = /** @type {HTMLElement | null} */ (view.querySelector("button"));
  target?.focus({ preventScroll: true });
}

function clearSip018Result() {
  const result = $("sip018-result");
  if (!result) return;
  result.classList.add("hidden");
  $("sip018-signature").textContent = "";
  $("sip018-public-key").textContent = "";
}

function openSip018View() {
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
function bindBnsRecipientHint(inputId, hintId) {
  const input = /** @type {HTMLInputElement | null} */ ($(inputId));
  const hint = /** @type {HTMLElement | null} */ ($(hintId));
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

/** @param {import("./wallet-api").Network} nextNetwork */
function confirmNetworkSwitch(nextNetwork) {
  const dialog = $("network-switch-dialog");
  $("network-switch-message").textContent = tr("This account uses {network}. Switching will change the active network.", {
    network: tr(nextNetwork === "mainnet" ? "Mainnet" : "Testnet"),
  });
  return new Promise((resolve) => {
    const onClose = () => {
      dialog.removeEventListener("close", onClose);
      resolve(dialog.returnValue === "confirm");
    };
    dialog.returnValue = "";
    dialog.addEventListener("close", onClose);
    if (!dialog.open) dialog.showModal();
  });
}

/** @type {number | null} */
let toastTimer = null;
/** @param {string} msg */
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2000);
}

/** @param {string} elId @param {string} msg */
function showError(elId, msg) {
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
function setButtonBusy(button, busy) {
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
async function copyText(text, label = "Copied to clipboard") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    showToast("Copy unavailable");
  }
}

function activePrivateAccount() {
  const vault = state.vault;
  if (!vault?.activePrivateAccountId) return null;
  return (vault.privateAccounts || []).find((account) => account.id === vault.activePrivateAccountId) ?? null;
}

function activeWallet() {
  if (!state.vault) return null;
  if (activePrivateAccount()) return null;
  const vault = state.vault;
  if (!vault.wallets?.length) return null;
  return vault.wallets.find((w) => w.id === vault.activeWalletId) ?? vault.wallets[0];
}

function activeNetwork() {
  return activePrivateAccount()?.network ?? activeWallet()?.network ?? "mainnet";
}

/** @returns {"mainnet" | "testnet"} */
function selectedAddNetwork() {
  return $("add-wallet-network").value === "mainnet" ? "mainnet" : "testnet";
}

function activeAccount() {
  const privateAccount = activePrivateAccount();
  if (privateAccount) return privateAccount;
  const w = activeWallet();
  if (!w?.accounts?.length) return null;
  const account = w.accounts.find((a) => a.id === w.activeAccountId) ?? w.accounts[0];
  return account ? { ...account, network: w.network } : null;
}

// --- Session & Vault Operations ---
async function refreshVaultState() {
  state.vault = (await adicityWallet.getVaultView()) ?? null;
  const sess = await storage.getSession([SESSION_EXPIRES_KEY]);
  const expiresAt = sess[SESSION_EXPIRES_KEY];
  state.unlocked = typeof expiresAt === "number" && Date.now() <= expiresAt && Boolean(state.vault);
  scheduleSessionExpiry(expiresAt);
  if (state.unlocked) scheduleImportedAddressCollection();
}

/** @param {string} mnemonic @param {string} password @param {import("./wallet-api").Network} network @param {string} [walletName] */
async function createVault(mnemonic, password, network, walletName) {
  await adicityWallet.createVault(mnemonic, password, network, walletName?.trim() || undefined);
  await touchUiSession();
  await refreshVaultState();
}

/** @param {string} password */
async function unlockVault(password) {
  await adicityWallet.unlockVault(password);
  await touchUiSession();
  await refreshVaultState();
}

async function lockVault() {
  await adicityWallet.lockVault();
  scheduleSessionExpiry(undefined);
  state.unlocked = false;
  state.sendReview = null;
  $("unlock-password").value = "";
  showError("unlock-error", "");
  showView("view-unlock");
}

// --- Network & Asset Fetching ---
function importMnemonicIsGenerated() {
  return Boolean(state.generatedMnemonic) &&
    $("add-wallet-mnemonic").value.trim() === state.generatedMnemonic;
}

function syncGeneratedMnemonicUi() {
  const generated = importMnemonicIsGenerated();
  $("add-saved-mnemonic-row").classList.toggle("hidden", !generated);
  if (!generated) $("add-saved-mnemonic").checked = false;
}

/** @param {string | undefined} mode */
function setImportMode(mode) {
  state.importMode = mode === "private" ? "private" : "mnemonic";
  const isMnemonic = state.importMode === "mnemonic";
  /** @type {NodeListOf<HTMLButtonElement>} */
  const secretTypeButtons = document.querySelectorAll("#add-secret-type .seg-btn");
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
    ? (isMnemonic ? "Set up wallet" : "Set up account")
    : (isMnemonic ? "Add wallet" : "Import account");
  let submitLabel = isMnemonic ? "Add wallet" : "Import account";
  if (state.importSetup) submitLabel = isMnemonic ? "Create wallet and unlock" : "Import account and unlock";
  $("btn-add-wallet-submit").textContent = submitLabel;
  syncGeneratedMnemonicUi();
}

/** @param {boolean} isSetup @param {"mnemonic" | "private"} [mode] */
function openAddOrImport(isSetup, mode = "mnemonic") {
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
  showError("add-wallet-error", "");
  setImportMode(mode);
  showView("view-add-wallet");
}

function openDeriveAccountView() {
  $("add-account-index").value = "0";
  $("add-address-index").value = "0";
  $("add-account-change").value = "0";
  $("add-account-name").value = "";
  updateAddAccountPath();
  showError("add-account-error", "");
  showView("view-add-account");
}


/** @returns {Promise<Record<import("./wallet-api").Network, string[]>>} */
async function loadTokenStore() {
  const current = await storage.getLocal(TOKENS_KEY);
  return current ?? { mainnet: [...DEFAULT_TOKENS.mainnet], testnet: [...DEFAULT_TOKENS.testnet] };
}

/** @param {string} contract @param {string} assetName */
function nftCollectionKey(contract, assetName) {
  return `${contract}::${assetName || ""}`;
}

/** @param {string} entry @returns {{ contract: string; assetName: string }} */
function parseNftCollectionEntry(entry) {
  const [contract, assetName = ""] = String(entry).split("::");
  return { contract, assetName };
}

/** @returns {Promise<Record<import("./wallet-api").Network, string[]>>} */
async function loadNftCollectionStore() {
  const current = await storage.getLocal(COLLECTIBLE_COLLECTIONS_KEY);
  return current && typeof current === "object"
    ? current
    : { mainnet: [...DEFAULT_NFT_COLLECTIONS.mainnet], testnet: [...DEFAULT_NFT_COLLECTIONS.testnet] };
}

/**
 * @template T
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<any>} fn
 * @returns {Promise<any[]>}
 */
async function mapLimit(items, limit, fn) {
  /** @type {any[]} */
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

/** @param {import("./wallet-api").Network} network @param {{ address: string }} acct */
async function loadNftCollections(network, acct) {
  const stored = await loadNftCollectionStore();
  const keys = (stored[network] || []).map(parseNftCollectionEntry).filter((item) => item.contract);
  /** @type {any[]} */
  const collections = keys.map((item) => ({
    ...item,
    key: nftCollectionKey(item.contract, item.assetName),
    tokenIds: [],
    count: 0,
    coverImage: identiconDataUri(item.contract, "circle", 48),
    collectionInfo: null,
    holdingsUnavailable: false,
    error: null,
    items: [],
    itemsLoaded: false,
    itemsLoading: false,
  }));

  await Promise.all(collections.map(async (col) => {
    try {
      col.tokenIds = await adicityNft.getNftHoldings(col.contract, col.assetName, acct.address, network);
      col.count = col.tokenIds.length;
      col.holdingsUnavailable = false;
    } catch (err) {
      col.error = err instanceof Error ? errorMessage(err) : String(err);
      col.holdingsUnavailable = true;
    }
    const coverImage = await loadNftCollectionImage(col, network, acct.address);
    col.coverImage = coverImage || identiconDataUri(col.contract, "circle", 48);
  }));

  return collections;
}

/**
 * @param {any} col
 * @param {import("./wallet-api").Network} network
 * @param {string} owner
 * @param {boolean} [refresh]
 * @returns {Promise<string | null>}
 */
async function loadNftCollectionImage(col, network, owner, refresh = false) {
  let info = null;
  try {
    info = await adicityNft.getNftCollectionInfo(col.contract, network, { refresh });
  } catch {
    info = null;
  }
  col.collectionInfo = info;
  if (info && info.image) return info.image;
  if (!col.tokenIds.length) return null;
  try {
    const cover = await adicityNft.getNftInfo(col.contract, col.assetName, col.tokenIds[0], owner, network, { refresh });
    return cover.image || null;
  } catch {
    return null;
  }
}

/** @param {import("./wallet-api").Network} network @param {{ address: string }} acct */
async function loadTokens(network, acct) {
  const savedEntries = (await loadTokenStore())[network] ?? [];
  const savedContracts = savedEntries.map((entry) => {
    const [contract, assetName = ""] = String(entry).split("::");
    return { contract, assetName };
  });
  const contracts = savedContracts.map((item) => item.contract);
  const [infos, balances] = await Promise.all([
    adicityMetadata.getTokensMetadata(contracts, network),
    adicityMetadata.getTokenBalances(contracts, acct.address, network),
  ]);
  const tokens = infos.map((info, index) => ({
    key: `${info.contract}::${savedContracts[index].assetName}`,
    contract: info.contract,
    assetName: savedContracts[index].assetName,
    name: info.name,
    nameUnavailable: info.nameUnavailable,
    symbol: info.symbol,
    symbolUnavailable: info.symbolUnavailable,
    decimals: info.decimals,
    balance: balances[index].balance,
    balanceUnavailable: balances[index].balanceUnavailable,
    balanceIssue: balances[index].balanceIssue,
    image: info.image,
    tokenUri: info.tokenUri,
    tokenUriUnavailable: info.tokenUriUnavailable,
  }));
  return tokens;
}

/** @param {import("./wallet-api").Network} network @param {{ address: string }} account @param {number} [offset] */
async function loadActivityPage(network, account, offset = 0) {
  const limit = ACTIVITY_PAGE_LIMIT;
  const base = await adicityRpc.getRpcUrl(network);
  const response = await adicityMetadata.fetchWithTimeout(
    `${base}/extended/v1/address/${encodeURIComponent(account.address)}/transactions_with_transfers?limit=${limit}&offset=${offset}&unanchored=false`
  );
  if (!response.ok) throw new Error(tr("Activity HTTP {status}", { status: response.status }));
  const data = await response.json();
  return normalizeActivityPage(data, offset, limit);
}

let dashboardFetchSeq = 0;

async function fetchBalances() {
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
  const load = async (task, commit) => {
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

async function loadMoreActivity() {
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
function renderDashboard() {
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
  renderNftCollections();
  renderActivity();
  pruneDashboardBalances();
}

function renderTokenList() {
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

/** @param {string} tab */
function updateTabActions(tab) {
  $("btn-go-add-token")?.classList.toggle("hidden", tab !== "assets");
  $("btn-go-add-collection")?.classList.toggle("hidden", tab !== "nfts");
}

/** @param {string} [tab] */
function setDashboardTab(tab) {
  const target = tab === "nfts" || tab === "activity" ? tab : "assets";
  /** @type {NodeListOf<HTMLButtonElement>} */
  const tabButtons = document.querySelectorAll(".tab-btn");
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

/** @param {any} col */
function nftCollectionName(col) {
  if (adicityBns.isBnsCollection(col.contract, col.assetName)) return tr("BNS names");
  const metadataName = col.collectionInfo && typeof col.collectionInfo.name === "string" ? col.collectionInfo.name.trim() : "";
  if (metadataName) return metadataName;
  return col.assetName || col.contract.split(".")[1] || col.contract;
}

function renderNftCollections() {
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

function updateActivityLoadMoreVisibility() {
  const button = $("btn-load-more-activity");
  if (!button) return;
  button.classList.toggle(
    "hidden",
    !(state.activityStatus === "ready" && state.activityHasMore && state.activity.length > 0)
  );
}

function renderActivity() {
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
    const nftEvent = Array.isArray(tx.nft_transfers) && tx.nft_transfers.length
      ? tx.nft_transfers[0]
      : (Array.isArray(tx.events) ? tx.events.find((/** @type {any} */ event) => event.event_type === "nft_transfer") : null);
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
      const label = matched ? matched.symbol : (assetId.split("::")[1] || "token");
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
    status.textContent = tx.tx_status === "success"
      ? (tx.block_time ? new Date(tx.block_time * 1000).toLocaleString(currentLanguage() === "zh" ? "zh-Hant" : "en-US") : "")
      : tx.tx_status || "pending";
    meta.append(title, sub);
    side.append(amount, status);
    row.append(icon, meta, side);
    list.appendChild(row);
  }
}

/** @param {string | null} key */
function activeToken(key) {
  return state.tokens.find((item) => item.key === key);
}

/** @param {string} key */
function openTokenDetail(key) {
  if (!activeToken(key)) return;
  state.detailToken = key;
  renderTokenDetail();
  showView("view-token-detail");
}

function renderTokenDetail() {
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
  const decimals = typeof token.decimals === "number" && Number.isFinite(token.decimals) && token.decimals >= 0
    ? token.decimals
    : null;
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

async function refreshTokenDetail() {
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


/** @param {string} titleText @param {string} descText */
function makeEmptyState(titleText, descText) {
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

/** @param {string | null} key */
function findNftCollection(key) {
  return state.nftCollections.find((col) => col.key === key) || null;
}

/** @param {any} collection @param {string} tokenId */
function findNftItem(collection, tokenId) {
  return (collection?.items || []).find((/** @type {any} */ item) => item.tokenId === tokenId) || null;
}

/** @param {any} item */
function nftFallbackImage(item) {
  return identiconDataUri(item.contract + "::" + item.assetName + "::" + item.tokenId, "circle", 240);
}

/** @param {unknown} value */
function formatNftAttributeValue(value) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") {
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  return String(value);
}

/** @param {HTMLButtonElement | null} button @param {string} label */
function resetConfirmButton(button, label) {
  if (!button || button.dataset.confirming !== "1") return;
  clearTimeout(Number(button.dataset.confirmTimer));
  delete button.dataset.confirming;
  delete button.dataset.confirmTimer;
  button.classList.remove("confirming");
  button.textContent = label;
}

/** @param {string} key */
function openNftCollection(key) {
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
function renderNftGrid(col) {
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
    nameEl.textContent = item.name || (nftCollectionName(col) + " #" + item.tokenId);
    const idEl = document.createElement("div");
    idEl.className = "nft-card-id";
    idEl.textContent = "#" + item.tokenId;
    body.append(nameEl, idEl);
    card.append(img, body);
    card.addEventListener("click", () => openNftDetail(col.key, item.tokenId));
    grid.appendChild(card);
  }
}

function renderNftCollectionDetail() {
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
  ownedEl.textContent = ownedAvailable
    ? String(col.count ?? (col.tokenIds ? col.tokenIds.length : 0))
    : tr("Unavailable");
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
async function loadNftCollectionItems(col) {
  if (col.itemsLoading) return;
  const acct = activeAccount();
  const network = activeNetwork();
  if (!acct) return;
  col.itemsLoading = true;
  renderNftCollectionDetail();
  try {
    const tokenIds = col.tokenIds || [];
    const items = await mapLimit(tokenIds, 4, async (tokenId) => {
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

async function refreshNftCollectionDetail() {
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

function renderNftDetail() {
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
  ownerEl.textContent = ownerUnavailable
    ? tr("Unavailable")
    : item.ownerMissing
      ? tr("None")
      : item.owner || tr("None");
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
function openNftDetail(collectionKey, tokenId) {
  const col = findNftCollection(collectionKey);
  if (!col || !findNftItem(col, tokenId)) return;
  state.detailNft = { collectionKey, tokenId };
  renderNftDetail();
  showView("view-nft-detail");
}

async function refreshNftDetail() {
  if (!state.detailNft) return;
  const col = findNftCollection(state.detailNft.collectionKey);
  const acct = activeAccount();
  const network = activeNetwork();
  if (!col || !acct) return;
  const index = (col.items || []).findIndex((/** @type {any} */ item) => item.tokenId === state.detailNft.tokenId);
  if (index < 0) return;
  const button = $("btn-nft-refresh");
  const note = $("nft-detail-note");
  setButtonBusy(button, true);
  if (note) note.textContent = "";
  try {
    const previousImage = col.items[index].image;
    const info = await adicityNft.getNftInfo(col.contract, col.assetName, state.detailNft.tokenId, acct.address, network, { refresh: true });
    invalidateCachedImage(previousImage, info.image);
    col.items[index] = info;
    renderNftDetail();
  } catch (err) {
    if (note) note.textContent = err instanceof Error ? errorMessage(err) : String(err);
  } finally {
    setButtonBusy(button, false);
  }
}

function renderSendReview() {
  const review = state.sendReview;
  if (!review) return;
  $("send-review-asset").textContent = review.assetLabel;
  $("send-review-amount").textContent = review.amountLabel;
  $("send-review-recipient").textContent = review.recipientBns
    ? `${review.recipientBns} → ${review.recipient}`
    : review.recipient;
  $("send-review-account").textContent = `${displayName(review.accountName)} · ${review.accountAddress}`;
  $("send-review-network").textContent = tr(review.network === "mainnet" ? "Mainnet" : "Testnet");
  let feeText = review.feePreview === null
    ? tr("Unable to estimate the network fee.")
    : `${formatAmount(String(review.feePreview), 6)} STX`;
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
function showSendReview(review) {
  state.sendReview = review;
  renderSendReview();
  showError("send-review-error", "");
  showView("view-send-review");
}

function openNftSend() {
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
async function saveNftCollection(contract, assetName) {
  const network = activeNetwork();
  if (!activeAccount()) throw new Error("Account not found");
  const stored = await loadNftCollectionStore();
  const entries = stored[network] || [];
  const key = nftCollectionKey(contract, assetName);
  const filtered = entries.filter((entry) => {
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

function addAccountPath() {
  const account = Number($("add-account-index").value);
  const addressIndex = Number($("add-address-index").value);
  const change = Number($("add-account-change").value);
  if (!Number.isInteger(account) || account < 0) throw new Error("Account index must be a non-negative integer");
  if (!Number.isInteger(addressIndex) || addressIndex < 0) throw new Error("Address index must be a non-negative integer");
  if (!Number.isInteger(change) || change < 0 || change > 1) throw new Error("Change index must be 0 or 1");
  return `m/44'/5757'/${account}'/${change}/${addressIndex}`;
}

function updateAddAccountPath() {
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
function appendListSelectButton(item, content, onSelect, current) {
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
function appendRenameButton(item, type, id, name) {
  const button = document.createElement("button");
  button.className = "item-edit";
  button.type = "button";
  button.title = type === "wallet" ? "Rename wallet" : "Rename account";
  button.setAttribute("aria-label", button.title);
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19.5 8.5l-4-4L4 16v4z"/><path d="M14.5 5.5l4 4"/></svg>';
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    openRenameView(type, id, name);
  });
  item.appendChild(button);
}

/** @param {string} selectId @param {string} groupId @param {import("./wallet-api").Network} network */
function populateAddressBookSelect(selectId, groupId, network) {
  const select = /** @type {HTMLSelectElement} */ ($(selectId));
  const group = /** @type {HTMLElement} */ ($(groupId));
  if (!select || !group) return;
  const entries = state.addressBook.filter((entry) => entry.network === network);
  select.textContent = "";
  group.classList.toggle("hidden", entries.length === 0);
  if (!entries.length) return;
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select address";
  select.appendChild(placeholder);
  for (const entry of entries) {
    const option = document.createElement("option");
    option.value = entry.address;
    option.textContent = `${entry.name} — ${shortAddress(entry.address)}`;
    select.appendChild(option);
  }
  select.value = "";
}

/** @param {string} selectId @param {string} recipientId */
function bindAddressBookSelect(selectId, recipientId) {
  const select = /** @type {HTMLSelectElement} */ ($(selectId));
  const recipient = /** @type {HTMLInputElement} */ ($(recipientId));
  select.addEventListener("change", () => {
    if (select.value) {
      recipient.value = select.value;
      recipient.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  recipient.addEventListener("input", () => {
    const account = activeAccount();
    const match = account && state.addressBook.find((entry) => entry.network === account.network && entry.address === recipient.value.trim());
    select.value = match ? match.address : "";
  });
}

function resetAddressBookForm() {
  state.addressBookEditId = null;
  $("address-book-name").value = "";
  $("address-book-address").value = "";
  $("btn-address-book-save").textContent = "Add address";
  $("btn-address-book-cancel").classList.add("hidden");
  showError("address-book-error", "");
}

/** @param {string} primaryFqdn @param {Array<{ fqdn: string }>} names */
function sortBnsNames(primaryFqdn, names) {
  return [...names].sort((left, right) => {
    if (left.fqdn === primaryFqdn) return -1;
    if (right.fqdn === primaryFqdn) return 1;
    return left.fqdn.localeCompare(right.fqdn);
  });
}

function renderAddressBookView() {
  const list = $("address-book-list");
  list.textContent = "";
  if (!state.addressBook.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No saved addresses";
    list.appendChild(empty);
    return;
  }
  for (const entry of state.addressBook) {
    const item = document.createElement("div");
    item.className = "list-item address-book-item";
    const meta = document.createElement("div");
    meta.className = "address-book-meta";
    const name = document.createElement("div");
    name.className = "token-name";
    name.textContent = entry.name;
    const detail = document.createElement("div");
    detail.className = "token-sub address-book-sub mono";
    detail.textContent = `${tr(entry.network === "mainnet" ? "Mainnet" : "Testnet")} · ${entry.address}`;
    const bnsLine = document.createElement("div");
    bnsLine.className = "token-sub address-book-bns hidden";
    meta.append(name, detail, bnsLine);
    void adicityBns.getBnsProfile(entry.address, entry.network)
      .then((profile) => {
        if (!bnsLine.isConnected || !profile.names.length) return;
        const primaryFqdn = profile.primary?.fqdn || "";
        const names = sortBnsNames(primaryFqdn, profile.names);
        bnsLine.textContent = tr("BNS: {names}", { names: names.map((name) => name.fqdn).join(", ") });
        bnsLine.classList.remove("hidden");
      })
      .catch(() => {});
    const actions = document.createElement("div");
    actions.className = "address-book-actions";
    const edit = document.createElement("button");
    edit.className = "item-edit";
    edit.type = "button";
    edit.title = "Edit address";
    edit.setAttribute("aria-label", edit.title);
    edit.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19.5 8.5l-4-4L4 16v4z"/><path d="M14.5 5.5l4 4"/></svg>';
    edit.addEventListener("click", () => {
      state.addressBookEditId = entry.id;
      $("address-book-name").value = entry.name;
      $("address-book-address").value = entry.address;
      $("btn-address-book-save").textContent = "Save";
      $("btn-address-book-cancel").classList.remove("hidden");
      showError("address-book-error", "");
      $("address-book-name").focus();
      $("address-book-name").select();
    });
    const remove = document.createElement("button");
    remove.className = "item-delete";
    remove.type = "button";
    remove.title = "Delete address";
    remove.setAttribute("aria-label", remove.title);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      requireInlineConfirm(remove, "Confirm", async () => {
        state.addressBook = await adicityAddressBook.removeAddressBookEntry(entry.id);
        if (state.addressBookEditId === entry.id) resetAddressBookForm();
        renderAddressBookView();
        showToast("Address removed");
      });
    });
    actions.append(edit, remove);
    item.append(meta, actions);
    list.appendChild(item);
  }
}

function openAddressBookView() {
  resetAddressBookForm();
  renderAddressBookView();
  showView("view-address-book");
  $("address-book-name").focus();
}

async function submitAddressBookEntry() {
  showError("address-book-error", "");
  const wasEditing = Boolean(state.addressBookEditId);
  const button = $("btn-address-book-save");
  setButtonBusy(button, true);
  try {
    const addressInput = $("address-book-address").value.trim();
    const network = activeNetwork();
    const parsedBns = adicityMetadata.isValidPrincipalOrContract(addressInput, network)
      ? null
      : adicityBns.parseBnsRecipient(addressInput);
    let address = addressInput;
    let bnsLabel = "";
    if (parsedBns) {
      const resolved = await adicityBns.resolveRecipient(addressInput, network);
      if (!resolved.bns) throw new Error("Unable to resolve BNS name");
      if (!adicityMetadata.isValidPrincipal(resolved.address, network)) {
        throw new Error("BNS name must resolve to a standard Stacks address");
      }
      address = resolved.address;
      bnsLabel = resolved.bns.fqdn;
    }
    const nameInput = $("address-book-name").value;
    state.addressBook = await adicityAddressBook.saveAddressBookEntry({
      id: state.addressBookEditId || undefined,
      name: nameInput.trim() || bnsLabel || nameInput,
      address,
    });
    resetAddressBookForm();
    renderAddressBookView();
    showToast(wasEditing ? "Address saved" : "Address added");
  } catch (err) {
    showError("address-book-error", errorMessage(err) || "Unable to save address");
  } finally {
    setButtonBusy(button, false);
  }
}

// Auto-add each imported private-key account once. Recording account IDs keeps
// later refreshes from recreating address-book entries that the user removed.
/**
 * @typedef {Object} ImportedAddressBookState
 * @property {number} version
 * @property {string[]} importedPrivateAccountIds
 */

/** @param {unknown} value @returns {ImportedAddressBookState} */
function normalizeImportedAddressBookState(value) {
  const source = value && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value) : {};
  /** @param {unknown} raw @returns {string[]} */
  const strings = (raw) => Array.isArray(raw)
    ? [...new Set(raw.map((item) => typeof item === "string" ? item.trim() : "").filter(Boolean))]
    : [];
  return {
    version: 1,
    importedPrivateAccountIds: strings(source.importedPrivateAccountIds),
  };
}

async function readImportedAddressBookState() {
  let stored;
  try {
    stored = await storage.getLocal(ADDRESS_BOOK_IMPORTED_IDS_KEY);
  } catch {
    stored = undefined;
  }
  return normalizeImportedAddressBookState(stored);
}

/** @param {ImportedAddressBookState} record */
async function saveImportedAddressBookState(record) {
  try {
    await storage.setLocal(ADDRESS_BOOK_IMPORTED_IDS_KEY, record);
  } catch {
    // A failed marker write only means the next open may retry the update.
  }
}

/** @param {Array<{ address: string, name?: string }>} candidates */
async function rememberAddressBookCandidates(candidates) {
  if (!candidates.length) return true;
  try {
    state.addressBook = await adicityAddressBook.rememberAddressBookEntries(candidates);
    if ($("view-address-book").classList.contains("active")) renderAddressBookView();
    return true;
  } catch {
    return false;
  }
}

async function collectImportedPrivateAccounts() {
  if (!state.unlocked || !state.vault) return;
  const record = await readImportedAddressBookState();
  const seen = new Set(record.importedPrivateAccountIds);
  const imported = (state.vault.privateAccounts || [])
    .filter((account) => account && !seen.has(account.id));
  if (!imported.length) return;
  const saved = await rememberAddressBookCandidates(imported.map((account) => ({ address: account.address, name: account.name })));
  if (!saved) return;
  for (const account of imported) seen.add(account.id);
  await saveImportedAddressBookState({
    version: 1,
    importedPrivateAccountIds: [...seen],
  });
}

let importedAddressCollectionRunning = false;
let importedAddressCollectionQueued = false;

function scheduleImportedAddressCollection() {
  if (!state.unlocked || !state.vault) return;
  if (importedAddressCollectionRunning) {
    importedAddressCollectionQueued = true;
    return;
  }
  importedAddressCollectionRunning = true;
  void collectImportedPrivateAccounts()
    .catch(() => {})
    .finally(() => {
      importedAddressCollectionRunning = false;
      if (importedAddressCollectionQueued) {
        importedAddressCollectionQueued = false;
        scheduleImportedAddressCollection();
      }
    });
}

/** @param {string} type @param {string} id @param {string} name */
function openRenameView(type, id, name) {
  state.renameTarget = { type, id };
  $("rename-title").textContent = type === "wallet" ? "Rename wallet" : "Rename account";
  $("rename-name").value = name;
  showError("rename-error", "");
  showView("view-rename");
  $("rename-name").focus();
  $("rename-name").select();
}

async function submitRename() {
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

function renderAccountsView() {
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
    appendListSelectButton(item, left, async () => {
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
    }, isActive);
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
            await removeSitePermissionsForAccounts(
              (w.accounts || []).map((account) => ({ address: account.address, network: w.network }))
            );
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
        appendListSelectButton(item, left, async () => {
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
        }, isActive);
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
    appendListSelectButton(item, left, async () => {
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
    }, isActive);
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

// --- Event Wiring ---
/** @param {HTMLButtonElement} button @param {string} label @param {() => any} action */
function requireInlineConfirm(button, label, action) {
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

function updateSendAvailable() {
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
function bindSelectIndicators() {
  try {
    if (typeof CSS !== "undefined" && CSS.supports("selector(select:open)")) return;
  } catch {
    // Fall back to class-based arrow state when selector support cannot be detected.
  }
  /** @type {NodeListOf<HTMLSelectElement>} */
  const selects = document.querySelectorAll("select.input");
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


function bindEvents() {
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

  /** @type {NodeListOf<HTMLButtonElement>} */
  const tabButtons = document.querySelectorAll(".tab-btn");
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
    const feePriority = /** @type {"low" | "standard" | "high" | "custom"} */ ($("send-fee-priority").value);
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
    let feeOptions;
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
  function appendSuggestionRow(list, option) {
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
      const rows = /** @type {HTMLButtonElement[]} */ ([...list.querySelectorAll(".suggestion-row")]);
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
  async function saveToken(contract, assetName) {
    const network = activeNetwork();
    const stored = await loadTokenStore();
    const entry = `${contract}::${assetName}`;
    const entries = stored[network] || [];
    const normalized = entries.filter((item) => {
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
  /** @type {NodeListOf<HTMLButtonElement>} */
  const secretTypeButtons = document.querySelectorAll("#add-secret-type .seg-btn");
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
      if (password.length < MIN_PASSWORD_LENGTH) {
        showError("add-wallet-error", tr("Password must be at least {n} characters", { n: MIN_PASSWORD_LENGTH }));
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
      stored[network] = entries.filter((item) => {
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
      stored[network] = entries.filter((entry) => {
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
    const feePriority = /** @type {"low" | "standard" | "high" | "custom"} */ ($("nft-send-fee-priority").value);
    const customFeeText = $("nft-send-custom-fee").value.trim();
    let feeOptions;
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
  function formatCacheSize(bytes) {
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
    if (newPw.length < MIN_PASSWORD_LENGTH) {
      showError("settings-error", tr("New password must be at least {n} characters", { n: MIN_PASSWORD_LENGTH }));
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

// --- Bootstrap ---
async function init() {
  bindLanguageSwitch();
  bindThemeSwitch();
  const storedLanguage = getStoredLanguage();
  if (!storedLanguage) {
    document.documentElement.lang = "und";
    markLanguageButtons(null);
    showView("view-language");
    return;
  }
  markLanguageButtons(storedLanguage);
  startDomTranslations();
  bindEvents();
  state.rpcConfig = await adicityRpc.getRpcConfig();
  state.gatewayConfig = await adicityGateways.getGatewayConfig();
  const storedTtl = Number(await storage.getLocal(AUTOLOCK_KEY));
  if (AUTOLOCK_MINUTES.includes(/** @type {(typeof AUTOLOCK_MINUTES)[number]} */ (storedTtl))) {
    state.ttlMinutes = storedTtl;
    $("settings-autolock").value = String(storedTtl);
  }
  const hasVault = await adicityWallet.hasVault();
  if (!hasVault) {
    openAddOrImport(true, "mnemonic");
    return;
  }

  state.vault = (await adicityWallet.getVaultView()) ?? null;
  state.addressBook = await adicityAddressBook.getAddressBookEntries();
  const sess = await storage.getSession([SESSION_EXPIRES_KEY]);
  const expiresAt = sess[SESSION_EXPIRES_KEY];
  if (state.vault && typeof expiresAt === "number" && Date.now() <= expiresAt) {
    state.unlocked = true;
    showView("view-dashboard");
    scheduleSessionExpiry(expiresAt);
    void fetchBalances();
    scheduleImportedAddressCollection();
  } else {
    scheduleSessionExpiry(undefined);
    showView("view-unlock");
  }
}

/** @param {number | undefined} expiresAt */
function scheduleSessionExpiry(expiresAt) {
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
  sessionExpiryTimer = setTimeout(() => {
    sessionExpiryTimer = null;
    void expireUiSession();
  }, Math.min(delay, 2_147_483_647));
}

async function expireUiSession() {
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

async function touchUiSession() {
  try {
    const expiresAt = await adicityWallet.touchSession(state.ttlMinutes * 60 * 1000);
    if (typeof expiresAt === "number") scheduleSessionExpiry(expiresAt);
    else await expireUiSession();
  } catch {
    // Session extension failures are handled by the next storage event or timer.
  }
}

const extensionStorage = browser.storage;
extensionStorage?.onChanged?.addListener((/** @type {Record<string, any>} */ changes, /** @type {string} */ areaName) => {
  if (areaName !== "session" || !(SESSION_EXPIRES_KEY in changes)) return;
  const next = changes[SESSION_EXPIRES_KEY]?.newValue;
  if (typeof next === "number" && Date.now() <= next) {
    scheduleSessionExpiry(next);
    return;
  }
  scheduleSessionExpiry(undefined);
  void expireUiSession();
});

extensionStorage?.onChanged?.addListener((/** @type {Record<string, any>} */ changes, /** @type {string} */ areaName) => {
  if (areaName !== "local" || !(adicityAddressBook.ADDRESS_BOOK_KEY in changes)) return;
  state.addressBook = adicityAddressBook.sanitizeAddressBook(changes[adicityAddressBook.ADDRESS_BOOK_KEY]?.newValue);
  if ($("view-address-book").classList.contains("active")) renderAddressBookView();
});

let lastSessionTouch = 0;
function noteUserActivity() {
  if (!state.unlocked) return;
  const now = Date.now();
  if (now - lastSessionTouch < 30_000) return;
  lastSessionTouch = now;
  void touchUiSession();
}
document.addEventListener("pointerdown", noteUserActivity, true);
document.addEventListener("keydown", noteUserActivity, true);

void init();
