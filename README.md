# Adicity Wallet

Adicity is a browser wallet extension for Stacks, available for Chromium and Firefox. It supports mnemonic wallets and imported private-key accounts, STX and SIP-010 token transfers, SIP-009 collectibles, DApp connections, transaction review, and local Clarity simulation. The interface is available in English and Traditional Chinese.

This software is provided as-is; see `LICENSE` for warranty and liability terms.

## Vault compatibility

Version 1.2.0 uses vault format v2 and is not compatible with v1 vaults created by v1.1.x or earlier. This release has no automatic migration or v1 reader. Convert any existing v1 vault with the one-time v1-to-v2 migration build before upgrading. Do not create or import a new vault while an unconverted v1 vault is still present, since that replaces the stored vault data.

## Features

- Multiple mnemonic wallets with independently manageable derived accounts, imported private-key accounts (hex or WIF), and an address book.
- Mainnet and testnet support with separate custom Stacks API endpoints. Selecting an account or wallet on another network asks for confirmation.
- Balances, transfers, and activity for STX, SIP-010 tokens, and SIP-009 collectibles.
- Locally encrypted wallet data and metadata. The password is used for signing and key-management actions; one password unlocks all wallets and imported private-key accounts. The session expires according to the auto-lock setting. Password verification is rate-limited for 30 seconds after five failures.
- DApp provider exposed as `window.AdicityProvider` and, when available, `window.StacksProvider`. Connections and signing requests prompt for user approval; permissions are scoped to the site, account, and network and can be reviewed and removed.
- Approval windows show request details. Transaction previews include contract calls and arguments, post-conditions, fees, and balance impact where available. Direct sends of STX, SIP-010 tokens, and SIP-009 collectibles are reviewed before signing.
- Local Clarity simulation for supported contract calls, showing return values, events, and execution cost. Simulation results are advisory; contract deployments and native STX transfers are not locally simulated.
- SIP-018 structured-data signing from Settings, with the active-network chain ID and optional additional domain fields.
- Sponsored transactions with an origin-signed transaction handoff and sponsor signing through the provider API.
- BNS v2 base-name resolution through the configured RPC. Base names are tracked in Collectibles by default, can be used as send recipients, and are shown in Receive and the address book.
- Settings for language, theme (dark by default, light selectable), auto-lock, RPC endpoints, IPFS/Arweave gateways, metadata, image, and simulation caches, address book, connected sites, and password management.

## Architecture

- The popup interface (`popup.html`, `popup.js`, `styles.css`) provides wallet, account, asset, address-book, and settings views.
- The background script (`src/background.ts`) handles provider requests, approvals, site permissions, signing, transaction submission, and metadata and image requests.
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

- The manifests request the `storage` and `alarms` permissions, and host access to HTTPS origins, `localhost`, and `127.0.0.1` for provider injection, RPC requests, and metadata and image requests.
- The DApp provider is injected into HTTPS pages and local loopback pages. It is not injected into other HTTP pages or `file://` pages.
- The encrypted vault stores all wallets, imported private-key accounts, and their metadata, including addresses, public keys, derivation paths, and names. It is unlocked by one password. It uses PBKDF2-SHA256 key derivation and AES-256-GCM; wallet and private-account secrets are bound to their identifiers with additional authenticated data. The unlock expiry and a session metadata key are kept in session storage while unlocked.
- Local storage contains the encrypted vault, settings, token and collectible lists, metadata caches, address book, site permissions, and pending nonce reservations.
- The metadata cache is capped at 2 MiB and remote image bytes are stored in an IndexedDB cache capped at 64 MiB, with the least recently fetched entries evicted first. Images supplied as data URIs are stored with their metadata instead of being duplicated. Metadata, image, and simulation caches have separate size and clear controls in Settings; changing gateways clears the metadata and image caches.
- Token and collectible metadata and images are requested through the background script using the HTTPS URLs declared by token and collectible data, or the built-in or configured IPFS/Arweave gateways for IPFS/Arweave URIs. Remote requests use HTTPS and reject URLs containing credentials. Failed IPFS reads are retried through the built-in fallback gateway `gateway.pinata.cloud`. Redirects are not followed, and responses are checked for content type and size. RPC fallback JSON is read directly from the configured RPC host with a response-size limit.
- The extension does not include analytics or telemetry. Account addresses, BNS lookups, and transaction data are sent to the configured RPC endpoints. Metadata and image requests are sent to the HTTPS hosts declared by token and collectible data and to IPFS/Arweave gateways; failed IPFS reads are retried through `gateway.pinata.cloud`.

## Limitations

- Hardware wallets are not supported.
- Bitcoin, PSBT, Ordinals, and Runes are not supported.
- BNS resolution covers base names (`name.namespace`); subdomains are not resolved.

## Accessibility

The interface uses ARIA tabs with keyboard navigation and visible focus indicators.

## License

GPL-3.0-only. See `LICENSE` and `THIRD_PARTY_NOTICES.md`.
