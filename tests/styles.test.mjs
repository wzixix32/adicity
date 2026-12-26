import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildPalette, ICON_ANCHORS } from "../scripts/palette.mjs";
import { readPopupSources } from "./popup-source-files.mjs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const rootBlock = css.match(/:root\s*\{([\s\S]*?)\}/);
assert.ok(rootBlock, "styles.css should define a :root token block");
const definedTokens = new Set([...rootBlock[1].matchAll(/--([a-z0-9-]+)\s*:/g)].map((match) => match[1]));

/** @param {string} value */
function normalizeTokenValue(value) {
  return String(value).trim().toLowerCase().replace(/\s+/g, "").replace(/(?<![0-9])\.(?=\d)/g, "0.");
}

function readThemeTokens(source, selectorPattern) {
  const block = source.match(selectorPattern);
  assert.ok(block, "missing theme token block");
  return Object.fromEntries(
    [...block[1].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)].map((match) => [
      match[1],
      normalizeTokenValue(match[2]),
    ])
  );
}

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
    "primary-bg",
    "primary-ink",
    "primary-hover-brightness",
    "surface-hover",
  ];
  for (const source of [css, approvalCss]) {
    const block = source.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
    assert.ok(block, "missing light theme token block");
    for (const token of tokens) {
      assert.match(block[1], new RegExp(`--${token}\\s*:`), `light theme missing --${token}`);
    }
  }
});

