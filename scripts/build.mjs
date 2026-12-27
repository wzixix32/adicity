import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const buildDir = ".build";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
for (const manifestFile of ["manifest.json", "manifest.firefox.json"]) {
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  if (manifest.version !== pkg.version) {
    throw new Error(`${manifestFile} version ${manifest.version} does not match package.json version ${pkg.version}`);
  }
}

const browserCompatBanner = "if (!globalThis.browser) globalThis.browser = globalThis.chrome;";

const esmBundles = [
  ["src/wallet.ts", "wallet-api"],
  ["src/rpc.ts", "rpc-api"],
  ["src/balance-format.ts", "balance-format-api"],
  ["src/asset-holdings.ts", "asset-holdings-api"],
  ["src/gateways.ts", "gateways-api"],
  ["src/metadata.ts", "metadata-api"],
  ["src/image-store.ts", "image-store-api"],
  ["src/nft.ts", "nft-api"],
  ["src/send.ts", "send-api"],
  ["src/avatar-hash.ts", "avatar-hash-api"],
  ["src/activity.ts", "activity-api"],
  ["src/address-book.ts", "address-book-api"],
  ["src/site-permissions.ts", "site-permissions-api"],
  ["src/i18n.ts", "i18n-api"],
  ["src/constants.ts", "constants-api"],
  ["src/bns.ts", "bns-api"],
  ["src/sip018.ts", "sip018-api"],
  ["src/clarity-cache-api.ts", "clarity-cache-api"],
  ["src/clarity-simulation-worker.ts", "clarity-simulation-worker"],
  ["src/popup/state.ts", "popup-state-api"],
  ["src/popup/storage.ts", "popup-storage-api"],
  ["src/popup/theme.ts", "popup-theme-api"],
  ["src/popup/format.ts", "popup-format-api"],
  ["src/popup/main.ts", "popup"],
];

const iifeBundles = [
  ["src/background.ts", "background.js"],
  ["src/approval.ts", "approval.js"],
  ["src/content.ts", "content.js"],
  ["src/inpage.ts", "inpage.js"],
];

rmSync(buildDir, { recursive: true, force: true });
mkdirSync(buildDir, { recursive: true });
await build({
  entryPoints: Object.fromEntries(esmBundles.map(([entry, name]) => [name, entry])),
  outdir: buildDir,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  entryNames: "[name]",
  chunkNames: "chunks/[name]-[hash]",
  minify: true,
  banner: { js: browserCompatBanner },
  logLevel: "info",
});
await Promise.all(
  iifeBundles.map(([entry, outfile]) =>
    build({
      entryPoints: [entry],
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "es2022",
      outfile: join(buildDir, outfile),
      minify: true,
      banner: { js: browserCompatBanner },
      logLevel: "info",
    })
  )
);

const commonFiles = [
  "approval.html",
  "approval.css",
  "popup.html",
  "browser-compat.js",
  "theme-init.js",
  "styles.css",
  "qrcode.js",
  "package.json",
  "README.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
];

const generatedFiles = ["popup.js", ...esmBundles.map(([, name]) => `${name}.js`), ...iifeBundles.map(([, outfile]) => outfile)];

const wasmSource = "node_modules/@stacks/clarinet-sdk-wasm-browser/clarinet_sdk_bg.wasm";

function stage(target, manifestFile) {
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const file of commonFiles) cpSync(file, join(target, file));
  for (const file of generatedFiles) {
    const source = join(buildDir, file);
    if (!existsSync(source)) throw new Error(`Missing build output ${source}`);
    cpSync(source, join(target, file));
  }
  if (existsSync(join(buildDir, "chunks"))) {
    cpSync(join(buildDir, "chunks"), join(target, "chunks"), { recursive: true });
  }
  cpSync(wasmSource, join(target, "clarinet_sdk_bg.wasm"));
  cpSync(manifestFile, join(target, "manifest.json"));
  cpSync("icons", join(target, "icons"), { recursive: true });
  cpSync("src", join(target, "src"), { recursive: true });
}

stage("dist-chromium", "manifest.json");
stage("dist-firefox", "manifest.firefox.json");
rmSync("dist-firefox/icons/chromium", { recursive: true, force: true });

console.log(`Staged Adicity ${pkg.version} in dist-chromium/ and dist-firefox/`);
