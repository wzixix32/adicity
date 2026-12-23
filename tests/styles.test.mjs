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

test("popup and approval stylesheets define a light theme palette", () => {
  const approvalCss = readFileSync(new URL("../approval.css", import.meta.url), "utf8");
  const tokens = [
    "bg",
    "surface",
    "surface-2",
    "border",
    "border-strong",
    "text",
    "muted",
    "accent-bright",
    "danger",
    "highlight",
    "highlight-ink",
  ];
  for (const source of [css, approvalCss]) {
    const block = source.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
    assert.ok(block, "missing light theme token block");
    for (const token of tokens) {
      assert.match(block[1], new RegExp(`--${token}\\s*:`), `light theme missing --${token}`);
    }
  }
});

test("shared light theme tokens stay aligned between popup and approval", () => {
  const approvalCss = readFileSync(new URL("../approval.css", import.meta.url), "utf8");
  const readPalette = (source) => {
    const block = source.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
    assert.ok(block, "missing light theme token block");
    return Object.fromEntries(
      [...block[1].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)].map((match) => [
        match[1],
        match[2].replace(/\s+/g, "").replace(/(?<![0-9])\.(?=\d)/g, "0."),
      ])
    );
  };
  const popupPalette = readPalette(css);
  const approvalPalette = readPalette(approvalCss);
  const shared = Object.keys(popupPalette).filter((token) => token in approvalPalette);
  assert.ok(shared.length > 10);
  for (const token of shared) {
    assert.equal(popupPalette[token], approvalPalette[token], `light token differs between stylesheets: --${token}`);
  }
});

test("theme preference initializes before content and can be switched in settings", () => {
  const initScript = readFileSync(new URL("../theme-init.js", import.meta.url), "utf8");
  assert.match(initScript, /localStorage\.getItem\("adicity\.theme"\)/);
  assert.match(initScript, /"light" : "dark"/);
  for (const page of ["popup.html", "approval.html"]) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
    assert.ok(html.includes('<script src="theme-init.js"></script>'), `${page} should load the theme initializer`);
  }
  const popupHtml = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
  assert.match(popupHtml, /class="seg-btn active" data-set-theme="dark" aria-pressed="true">Dark</);
  assert.match(popupHtml, /data-set-theme="light" aria-pressed="false">Light</);
});