test("light theme reverses the tonal direction of surface and action roles", () => {
  const lightBlock = css.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  assert.ok(lightBlock, "missing light theme token block");
  const readColors = (source) =>
    Object.fromEntries([...source.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)].map((match) => [match[1], match[2]]));
  const luminance = (hex) => {
    const channels = hex
      .slice(1)
      .match(/../g)
      .map((channel) => {
        const value = parseInt(channel, 16) / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const dark = readColors(rootBlock[1]);
  const light = readColors(lightBlock[1]);
  const lum = (palette, token) => luminance(palette[token]);

  assert.ok(lum(dark, "bg") < lum(dark, "surface") && lum(dark, "surface") < lum(dark, "surface-2"));
  assert.ok(lum(light, "bg") > lum(light, "surface") && lum(light, "surface") > lum(light, "surface-2"));
  assert.ok(lum(dark, "border") > lum(dark, "surface-2"));
  assert.ok(lum(light, "border") < lum(light, "surface-2"));
  assert.ok(lum(dark, "surface-hover") > lum(dark, "surface-2"));
  assert.ok(lum(light, "surface-hover") < lum(light, "surface-2"));
  assert.ok(lum(dark, "highlight") > lum(dark, "surface-2"));
  assert.ok(lum(light, "highlight") < lum(light, "surface-2"));
  assert.ok(lum(dark, "text") > lum(dark, "bg"));
  assert.ok(lum(light, "text") < lum(light, "bg"));
  assert.ok(lum(dark, "primary-bg") > lum(dark, "primary-ink"));
  assert.ok(lum(light, "primary-bg") < lum(light, "primary-ink"));

  const hoverBrightness = (source) => Number(source.match(/--primary-hover-brightness\s*:\s*([0-9.]+)\s*;/)[1]);
  assert.ok(hoverBrightness(rootBlock[1]) > 1);
  assert.ok(hoverBrightness(lightBlock[1]) < 1);
});

test("derived theme tokens match the shared palette generator", () => {
  const approvalCss = readFileSync(new URL("../approval.css", import.meta.url), "utf8");
  const modes = [
    ["dark", /:root\s*\{([\s\S]*?)\}/],
    ["light", /:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/],
  ];
  for (const [mode, pattern] of modes) {
    const generated = buildPalette(mode);
    const popupTokens = readThemeTokens(css, pattern);
    const approvalTokens = readThemeTokens(approvalCss, pattern);
    for (const [token, value] of Object.entries(generated)) {
      const expected = normalizeTokenValue(value);
      assert.equal(popupTokens[token], expected, `${mode} popup token differs from generator: --${token}`);
    }
    for (const [token, value] of Object.entries(generated)) {
      if (!(token in approvalTokens)) continue;
      const expected = normalizeTokenValue(value);
      assert.equal(approvalTokens[token], expected, `${mode} approval token differs from generator: --${token}`);
    }
  }
});

test("theme palettes include the icon anchor colors at a derivation stage", () => {
  const dark = buildPalette("dark");
  const light = buildPalette("light");
  assert.equal(dark.accent, ICON_ANCHORS.lightGreen);
  assert.equal(light["surface-2"], ICON_ANCHORS.yellow);
  assert.equal(light["primary-ink"], ICON_ANCHORS.yellow);
  const darkCss = readThemeTokens(css, /:root\s*\{([\s\S]*?)\}/);
  const lightCss = readThemeTokens(css, /:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  assert.equal(darkCss.accent, ICON_ANCHORS.lightGreen);
  assert.equal(lightCss["surface-2"], ICON_ANCHORS.yellow);

  const icon = readFileSync(new URL("../icons/adicity-mark.svg", import.meta.url), "utf8").toLowerCase();
  for (const anchor of Object.values(ICON_ANCHORS)) {
    assert.ok(icon.includes(`fill="${anchor.toLowerCase()}"`), `icon is missing the ${anchor} anchor`);
  }
});

test("shared theme tokens stay aligned between popup and approval in both modes", () => {
  const approvalCss = readFileSync(new URL("../approval.css", import.meta.url), "utf8");
  const modes = [
    ["dark", /:root\s*\{([\s\S]*?)\}/],
    ["light", /:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/],
  ];
  for (const [mode, pattern] of modes) {
    const popupPalette = readThemeTokens(css, pattern);
    const approvalPalette = readThemeTokens(approvalCss, pattern);
    const shared = Object.keys(popupPalette).filter((token) => token in approvalPalette);
    assert.ok(shared.length > 10, `${mode} theme should share tokens`);
    for (const token of shared) {
      assert.equal(popupPalette[token], approvalPalette[token], `${mode} token differs between stylesheets: --${token}`);
    }
  }
});

test("toast colors derive from the shared selection and highlight roles", () => {
  const rule = css.match(/\.toast\s*\{([\s\S]*?)\}/);
  assert.ok(rule, "missing toast rule");
  assert.match(rule[1], /background:\s*var\(--surface-2\)/);
  assert.match(rule[1], /color:\s*var\(--highlight\)/);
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

test("clickable text uses the theme-swapped highlight accent", () => {
  for (const selector of [".link-btn", ".net-badge"]) {
    const rule = css.match(new RegExp(`\\${selector}\\s*\\{([\\s\\S]*?)\\}`));
    assert.ok(rule, `missing rule for ${selector}`);
    assert.match(rule[1], /color:\s*var\(--highlight\)/, `${selector} should use the highlight token`);
  }
});

test("password and private-key inputs use masked text fields instead of native password inputs", () => {
  const approvalCss = readFileSync(new URL("../approval.css", import.meta.url), "utf8");
  const popupHtml = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
  const approvalSource = readFileSync(new URL("../src/approval.ts", import.meta.url), "utf8");
  const popupJs = readPopupSources();

  for (const [name, source] of [["popup.html", popupHtml], ["src/approval.ts", approvalSource]]) {
    assert.doesNotMatch(source, /type=["']password["']/, `${name} still has a native password input`);
    assert.doesNotMatch(
      source,
      /autocomplete=["'](?:current|new)-password["']/,
      `${name} still opts into password-manager handling`
    );
  }
  assert.doesNotMatch(popupJs, /\.type\s*=\s*["']password["']/, "popup sources must not switch inputs into native password mode");

  const popupSecretIds = [
    "unlock-password",
    "add-wallet-private-key",
    "add-password",
    "add-password-confirm",
    "chg-old-pw",
    "chg-new-pw",
    "reveal-pw",
    "reveal-private-pw",
    "vault-password-input",
  ];
  for (const id of popupSecretIds) {
    const tag = popupHtml.match(new RegExp(`<input[^>]*\\bid="${id}"[^>]*>`));
    assert.ok(tag, `missing input #${id}`);
    assert.match(tag[0], /\btype="text"/, `#${id} should use type=text`);
    assert.match(tag[0], /\bclass="[^"]*\bsecret-input\b/, `#${id} should use the masked input style`);
    assert.match(tag[0], /\bautocomplete="off"/, `#${id} should opt out of autofill`);
  }

  const approvalFields = [...approvalSource.matchAll(/<input[^>]*\bid="approval-password"[^>]*>/g)];
  assert.equal(approvalFields.length, 2, "both approval views should render a password field");
  for (const match of approvalFields) {
    assert.match(match[0], /\btype="text"/, "approval password should use type=text");
    assert.match(match[0], /\bclass="[^"]*\bsecret-input\b/, "approval password should use the masked input style");
    assert.match(match[0], /\bautocomplete="off"/, "approval password should opt out of autofill");
  }

  for (const source of [css, approvalCss]) {
    assert.match(source, /\.secret-input\s*\{[^}]*-webkit-text-security:\s*disc/, "missing text-security masking rule");
  }
  assert.match(css, /\.secret-input\.is-revealed\s*\{[^}]*-webkit-text-security:\s*none/);
});

test("the in-app logo lightens its shared background color in the light theme", () => {
  const darkLogo = readFileSync(new URL("../icons/adicity-mark.svg", import.meta.url), "utf8");
  const lightLogo = readFileSync(new URL("../icons/adicity-mark-light.svg", import.meta.url), "utf8");
  const popupHtml = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
  const expectedLightLogo = darkLogo.replaceAll("#0f1a16", "#2f5b4e");

  assert.equal(lightLogo, expectedLightLogo, "light logo should lighten every shared background element to one color");
  assert.doesNotMatch(lightLogo, /#0f1a16/i);
  assert.match(lightLogo, /<circle cx="64" cy="64" r="60" fill="#2f5b4e"\/>/);
  assert.match(popupHtml, /class="hero-logo logo-mark"/, "the hero logo should use the themed CSS logo");
  assert.match(css, /\.logo-mark\s*\{[^}]*background-image:\s*url\("icons\/adicity-mark\.svg"\)/);
  assert.match(css, /:root\[data-theme="light"\]\s+\.logo-mark\s*\{[^}]*background-image:\s*url\("icons\/adicity-mark-light\.svg"\)/);
});
