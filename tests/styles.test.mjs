import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const rootBlock = css.match(/:root\s*\{([\s\S]*?)\}/);
assert.ok(rootBlock, "styles.css should define a :root token block");
const definedTokens = new Set([...rootBlock[1].matchAll(/--([a-z0-9-]+)\s*:/g)].map((match) => match[1]));

test("all font sizes and radii use the design token scale", () => {
  const fontSizes = [...css.matchAll(/\bfont-size:\s*([^;]+);/g)].map((match) => match[1].trim());
  const radii = [...css.matchAll(/\bborder-radius:\s*([^;]+);/g)].map((match) => match[1].trim());
  assert.ok(fontSizes.length > 0 && radii.length > 0);
  for (const value of fontSizes) {
    assert.match(value, /^var\(--font-size-[a-z0-9-]+\)$/, `raw font size: ${value}`);
    const token = value.slice(6, -1);
    assert.ok(definedTokens.has(token), `undefined font token: ${token}`);
  }
  for (const value of radii) {
    if (value === "50%") continue;
    assert.match(value, /^var\(--radius-[a-z0-9-]+\)$/, `raw border radius: ${value}`);
    const token = value.slice(6, -1);
    assert.ok(definedTokens.has(token), `undefined radius token: ${token}`);
  }
});

test("shared control sizes are tokenized", () => {
  assert.ok(definedTokens.has("control-height"));
  assert.ok(definedTokens.has("quick-action-height"));
  assert.ok(definedTokens.has("icon-button-size"));
  assert.match(css, /min-height:\s*var\(--control-height\)/);
});

test("every CSS variable reference resolves to a declared token", () => {
  const references = [...css.matchAll(/var\(--([a-z0-9-]+)/g)].map((match) => match[1]);
  for (const token of references) {
    assert.ok(definedTokens.has(token), `undefined CSS token: --${token}`);
  }
});
