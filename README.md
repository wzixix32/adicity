# Adicity Wallet

Adicity is a browser wallet extension for Stacks, available for Chromium and Firefox. It supports mnemonic wallets and imported private-key accounts, STX and SIP-010 token transfers, SIP-009 collectibles, DApp connections, transaction review, and local Clarity simulation. The interface is available in English and Traditional Chinese.

Use this software at your own risk. The author is not responsible for any loss of funds.

## Features

- Multiple mnemonic wallets with independently manageable derived accounts, imported private-key accounts (hex or WIF), and an address book.
- Mainnet and testnet support with separate custom Stacks API endpoints. Selecting an account or wallet on another network asks for confirmation.
- Balances, transfers, and activity for STX, SIP-010 tokens, and SIP-009 collectibles.
- Locally encrypted wallet data. Signing and key-management actions require the wallet password; the session expires according to the auto-lock setting. Wallet-password verification is rate-limited for 30 seconds after five failures.
- DApp provider exposed as `window.AdicityProvider` and, when the name is free, `window.StacksProvider`. Connections and signing requests require user approval; permissions are scoped to the site, account, and network and can be reviewed and removed.
- Approval windows show request details. Transaction previews include contract calls and arguments, post-conditions, fees, and balance impact where available. Direct sends of STX, SIP-010 tokens, and SIP-009 collectibles are reviewed before signing.
- Local Clarity simulation for supported contract calls, showing return values, events, and execution cost. Simulation results are advisory; contract deployments and native STX transfers are not locally simulated.
- SIP-018 structured-data signing from Settings, with the active-network chain ID and optional additional domain fields.
- Sponsored transactions with an origin-signed transaction handoff and sponsor signing through the provider API.
- BNS v2 base-name resolution through the configured RPC. Base names are tracked in Collectibles by default, can be used as send recipients, and are shown in Receive and the address book.
- Settings for language, auto-lock, RPC endpoints, IPFS/Arweave gateways, metadata, image, and simulation caches, address book, connected sites, and wallet password.

## Architecture

- The popup interface (`popup.html`, `popup.js`, `styles.css`) provides wallet, account, asset, address-book, and settings views.
- The background script (`src/background.ts`) handles provider requests, approvals, site permissions, signing, transaction submission, and remote metadata/image requests.
- The approval window (`approval.html`, `src/approval.ts`) displays DApp requests and transaction previews for confirmation.
- The content script (`src/content.ts`) and injected provider (`src/inpage.ts`) expose the wallet API to supported web pages.
- Shared TypeScript modules under `src/` are bundled into browser ES modules and minified IIFE scripts by `scripts/build.mjs`. A separate worker runs Clarity simulations.
- `dist-chromium/` and `dist-firefox/` contain the same application code with browser-specific manifests.
- Sponsored transactions use a serialized Stacks transaction as the handoff artifact. Origin signing returns a handoff object with its `type`, `version`, `network`, and `txHex`; `stx_sponsorTransaction` verifies the origin signature, adds the sponsor nonce and fee, and returns the completed transaction without broadcasting it.

## Build

Requires Node.js 20+, Python 3, and npm.

```bash
npm ci
npm run release
```

`npm run release` runs the typecheck, tests, builds both browser targets, and writes `dist-chromium/`, `dist-firefox/`, `adicity.zip`, and `adicity-firefox.zip`.

## Load locally

- Chromium (103+): open `chrome://extensions`, enable Developer mode, and load `dist-chromium/` as an unpacked extension.
- Firefox (121+): open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on, and select `dist-firefox/manifest.json`.

## Development and testing

```bash
npm test
npm run typecheck
npm run release
```

`npm test` builds the extension and runs the Node test suite. `npm run typecheck` checks the TypeScript sources and the popup script. `npm run release` is the release gate and includes the packaged archives.

## Permissions and data handling

- The manifests request the `storage` and `alarms` permissions, and host access to HTTPS origins, `localhost`, and `127.0.0.1` for provider injection, RPC requests, and metadata requests.
- The DApp provider is injected into HTTPS pages and local loopback pages. Other HTTP pages and `file://` pages are not given the provider.
- The encrypted vault uses PBKDF2-SHA256 key derivation and AES-256-GCM; wallet and private-account records are bound to their identifiers with additional authenticated data. Only the unlock expiry timestamp is kept in session storage.
- Local storage contains the encrypted vault, settings, token and collectible lists, metadata caches, address book, site permissions, and pending nonce reservations.
- The metadata cache is capped at 2 MiB and remote image bytes are stored in an IndexedDB cache capped at 64 MiB, with the least recently fetched entries evicted first. Images supplied as data URIs are stored with their metadata instead of being duplicated. Metadata, image, and simulation caches have separate size and clear controls in Settings; changing gateways clears the metadata and image caches.
- Token and collectible metadata and images are requested through the background script from allowlisted origins: the built-in or configured IPFS/Arweave gateways, built-in or configured RPC hosts, and `assets.hiro.so` for metadata fallbacks. Failed IPFS reads are retried through the built-in fallback gateway `gateway.pinata.cloud`. Redirects are rejected, and responses are checked for content type and size. RPC fallback JSON is read directly from the configured RPC host with a response-size limit.
- The extension contains no analytics or telemetry code. Account addresses, BNS lookups, and transaction data are sent to the configured RPC endpoints, and metadata and IPFS fallback requests are sent to the hosts listed above.

## Limitations

- No hardware-wallet support.
- No Bitcoin, PSBT, Ordinals, or Runes support.
- BNS resolution covers base names (`name.namespace`); subdomains are not resolved.

## Accessibility

The interface uses ARIA tabs with keyboard navigation and visible focus indicators.

## License

GPL-3.0-only. See `LICENSE` and `THIRD_PARTY_NOTICES.md`.
