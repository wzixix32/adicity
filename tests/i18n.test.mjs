import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { readPopupSources } from "./popup-source-files.mjs";

const dictionarySource = readFileSync(new URL("../src/i18n.ts", import.meta.url), "utf8");
const dictionary = new Map();
const duplicates = [];
for (const match of dictionarySource.matchAll(/^\s*"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)",?$/gm)) {
  if (dictionary.has(match[1])) duplicates.push(match[1]);
  dictionary.set(match[1], match[2]);
}

function placeholders(value) {
  return [...value.matchAll(/\{[^}]+\}/g)].map((match) => match[0]).sort();
}

test("Chinese dictionary has no duplicate keys or mismatched placeholders", () => {
  assert.deepEqual(duplicates, []);
  for (const [key, value] of dictionary) {
    assert.ok(value.length > 0, `empty translation for ${key}`);
    assert.deepEqual(placeholders(value), placeholders(key), `placeholder mismatch for ${key}`);
  }
});

const popupHtml = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
const htmlText = popupHtml.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<!--[\s\S]*?-->/gi, " ");
const staticLabels = new Set();
for (const match of htmlText.matchAll(/>([^<>]*)</g)) {
  const decoded = match[1]
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&larr;/g, "←");
  const label = decoded.trim().split(/\s+/).join(" ");
  if (label) staticLabels.add(label);
}
const untranslatedStatic = new Set([
  "Adicity",
  "Adicity Wallet",
  "選擇語言 / Choose language",
  "Account 0/0/0",
  "Wallet 1",
  "EN",
  "STX",
  "Mainnet",
  "Testnet",
  "m/44'/5757'/0'/0/0",
  "—",
  "…",
  "×",
  "#",
  "←",
  "中文",
  "English",
]);
for (const label of [...staticLabels].sort()) {
  if (untranslatedStatic.has(label) || /^[0-9./:#()\- ]+$/.test(label)) continue;
  assert.ok(dictionary.has(label), `missing static translation: ${label}`);
}

test("literal UI labels used by scripts have Chinese translations", () => {
  const sources = [readPopupSources(), readFileSync(new URL("../src/approval.ts", import.meta.url), "utf8")];
  const patterns = [
    /\btr\(\s*"((?:\\.|[^"\\])*)"/g,
    /showToast\(\s*"([^"\\\n]*)"/g,
    /showError\([^,]+,\s*"([^"\\\n]*)"/g,
    /textContent\s*=\s*"([^"\\\n]*)"/g,
    /\.title\s*=\s*"([^"\\\n]*)"/g,
    /requireInlineConfirm\([^,]+,\s*"([^"\\\n]*)"/g,
  ];
  const symbols = new Set(["#", "×", "…", "—", "←"]);
  for (const source of sources) {
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) {
        if (!match[1] || symbols.has(match[1])) continue;
        assert.ok(dictionary.has(match[1]), `missing script translation: ${match[1]}`);
      }
    }
  }
});

test("cache management rows name the cache being cleared, not only its size", () => {
  for (const cache of ["Metadata cache", "Image cache", "Contract cache"]) {
    assert.ok(popupHtml.includes(`<div class="settings-title compact">${cache}</div>`), `missing ${cache} title`);
  }
  assert.doesNotMatch(popupHtml, /class="settings-title compact">[^<]*cache size/i);
});

test("cache clearing copy uses 清空 rather than 清除", () => {
  const keys = [
    "Clear",
    "Clear contract cache",
    "Clear metadata cache",
    "Clear image cache",
    "Contract cache cleared",
    "Metadata cache cleared",
    "Image cache cleared",
    "Unable to clear contract cache",
    "Unable to clear metadata cache",
    "Unable to clear image cache",
  ];
  for (const key of keys) {
    const value = dictionary.get(key) ?? "";
    assert.match(value, /清空/, key);
    assert.doesNotMatch(value, /清除/, key);
  }
});

test("password copy refers to the shared unlock password, not individual wallets", () => {
  const files = ["src/i18n.ts", "src/background.ts", "src/approval.ts", "popup.html", "README.md"];
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /wallet[ -]?password/i, `${file} still uses wallet-scoped password wording`);
    assert.doesNotMatch(source, /錢包密碼/, `${file} still uses wallet-scoped password wording`);
  }
  assert.doesNotMatch(readPopupSources(), /wallet[ -]?password|錢包密碼/i, "src/popup still uses wallet-scoped password wording");
});
