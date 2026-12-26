# Adicity Wallet

Adicity is a browser wallet extension for Stacks, available for Chromium and Firefox. It supports mnemonic wallets and imported private-key accounts, STX and SIP-010 token transfers, SIP-009 collectibles, DApp connections, transaction review, and local Clarity simulation. The interface is available in English and Traditional Chinese.

## Features

- Multiple mnemonic wallets with independently manageable derived accounts, imported private-key accounts (hex or WIF), and an address book that also collects outgoing recipients and imported private-key account addresses.
- Mainnet and testnet support with separate custom Stacks API endpoints. Selecting an account or wallet on another network asks for confirmation.
- Balances, transfers, and activity for STX, SIP-010 tokens, and SIP-009 collectibles. Dashboard balances use scientific notation when the ordinary decimal form would not fit or the first significant digit is at 10^-6 or below; token detail views retain decimal formatting.
- Locally encrypted wallet data and metadata. The password is used for signing and key-management actions; one password unlocks all wallets and imported private-key accounts. The session expires according to the auto-lock setting. New and changed passwords must be at least 64 bits when encoded as UTF-8.
- DApp provider exposed as `window.AdicityProvider` and, when available, `window.StacksProvider`. Connections and signing requests prompt for user approval; permissions are scoped to the site, account, and network and can be reviewed and removed.
- Approval windows show request details; when the wallet is locked, they prompt for the unlock password before displaying account or request details. Transaction previews include contract calls and arguments, post-conditions, fees, and balance impact where available. Direct sends of STX, SIP-010 tokens, and SIP-009 collectibles are reviewed before signing.
- Local Clarity simulation for supported contract calls, showing return values, events, and execution cost. Simulation results are advisory; contract deployments and native STX transfers are not locally simulated.
- SIP-018 structured-data signing from Settings, with the active-network chain ID and optional additional domain fields.
- Sponsored transactions with an origin-signed transaction handoff and sponsor signing through the provider API.
- BNSv2 base-name and subdomain resolution through the configured RPC. Base names resolve to their current NFT owner, are tracked in Collectibles by default, can be used as send recipients, and are shown in the address book; BNSv2 subdomains can be used as send recipients through their parent name's zonefile.
- Adding a token or collection scans the active address's holdings through the configured Stacks API endpoint and offers unadded matching assets for quick selection. Manual contract entry remains available.
- Settings for language, theme (dark by default, light selectable), auto-lock, RPC endpoints, IPFS/Arweave gateways, metadata, image, and contract caches, address book, connected sites, and password management.

## BNS resolution

Base BNSv2 names resolve to their current NFT owner, read from the configured Stacks RPC. BNSv2 subdomains (`label.name.namespace`) resolve by reading the parent name's inline JSON zonefile from the configured RPC; the subdomain `owner` must be a standard Stacks address. Base-name resolution does not use zonefile-declared addresses. The Receive page does not display BNSv2 names.

Base names owned by an address are discovered from BNSv2 NFT holdings and appear in Collectibles and the address book. BNSv2 subdomains are zonefile entries rather than NFTs, so they are not enumerated as owned names or used as primary names. External subdomain files and CID/URL zonefiles are not used. Address book entries store the resolved address rather than a live name-to-address binding.

When a BNS recipient is used in a direct send, the confirmation view displays the resolved address that will be used for the transfer.

## Address book collection

Addresses of imported private-key accounts are added automatically. Outgoing transfer recipients are added after a transfer is broadcast from the wallet or through the provider. Incoming transfers, contract principals, and non-transfer calls without a standard recipient are not added. Existing entries and their names are preserved. Newly collected entries use the imported account name, a resolved BNS name where available, or a shortened address. Transaction history is not scanned to populate the address book.

## Architecture

- The popup interface (`popup.html`, `styles.css`, and the modules under `src/popup/`, bundled to `popup.js`) provides wallet, account, asset, address-book, and settings views.
- The background script (`src/background.ts`) handles provider requests, approvals, site permissions, signing, transaction submission, and metadata and image requests.
- The approval window (`approval.html`, `src/approval.ts`) displays DApp requests and transaction previews for confirmation.
- The content script (`src/content.ts`) and injected provider (`src/inpage.ts`) expose the wallet API to supported web pages.
- TypeScript modules under `src/` are bundled into browser ES modules and minified IIFE scripts by `scripts/build.mjs`. A separate worker runs Clarity simulations.
- `dist-chromium/` and `dist-firefox/` contain the same application code with browser-specific manifests.
- Theme colors are generated by `scripts/palette.mjs` with the same mixing steps in both themes. The light field is anchored to the icon yellow (`#f8e5a2`) and the dark accent is anchored to the icon light green (`#a6c0b2`); the anchors and generated token values are checked against `icons/adicity-mark.svg` and both stylesheets.
- Sponsored transactions use a serialized Stacks transaction as the handoff artifact. Origin signing returns a handoff object with its `type`, `version`, `network`, and `txHex`; `stx_sponsorTransaction` verifies the origin signature, adds the sponsor nonce and fee, and returns the completed transaction without broadcasting it.

