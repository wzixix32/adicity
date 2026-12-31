import * as adicityWallet from "../wallet";
import * as adicityRpc from "../rpc";
import * as adicityGateways from "../gateways";
import * as adicityAddressBook from "../address-book";
import { AUTOLOCK_KEY, AUTOLOCK_MINUTES, BACKUP_RESTORED_KEY, SESSION_EXPIRES_KEY } from "../constants";
import { bindLanguageSwitch, getStoredLanguage, markLanguageButtons, startDomTranslations, tr } from "../i18n";
import { state } from "./state";
import { storage } from "./storage";
import { bindThemeSwitch } from "./theme";
import { openAddOrImport } from "./accounts";
import { renderAddressBookView, scheduleImportedAddressCollection } from "./address-book";
import { fetchBalances } from "./dashboard";
import { $ } from "./dom";
import { bindEvents } from "./events";
import { expireUiSession, scheduleSessionExpiry, touchUiSession } from "./session";
import { showToast, showView } from "./ui";

function consumeSettingsReturn(): boolean {
  if (location.hash !== "#settings") return false;
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  return true;
}

function consumeBackupRestoredNotice(): boolean {
  try {
    if (sessionStorage.getItem(BACKUP_RESTORED_KEY) !== "1") return false;
    sessionStorage.removeItem(BACKUP_RESTORED_KEY);
    return true;
  } catch {
    return false;
  }
}

// --- Bootstrap ---
export async function init() {
  bindLanguageSwitch();
  bindThemeSwitch();
  const restoreSettings = consumeSettingsReturn();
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
  if (AUTOLOCK_MINUTES.includes(storedTtl as (typeof AUTOLOCK_MINUTES)[number])) {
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
    if (consumeBackupRestoredNotice()) showToast(tr("Backup restored"));
    if (restoreSettings) $("btn-open-settings").click();
  } else {
    scheduleSessionExpiry(undefined);
    showView("view-unlock");
  }
}

export const extensionStorage = browser.storage;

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

export let lastSessionTouch = 0;

export function noteUserActivity() {
  if (!state.unlocked) return;
  const now = Date.now();
  if (now - lastSessionTouch < 30_000) return;
  lastSessionTouch = now;
  void touchUiSession();
}

document.addEventListener("pointerdown", noteUserActivity, true);

document.addEventListener("keydown", noteUserActivity, true);

void init();
