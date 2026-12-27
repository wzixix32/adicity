import { isValidPrincipal, principalNetwork } from "./address";
import type { Network } from "./wallet";

export const ADDRESS_BOOK_KEY = "adicity.addressBook";
export const ADDRESS_BOOK_NAME_MAX_LENGTH = 64;

export interface AddressBookEntry {
  id: string;
  name: string;
  address: string;
  network: Network;
}

export interface AddressBookDraft {
  id?: string;
  name: string;
  address: string;
}

export interface AddressBookCandidate {
  name?: string;
  address: string;
}

let addressBookMutex: Promise<void> = Promise.resolve();

function withAddressBookLock<T>(task: () => Promise<T>): Promise<T> {
  const run = () => {
    const next = addressBookMutex.then(task, task);
    addressBookMutex = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks) return locks.request("adicity.addressBook", run) as Promise<T>;
  return run();
}

function automaticName(address: string): string {
  return address.length < 12 ? address : `${address.slice(0, 6)}...${address.slice(-5)}`;
}

function candidateName(value: unknown, address: string): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (name && name.length <= ADDRESS_BOOK_NAME_MAX_LENGTH) return name;
  return automaticName(address);
}

function sortEntries(entries: AddressBookEntry[]): AddressBookEntry[] {
  return [...entries].sort(
    (left, right) =>
      left.name.localeCompare(right.name, undefined, { sensitivity: "base" }) ||
      left.network.localeCompare(right.network) ||
      left.address.localeCompare(right.address)
  );
}

export function sanitizeAddressBook(value: unknown): AddressBookEntry[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const entries: AddressBookEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || !item.id || typeof item.name !== "string" || typeof item.address !== "string") continue;
    const name = item.name.trim();
    const address = item.address.trim();
    const network = principalNetwork(address);
    if (!name || name.length > ADDRESS_BOOK_NAME_MAX_LENGTH || !network || item.network !== network) continue;
    if (seen.has(address)) continue;
    seen.add(address);
    entries.push({ id: item.id, name, address, network });
  }
  return sortEntries(entries);
}

async function writeAddressBook(entries: AddressBookEntry[]): Promise<AddressBookEntry[]> {
  const ordered = sortEntries(entries);
  await browser.storage.local.set({ [ADDRESS_BOOK_KEY]: ordered });
  return ordered;
}

export async function getAddressBookEntries(): Promise<AddressBookEntry[]> {
  try {
    const stored = await browser.storage.local.get(ADDRESS_BOOK_KEY);
    return sanitizeAddressBook(stored[ADDRESS_BOOK_KEY]);
  } catch {
    return [];
  }
}

export async function saveAddressBookEntry(draft: AddressBookDraft): Promise<AddressBookEntry[]> {
  return withAddressBookLock(async () => {
    const name = String(draft?.name ?? "").trim();
    const address = String(draft?.address ?? "").trim();
    if (!name) throw new Error("Enter a name");
    if (name.length > ADDRESS_BOOK_NAME_MAX_LENGTH) throw new Error(`Name must be ${ADDRESS_BOOK_NAME_MAX_LENGTH} characters or fewer`);
    const network = principalNetwork(address);
    if (!network || !isValidPrincipal(address, network)) throw new Error("Invalid Stacks address");
    const entries = await getAddressBookEntries();
    const editId = typeof draft.id === "string" && draft.id ? draft.id : null;
    if (editId && !entries.some((entry) => entry.id === editId)) throw new Error("Address not found");
    if (entries.some((entry) => entry.address === address && entry.id !== editId)) throw new Error("Address already exists");
    const entry: AddressBookEntry = {
      id: editId || crypto.randomUUID(),
      name,
      address,
      network,
    };
    const next = editId ? entries.map((item) => (item.id === editId ? entry : item)) : [...entries, entry];
    return writeAddressBook(next);
  });
}

export async function removeAddressBookEntry(id: string): Promise<AddressBookEntry[]> {
  return withAddressBookLock(async () => {
    const entries = await getAddressBookEntries();
    return writeAddressBook(entries.filter((entry) => entry.id !== id));
  });
}

// Adds automatically discovered addresses without replacing existing contacts or
// their names. Invalid or unsupported (for example contract) principals are
// ignored so callers can safely pass values from transaction history.
export async function rememberAddressBookEntries(candidates: AddressBookCandidate[]): Promise<AddressBookEntry[]> {
  return withAddressBookLock(async () => {
    const entries = await getAddressBookEntries();
    const seen = new Set(entries.map((entry) => entry.address));
    const additions: AddressBookEntry[] = [];
    for (const candidate of Array.isArray(candidates) ? candidates : []) {
      const address = String(candidate?.address ?? "").trim();
      if (!address || seen.has(address)) continue;
      const network = principalNetwork(address);
      if (!network || !isValidPrincipal(address, network)) continue;
      seen.add(address);
      additions.push({
        id: crypto.randomUUID(),
        name: candidateName(candidate?.name, address),
        address,
        network,
      });
    }
    if (!additions.length) return entries;
    return writeAddressBook([...entries, ...additions]);
  });
}

export function addressBookName(entries: AddressBookEntry[], address: string): string | undefined {
  const target = String(address ?? "").trim();
  return entries.find((entry) => entry.address === target)?.name;
}