## Cache policy

- BNS resolution and simulation preview data are not cached in memory; each resolution or preview reads from the configured RPC. Changing RPC endpoints does not clear persistent caches.
- The persistent contract cache (8 MiB) stores contract code and related files used by local Clarity simulation; it does not store simulation results. It is namespaced by network and RPC endpoint and evicts least recently used entries. The cache can be cleared from Settings.
- Persistent token/collectible metadata and token-info data are capped at 2 MiB, and remote image blobs at 64 MiB; both evict the oldest fetched entries. Changing gateways clears these metadata and image caches. Image fetch failures are remembered for 10 seconds, and popup image object URLs are capped at 96 entries.
- Token metadata and token-info caches store identity and metadata only. Owner-specific balances are fetched independently, and balance failures stay separate from metadata validity and cache entries.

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

`npm test` builds the extension and runs the Node test suite. `npm run typecheck` checks the TypeScript sources. `npm run release` is the release gate and includes the packaged archives.

CI also runs a headless-Firefox approval smoke test (`tests/browser/approval_smoke.py`) after building the extension.

## Permissions and data handling

- The manifests request the `storage` and `alarms` permissions, and host access to HTTPS origins, `localhost`, and `127.0.0.1` for provider injection, RPC requests, and metadata and image requests.
- The DApp provider is injected into HTTPS pages and local loopback pages. It is not injected into other HTTP pages or `file://` pages.
- The encrypted vault stores all wallets, imported private-key accounts, and their metadata, including addresses, public keys, derivation paths, and names. It is unlocked by one password. It uses Argon2id (64 MiB memory, 3 iterations, parallelism 1, 16-byte salt) and AES-256-GCM; wallet and private-account secrets are bound to their identifiers with additional authenticated data. The unlock expiry and a session metadata key are kept in session storage while unlocked.
- Password and private-key fields use masked text inputs rather than native browser password fields; the extension does not use browser credential storage for them. Passwords may contain arbitrary Unicode. The 64-bit minimum is applied to the UTF-8 encoding. Password fields are cleared after submission attempts and when leaving a view. Recovery phrases and private keys revealed in Settings are removed from the page after 60 seconds, on lock, on view changes, when the popup is hidden, and on unload.
- Local storage contains the encrypted vault, settings, token and collectible lists, metadata caches, the address book, site permissions, and pending nonce reservations.
- Metadata and image caches can be cleared from Settings; changing gateways also clears them. Images supplied as data URIs are stored with their metadata instead of being duplicated.
- Token and collectible metadata and images are requested through the background script using the HTTPS URLs declared by token and collectible data, or the built-in or configured IPFS/Arweave gateways for IPFS/Arweave URIs. Remote requests use HTTPS and reject URLs containing credentials. Failed IPFS reads are retried through the built-in fallback gateway `gateway.pinata.cloud`. Redirects are not followed, and responses are checked for content type and size. RPC fallback JSON is read directly from the configured RPC host with a response-size limit.
- The extension does not include analytics or telemetry. Account addresses, BNS lookups, and transaction data are sent to the configured RPC endpoints. Metadata and image requests are sent to the HTTPS hosts declared by token and collectible data and to IPFS/Arweave gateways; failed IPFS reads are retried through `gateway.pinata.cloud`.

## Limitations

- Hardware wallets are not supported.
- Bitcoin, PSBT, Ordinals, and Runes are not supported.
- BNS resolution covers base names (`name.namespace`) and one-level subdomains (`label.name.namespace`) whose parent name has an inline JSON zonefile; external subdomain files and CID/URL zonefiles are not resolved.

## Accessibility

The interface uses ARIA tabs with keyboard navigation and visible focus indicators.

## License

GPL-3.0-only. See `LICENSE` and `THIRD_PARTY_NOTICES.md`.
