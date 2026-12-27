import assert from "node:assert/strict";
import test, { after } from "node:test";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddressFromPrivateKey } from "@stacks/transactions";

function memoryArea() {
  const data = new Map();
  return {
    data,
    async get(keys) {
      if (keys == null) return Object.fromEntries(data);
      if (typeof keys === "string") return data.has(keys) ? { [keys]: data.get(keys) } : {};
      if (Array.isArray(keys)) return Object.fromEntries(keys.filter((key) => data.has(key)).map((key) => [key, data.get(key)]));
      return {};
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) data.delete(key);
    },
  };
}

const local = memoryArea();
const session = memoryArea();
globalThis.browser = { storage: { local, session } };

const directory = mkdtempSync(join(tmpdir(), "adicity-address-book-test-"));
const outfile = join(directory, "address-book.cjs");
await build({ entryPoints: ["src/address-book.ts"], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "silent" });
const addressBook = createRequire(import.meta.url)(outfile);
after(() => rmSync(directory, { recursive: true, force: true }));

const TESTNET_ADDRESS = getAddressFromPrivateKey("11".repeat(32), "testnet");
const MAINNET_ADDRESS = getAddressFromPrivateKey("22".repeat(32), "mainnet");
async function reset() {
  local.data.clear();
}

test("adds, validates, deduplicates, and sorts address-book entries", async () => {
  await reset();
  assert.deepEqual(await addressBook.getAddressBookEntries(), []);
  const added = await addressBook.saveAddressBookEntry({ name: "Zed", address: TESTNET_ADDRESS });
  assert.equal(added.length, 1);
  assert.equal(added[0].network, "testnet");
  await addressBook.saveAddressBookEntry({ name: "Amy", address: MAINNET_ADDRESS });
  const entries = await addressBook.getAddressBookEntries();
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ["Amy", "Zed"]
  );
  assert.equal(entries[1].network, "testnet");
  await assert.rejects(() => addressBook.saveAddressBookEntry({ name: "", address: TESTNET_ADDRESS }), /Enter a name/);
  await assert.rejects(() => addressBook.saveAddressBookEntry({ name: "Bad", address: "SP_NOT_VALID" }), /Invalid Stacks address/);
  await assert.rejects(() => addressBook.saveAddressBookEntry({ name: "Duplicate", address: TESTNET_ADDRESS }), /Address already exists/);
});

test("edits an entry in place and rejects missing or duplicate edits", async () => {
  await reset();
  const [entry] = await addressBook.saveAddressBookEntry({ name: "Before", address: TESTNET_ADDRESS });
  const edited = await addressBook.saveAddressBookEntry({ id: entry.id, name: "After", address: TESTNET_ADDRESS });
  assert.equal(edited.length, 1);
  assert.equal(edited[0].id, entry.id);
  assert.equal(edited[0].name, "After");
  await assert.rejects(
    () => addressBook.saveAddressBookEntry({ id: "missing", name: "Nope", address: TESTNET_ADDRESS }),
    /Address not found/
  );
  await addressBook.saveAddressBookEntry({ name: "Other", address: MAINNET_ADDRESS });
  await assert.rejects(
    () => addressBook.saveAddressBookEntry({ id: entry.id, name: "Move", address: MAINNET_ADDRESS }),
    /Address already exists/
  );
});

test("sanitizes stored data and ignores corrupted or inconsistent entries", async () => {
  await reset();
  local.data.set(addressBook.ADDRESS_BOOK_KEY, [
    { id: "a", name: " Good ", address: TESTNET_ADDRESS, network: "testnet" },
    { id: "b", name: "Wrong network", address: MAINNET_ADDRESS, network: "testnet" },
    { id: "c", name: "Duplicate", address: TESTNET_ADDRESS, network: "testnet" },
    { id: "d", name: "Bad address", address: "SP_NOT_VALID", network: "mainnet" },
    null,
  ]);
  const entries = await addressBook.getAddressBookEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, "Good");
});

test("removes entries by id", async () => {
  await reset();
  const [entry] = await addressBook.saveAddressBookEntry({ name: "Remove me", address: TESTNET_ADDRESS });
  assert.deepEqual(await addressBook.removeAddressBookEntry(entry.id), []);
  assert.deepEqual(await addressBook.getAddressBookEntries(), []);
});

test("remembers auto-discovered addresses without replacing existing contacts", async () => {
  await reset();
  const third = getAddressFromPrivateKey("33".repeat(32), "testnet");
  await addressBook.saveAddressBookEntry({ name: "Existing", address: TESTNET_ADDRESS });
  const entries = await addressBook.rememberAddressBookEntries([
    { address: TESTNET_ADDRESS, name: "Replacement" },
    { address: MAINNET_ADDRESS, name: "Mainnet label" },
    { address: third },
    { address: "SP_NOT_VALID" },
    { address: `${TESTNET_ADDRESS}.contract` },
  ]);
  const byAddress = new Map(entries.map((entry) => [entry.address, entry]));
  assert.equal(entries.length, 3);
  assert.equal(byAddress.get(TESTNET_ADDRESS).name, "Existing");
  assert.equal(byAddress.get(MAINNET_ADDRESS).name, "Mainnet label");
  assert.equal(byAddress.get(MAINNET_ADDRESS).network, "mainnet");
  assert.equal(byAddress.get(third).name, `${third.slice(0, 6)}...${third.slice(-5)}`);
  assert.equal(byAddress.get(third).network, "testnet");
  assert.deepEqual(await addressBook.rememberAddressBookEntries([{ address: third, name: "Again" }]), entries);
});

test("serializes manual and automatic address-book writes", async () => {
  await reset();
  const extra = Array.from({ length: 5 }, (_, index) => getAddressFromPrivateKey(String(index + 44).repeat(32), "mainnet"));
  await Promise.all([
    addressBook.saveAddressBookEntry({ name: "Manual", address: TESTNET_ADDRESS }),
    ...extra.map((address) => addressBook.rememberAddressBookEntries([{ address }])),
  ]);
  const entries = await addressBook.getAddressBookEntries();
  assert.equal(entries.length, extra.length + 1);
  assert.ok(entries.some((entry) => entry.address === TESTNET_ADDRESS && entry.name === "Manual"));
  for (const address of extra) assert.ok(entries.some((entry) => entry.address === address));
});
