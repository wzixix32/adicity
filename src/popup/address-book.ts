import * as adicityMetadata from "../metadata";
import * as adicityAddressBook from "../address-book";
import { ADDRESS_BOOK_IMPORTED_IDS_KEY } from "../constants";
import { tr } from "../i18n";
import * as adicityBns from "../bns";
import type { Network } from "../wallet";
import { state } from "./state";
import { storage } from "./storage";
import { shortAddress } from "./format";
import { $ } from "./dom";
import { activeAccount, activeNetwork, errorMessage, requireInlineConfirm, setButtonBusy, showError, showToast, showView } from "./ui";
/** @param {string} selectId @param {string} groupId @param {Network} network */
export function populateAddressBookSelect(selectId: string, groupId: string, network: Network) {
  const select = $(selectId) as HTMLSelectElement;
  const group = $(groupId) as HTMLElement;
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
export function bindAddressBookSelect(selectId: string, recipientId: string) {
  const select = $(selectId) as HTMLSelectElement;
  const recipient = $(recipientId) as HTMLInputElement;
  select.addEventListener("change", () => {
    if (select.value) {
      recipient.value = select.value;
      recipient.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  recipient.addEventListener("input", () => {
    const account = activeAccount();
    const match =
      account && state.addressBook.find((entry) => entry.network === account.network && entry.address === recipient.value.trim());
    select.value = match ? match.address : "";
  });
}

export function resetAddressBookForm() {
  state.addressBookEditId = null;
  $("address-book-name").value = "";
  $("address-book-address").value = "";
  $("btn-address-book-save").textContent = "Add address";
  $("btn-address-book-cancel").classList.add("hidden");
  showError("address-book-error", "");
}

/** @param {string} primaryFqdn @param {Array<{ fqdn: string }>} names */
export function sortBnsNames(primaryFqdn: string, names: Array<{ fqdn: string }>) {
  return [...names].sort((left, right) => {
    if (left.fqdn === primaryFqdn) return -1;
    if (right.fqdn === primaryFqdn) return 1;
    return left.fqdn.localeCompare(right.fqdn);
  });
}

export function renderAddressBookView() {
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
    void adicityBns
      .getBnsProfile(entry.address, entry.network)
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
    edit.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19.5 8.5l-4-4L4 16v4z"/><path d="M14.5 5.5l4 4"/></svg>';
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

export function openAddressBookView() {
  resetAddressBookForm();
  renderAddressBookView();
  showView("view-address-book");
  $("address-book-name").focus();
}

export async function submitAddressBookEntry() {
  showError("address-book-error", "");
  const wasEditing = Boolean(state.addressBookEditId);
  const button = $("btn-address-book-save");
  setButtonBusy(button, true);
  try {
    const addressInput = $("address-book-address").value.trim();
    const network = activeNetwork();
    const parsedBns = adicityMetadata.isValidPrincipalOrContract(addressInput, network) ? null : adicityBns.parseBnsRecipient(addressInput);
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
export interface ImportedAddressBookState {
  version: number;
  importedPrivateAccountIds: string[];
}

/** @param {unknown} value @returns {ImportedAddressBookState} */
export function normalizeImportedAddressBookState(value: unknown) {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  /** @param {unknown} raw @returns {string[]} */
  const strings = (raw: unknown) =>
    Array.isArray(raw) ? [...new Set(raw.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean))] : [];
  return {
    version: 1,
    importedPrivateAccountIds: strings(source.importedPrivateAccountIds),
  };
}

export async function readImportedAddressBookState() {
  let stored;
  try {
    stored = await storage.getLocal(ADDRESS_BOOK_IMPORTED_IDS_KEY);
  } catch {
    stored = undefined;
  }
  return normalizeImportedAddressBookState(stored);
}

/** @param {ImportedAddressBookState} record */
export async function saveImportedAddressBookState(record: ImportedAddressBookState) {
  try {
    await storage.setLocal(ADDRESS_BOOK_IMPORTED_IDS_KEY, record);
  } catch {
    // A failed marker write only means the next open may retry the update.
  }
}

/** @param {Array<{ address: string, name?: string }>} candidates */
export async function rememberAddressBookCandidates(candidates: Array<{ address: string; name?: string }>) {
  if (!candidates.length) return true;
  try {
    state.addressBook = await adicityAddressBook.rememberAddressBookEntries(candidates);
    if ($("view-address-book").classList.contains("active")) renderAddressBookView();
    return true;
  } catch {
    return false;
  }
}

export async function collectImportedPrivateAccounts() {
  if (!state.unlocked || !state.vault) return;
  const record = await readImportedAddressBookState();
  const seen = new Set(record.importedPrivateAccountIds);
  const imported = (state.vault.privateAccounts || []).filter((account) => account && !seen.has(account.id));
  if (!imported.length) return;
  const saved = await rememberAddressBookCandidates(imported.map((account) => ({ address: account.address, name: account.name })));
  if (!saved) return;
  for (const account of imported) seen.add(account.id);
  await saveImportedAddressBookState({
    version: 1,
    importedPrivateAccountIds: [...seen],
  });
}

export let importedAddressCollectionRunning = false;

export let importedAddressCollectionQueued = false;

export function scheduleImportedAddressCollection() {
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
