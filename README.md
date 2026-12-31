# Adicity Wallet

Adicity is a browser extension wallet for the Stacks blockchain, with builds for Chromium and Firefox. It stores BIP-39 mnemonic wallets and imported private-key accounts in a locally encrypted vault, supports STX, SIP-010 fungible tokens, and SIP-009 collectibles, and exposes a DApp provider with approval previews. BNSv2 name resolution, SIP-018 structured-data signing, sponsored transactions, and local Clarity simulation are integrated into the wallet interface. Encrypted vault backup files export and restore the full vault, optionally with settings, address book, and asset lists.

Current version: **1.3.3**. The interface is available in English and Chinese (`zh`).

## Contents

- [Features](#features)
- [DApp provider](#dapp-provider)
- [Security](#security)
- [Permissions and data handling](#permissions-and-data-handling)
- [Architecture and repository layout](#architecture-and-repository-layout)
- [Build, test, and quality checks](#build-test-and-quality-checks)
- [Releasing and versioning](#releasing-and-versioning)
- [Load locally](#load-locally)
- [Limitations](#limitations)
- [Accessibility](#accessibility)
- [License](#license)

## Features

- **Wallets and accounts:** Multiple BIP-39 mnemonic wallets and imported private-key accounts. Mnemonic wallets derive accounts using `m/44'/5757'/account'/change/index`, with `m/44'/5757'/0'/0/0` as the default path. Private keys can be entered as 64-character hex, 66-character hex ending in `01`, or compressed/uncompressed WIF; the compressed or uncompressed form is preserved. Mnemonic wallets and derived accounts can be added, derived, renamed, and removed; imported private-key accounts can be added, renamed, and removed.
- **Vault access:** One vault password unlocks all wallets and accounts in the vault. The active session can be locked manually or expires according to the auto-lock timer. Changing the vault password re-encrypts the vault. Recovery phrases and private keys can be revealed after password verification and are cleared automatically.
- **Backup and restore:** Settings → Security → Backup & restore exports or restores one JSON file containing the encrypted vault (all wallets, accounts, names, and active selections). Export requires no password and writes no plaintext vault data, recovery phrase, private key, or password. Optional plain-text app data can be included: settings, address book (with automatic-collection markers), and token/collectible lists; connected sites, caches, pending requests, and session data are excluded. First-run setup offers Restore from backup; replacing an existing vault requires a warning. Validation and decryption details are under [Security](#security). Backups are migration snapshots, not synchronization.
- **Networks:** Mainnet and testnet are supported, each with a configurable Stacks API/RPC endpoint. Switching to an account or wallet on the other network asks for confirmation.
- **Assets and activity:** Balances, recent activity, SIP-010 tokens, and SIP-009 collectibles for the active account. Tokens and collections can be added by contract identifier and removed; adding one scans the active address's holdings and offers unadded matches, while manual contract entry remains available.
- **Transfers and receive:** Direct STX, SIP-010, and SIP-009 transfers support fee priority or a custom fee and show a review before signing. Recipients can be Stacks addresses or BNS names, and outgoing recipients are added to the address book after broadcast. The Receive view shows the active account address, its network, and a QR code.
- **BNSv2 names:** Base names (`name.namespace`) resolve to their current NFT owner. One-level subdomains (`label.name.namespace`) resolve through the parent name's inline JSON zonefile. Owned base names are discovered from BNSv2 NFT holdings and included in Collectibles by default. Resolved addresses are displayed before direct sends and stored in address-book entries rather than kept as live name bindings. BNS names are accepted as recipients in direct sends and address-book entries; provider transfer methods take Stacks addresses.
- **Address book:** Manual add, edit, and remove, plus automatic collection of imported private-key account addresses and outgoing transfer recipients after imports and broadcasts. Incoming transfers, contract principals, and non-transfer calls are not added, and transaction history is not scanned. Existing entries and names are preserved. Automatic entries use the imported account name, a resolved BNS name where available, or a shortened address; entries can display resolved BNS names.
- **DApp provider and approvals:** The in-page provider exposes Stacks connection, transfer, contract, deployment, and signing methods. Connections are scoped to site origin, account, and network and can be reviewed or removed in Settings. Signing and transaction requests require a connected site and open an approval window with request details, previews, and warnings. See [DApp provider](#dapp-provider) and [Security](#security).
- **SIP-018 signer:** A Settings form signs SIP-018 structured data with the active network's chain ID, a domain name and version, optional additional domain fields, and a Clarity message.
- **Sponsored transactions:** The provider verifies an origin-signed sponsored transaction, adds the sponsor fee and a sponsor nonce, and returns the completed transaction for broadcast without broadcasting it.
- **Local Clarity simulation:** In approval windows, contract calls, SIP-010 and SIP-009 transfers, and raw transactions containing contract-call payloads can be simulated locally. The simulation reports a return value, events, and execution cost. Simulations are advisory; native STX transfers, contract deployments, and other payload types are not locally simulated.
- **Settings:** General (language and theme), Security (auto-lock timer: 5, 15, or 30 minutes with a 15-minute default; backup and restore; password change; recovery phrase and private-key reveal), Wallet (address book, connected sites), Network (RPC endpoints and IPFS/Arweave gateways), and Advanced (SIP-018 signer and per-cache sizes and clearing). Theme changes apply immediately. Changing the language reloads the popup and reopens the current Settings view.
- **Amount formatting:** Amounts are shown with up to their full significant digits; exact displays remove fractional trailing zeros, and there is no fixed five-significant-digit or six-decimal-place cap. Dashboard STX and token balances fit the available width by trying plain decimal and scientific notation at the same significant-digit budget, preferring scientific notation when the first significant digit is at or below 10^-6. When the width requires fewer significant digits than the value has, the value is rounded to the chosen precision, padded to that precision, and prefixed with `~`; exact values carry no `~`. Input fields, previews, token details, and other readouts use full-precision plain decimal text.

## DApp provider

The content script injects the provider into the top-level frame of HTTPS pages and `localhost`/`127.0.0.1` pages. It does not inject into other HTTP pages, `file://` pages, or subframes. The provider is exposed as `window.AdicityProvider` and, when that name is unused, `window.StacksProvider`. An `AdicityProvider` entry is also registered in `window.wbip_providers`.

The provider object exposes `isAdicity`, `name`, `icon`, `request(method, params)`, `supportedMethods()`, and `getProductInfo()`. `request` resolves to a JSON-RPC 2.0 response object and rejects with an error object containing `code` and `message`.

Supported request methods:

| Area                    | Methods                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| Connection              | `getAddresses`, `stx_getAddresses`, `getInfo`                                                                   |
| Transfers and contracts | `stx_transferStx`, `stx_transferSip10Ft`, `stx_transferSip9Nft`, `stx_callContract`, `stx_deployContract`       |
| Signing                 | `stx_signMessage`, `stx_signStructuredMessage`, `stx_signTransaction`, `stx_sponsorTransaction`, `stx_signHash` |

`getInfo` returns the provider name and version without opening an approval. `getAddresses` returns `{ addresses }`; `stx_getAddresses` returns the address array directly. Each address entry includes `address`, `publicKey`, and `derivationPath`. Connection methods open a connection approval unless the site already has permission for the active account and network. Signing, transfer, deployment, and contract requests require that permission and open an approval window.

Provider requests are validated at the background entry point before approval or dispatch:

- Unknown methods return `-32601`; malformed or missing fields return `-32602`.
- Recipients for provider transfer methods must be Stacks addresses or contract principals; BNS names are accepted by the popup's send forms and address book, not by provider transfer methods.
- Fees can be supplied as an explicit `fee` (in microSTX) or selected with `feePriority`: `low`, `standard`, or `high`. An explicit `fee` is used as a custom fee and takes precedence. The `custom` value of `feePriority`, and unrecognized priority values, are accepted; when no explicit `fee` is supplied, estimation uses the default low priority.
- `postConditionMode` accepts `allow`, `deny`, or `originator` (or the corresponding numeric `PostConditionMode` value). The default is `deny`. Previews display the mode and warn for `allow` and `originator`.
- Site-supplied nonces and fees are validated and carried into the preview and approval quote.

Approval windows show the site origin, request details, raw request JSON, transaction previews with fees and post-conditions where applicable, and warnings. An approval window expires after two minutes. Only one approval request per origin can be pending at a time; an origin is limited to 20 approval requests per minute, and at most five approvals can be pending overall. Account or network changes invalidate pending approvals.

Provider errors use the following codes:

| Code     | Meaning                                                                                                   |
| -------- | --------------------------------------------------------------------------------------------------------- |
| `-32601` | Unsupported method                                                                                        |
| `-32602` | Invalid request parameters                                                                                |
| `-32603` | Internal error, including failures during signing or broadcast                                            |
| `-32000` | Provider busy: approval rate limit, another approval already open, too many pending approvals, or timeout |
| `4001`   | User rejected the request or the approval window was closed                                               |
| `4100`   | Unauthorized: site not connected, connection revoked, no active account, or account context changed       |

## Security

- **Vault:** All wallets, imported private-key accounts, and their metadata are stored in a single version 3 vault. The password is processed with Argon2id (64 MiB memory, 3 iterations, parallelism 1, 16-byte salt) to derive a 256-bit key. Secrets and metadata are encrypted with AES-256-GCM; additional authenticated data binds records to their identifiers, and a separate metadata key is wrapped with the password-derived key.
- **Backup files:** Export copies the v3 encrypted vault record unchanged; the vault password is not requested or written, and the vault record remains protected only by the existing Argon2id/AES-GCM encryption. A SHA-256 checksum covers exported fields. Import rejects files over 2 MiB, invalid envelopes or app data, unsupported versions, checksum mismatches, and records that fail decryption; every encrypted wallet and private-key account is verified before replacement. Malformed or unsupported local vault records are never overwritten. Optional app data is plain text only when selected. Import and export happen locally; no server is contacted.
- **Passwords:** Passwords may contain arbitrary Unicode. New and changed passwords must be at least 64 bits when encoded as UTF-8; existing passwords remain valid for unlocking. Password and private-key fields use masked text inputs rather than browser password inputs, and the extension does not use browser credential storage. Password fields are cleared after submission and when leaving a view. Revealed recovery phrases and private keys are cleared after 60 seconds and when the popup is hidden, navigated away from, locked, or closed.
- **Sessions:** The unlock expiry and session metadata key are kept in `browser.storage.session`; the vault key is not persisted. The wallet can be locked manually and otherwise expires according to the selected auto-lock interval.
- **Approvals:** Approval windows show request details before signing. When the vault is locked, they prompt for the password before showing account or request details, and signing and transaction approvals verify the password. Open approvals are bound to the active account and network and become invalid if either changes.
- **Preview enforcement:** Non-connect approvals require a current preview and a valid quote. The fee shown in the preview is stored in that quote and reused for the approved transaction, including the sponsor fee, rather than being re-estimated after approval. Site-supplied nonces on transfer, contract-call, and deployment requests are validated and shown as provided by the site. Contract deployments show the contract name, full code, size, and Clarity version when applicable; `stx_signHash` shows a blind-signing warning.
- **Raw transactions and post-conditions:** Raw `stx_signTransaction` and `stx_sponsorTransaction` previews decode contract calls and both unversioned and versioned contract deployments. Unsupported transaction payload types produce an explicit warning instead of a generic preview. Post-condition modes are displayed as `Allow`, `Deny`, or `Originator`, and previews warn for `Allow` and `Originator` modes.
- **Simulation:** Clarity simulation is advisory. Approval previews warn when contract calls are not simulated or when post-condition mode permits broader asset movement (`Allow` or `Originator`).

## Permissions and data handling

- **Browser permissions:** The Chromium and Firefox manifests request `storage` and `alarms`, plus host access to `https://*/*`, `http://localhost/*`, and `http://127.0.0.1/*`. Host access is used for provider injection on HTTPS and loopback pages, configured Stacks API/RPC requests, and token/collectible metadata and image requests. `alarms` is used to expire stale session metadata in the background. Provider injection is limited to HTTPS and loopback pages and does not run on other HTTP pages or `file://` pages.
- **Content security policy:** Both manifests set an extension-pages CSP that permits bundled scripts and styles, HTTPS and loopback connections, `data:`/`blob:` images, and WebAssembly evaluation for local Clarity simulation. Remote code is not loaded.
- **Local data:** `browser.storage.local` contains the encrypted vault, extension settings (including auto-lock, RPC, and gateway configuration), token and collectible lists, address book, connected-site permissions, pending nonce reservations, and metadata caches. `browser.storage.session` contains the unlock expiry and session metadata key. `localStorage` contains the UI language and theme preferences. IndexedDB holds the image and contract-code caches.
- **Caches:** The metadata cache is limited to 2 MiB, the image cache to 64 MiB, and the contract cache to 8 MiB; each can be cleared separately from Settings. Changing IPFS/Arweave gateways clears the metadata and image caches. Changing RPC endpoints does not clear existing caches. The contract cache stores contract code and related Clarity files for local simulation, not simulation results.
- **Network requests:** The default Stacks API endpoints are `https://api.hiro.so` (mainnet) and `https://api.testnet.hiro.so` (testnet); both are configurable. The default IPFS and Arweave gateways are `https://ipfs.io` and `https://arweave.net`, and a failed IPFS read is retried through `https://gateway.pinata.cloud`. Configured Stacks API/RPC endpoints receive account addresses, balances, activity, token and contract reads, BNS lookups, fee and nonce requests, and transaction broadcasts. Token and collectible metadata and images are requested from HTTPS URLs declared by asset data or from the configured gateways.
- **Remote resource limits:** Remote metadata and image requests require HTTPS, reject URLs containing credentials, do not follow redirects, use a 15-second timeout, and enforce response limits of 512 KiB for metadata and 4 MiB for images. Responses are restricted to JSON/text content types for metadata and supported image types for images. Custom RPC endpoints must use HTTPS; HTTP is allowed only for `localhost` and `127.0.0.1`.
- **No project backend or telemetry:** The extension does not include analytics or telemetry and does not use a project-operated server.

## Architecture and repository layout

| Path                                                                                            | Contents                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`                                                                                          | Extension TypeScript modules: vault, provider, previews, simulation, caches, BNS, SIP-018, sponsored transactions, and popup logic.                         |
| `src/popup/`                                                                                    | Popup views, state, event bindings, formatting, and UI helpers.                                                                                             |
| `popup.html`, `approval.html`, `styles.css`, `approval.css`, `icons/`                           | Extension UI and static assets.                                                                                                                             |
| `qrcode.js`, `browser-compat.js`, `theme-init.js`                                               | Static helpers for QR rendering, the `browser` API alias, and pre-render theme initialization.                                                              |
| `manifest.json`, `manifest.firefox.json`                                                        | Browser-specific manifests; their `version` fields match `package.json`.                                                                                    |
| `tests/`                                                                                        | Node test suites and `tests/browser/` (Selenium/Firefox smoke tests and fixture page).                                                                      |
| `scripts/`                                                                                      | `build.mjs` (esbuild bundling and staging), `package.py` (zip archives), `verify_release.py` (release checks), and `palette.mjs` (theme palette generator). |
| `.github/workflows/`                                                                            | CI, headless-Firefox smoke test, and weekly dependency audit.                                                                                               |
| `.prettierrc.json`, `eslint.config.js`, `architecture.rules.mjs`, `knip.json`, `tsconfig*.json` | Formatting, linting, dependency-direction, unused-code, and TypeScript configuration.                                                                       |
| `.build/`, `dist-chromium/`, `dist-firefox/`, `adicity*.zip`                                    | Generated build output; ignored by git.                                                                                                                     |

Runtime and build structure:

- `popup.html`, `styles.css`, and `src/popup/` implement the wallet views; event bindings are split across `src/popup/events-*.ts` and assembled by `src/popup/events.ts`. `popup.js` is generated from `src/popup/main.ts`. `approval.html` and `src/approval.ts` implement DApp approval windows.
- `src/background.ts` handles approval windows, rate limits, site permissions, and remote fetch requests; `src/provider-params.ts` validates provider request parameters, `src/provider-errors.ts` defines error codes, and `src/provider-actions.ts` implements signing and transaction submission. `src/content.ts` and `src/inpage.ts` inject and bridge the page provider.
- Shared modules under `src/` implement the vault (`src/wallet.ts` with `wallet-keys.ts`, `wallet-crypto.ts`, and `wallet-types.ts`), backup serialization and validation (`src/vault-backup.ts`), BNS resolution, address book, asset and activity loading, SIP-018 signing, sponsored transactions, Clarity simulation (`src/simulation.ts` with `src/preview-*.ts` helpers), and caches. Popup backup collection, validation, and restore orchestration live in `src/popup/backup.ts` with event bindings in `src/popup/events-backup.ts`. A Web Worker (`src/clarity-simulation-worker.ts`) runs local Clarity simulations.
- `scripts/build.mjs` bundles the entry points (including `popup.js` from `src/popup/main.ts`) with esbuild under `.build/`, then stages the generated bundles and static extension files into `dist-chromium/` and `dist-firefox/`. Both distributions contain the same application code with browser-specific manifests; Chromium uses a module service worker, while Firefox uses background scripts. `scripts/package.py` creates the zip archives.

## Build, test, and quality checks

Requirements:

- Node.js 22.13 or newer (CI uses Node.js 22), npm, and Python 3.
- Firefox, geckodriver, and the Python dependencies in `tests/browser/requirements.txt` are required only for the browser smoke test.

```bash
npm ci
npm run release
```

`npm run release` runs the quality checks and Node test suite, builds both browser targets, writes `dist-chromium/`, `dist-firefox/`, `adicity.zip`, and `adicity-firefox.zip`, and verifies the version fields and packaged manifests.

| Command                      | Purpose                                                                                      |
| ---------------------------- | -------------------------------------------------------------------------------------------- |
| `npm run quality`            | Runs Prettier check, typed ESLint, dependency-direction checks, Knip, and TypeScript checks. |
| `npm test`                   | Builds the extension and runs the Node test suite.                                           |
| `npm run build`              | Bundles and stages `dist-chromium/` and `dist-firefox/`.                                     |
| `npm run package`            | Creates `adicity.zip` and `adicity-firefox.zip` from the staged distributions.               |
| `npm run verify:release`     | Checks version fields, built archives, and packaged manifests.                               |
| `npm run verify:release:tag` | Additionally checks that the working tree is clean and `v<version>` points at HEAD.          |
| `npm run typecheck`          | Checks the shared and popup TypeScript projects.                                             |
| `npm run format`             | Applies Prettier formatting.                                                                 |
| `npm run lint:fix`           | Applies ESLint fixes.                                                                        |
| `npm run lint:prune`         | Removes unused entries from `eslint-suppressions.json`.                                      |

Quality and test coverage:

- The Node test suite covers vault encryption and KDF handling, password policy, vault backup and restore, provider parameter validation and error codes, transaction preview and quote handling, fee validation, metadata and image caching, remote fetch limits, BNS resolution, SIP-018 signing, sponsored transactions, nonce handling, site permissions, release verification, popup API symbols, i18n, and theme/style invariants.
- `eslint-suppressions.json` records existing ESLint findings; new findings are not added automatically.
- The headless-Firefox smoke test (`tests/browser/approval_smoke.py`) covers wallet setup, settings cache labels, language switching while remaining in Settings, site connection, provider protocol error codes, wrong-password handling, a previewed `stx_signMessage` approval, the `stx_signHash` blind-signing warning, and user rejection.
- The headless-Firefox backup smoke test (`tests/browser/backup_smoke.py`) covers setup and restore-only entry points, export downloads and plaintext checks, replacement warnings, malformed and wrong-password rejection, and restored settings, address book, asset lists, and accounts.
- CI runs three jobs on pushes, pull requests, and manual dispatch: `quality` (quality checks), `verify` (typecheck, tests, packaging, release verification, tag verification on tag pushes, and `npm audit --audit-level=high`), and `browser-smoke` (headless Firefox running both smoke tests). A scheduled `Dependency audit` workflow runs `npm audit --audit-level=high` every Monday at 06:00 UTC and can be triggered manually.
- To run the smoke tests locally after `npm run build && npm run package`:

```bash
pip install -r tests/browser/requirements.txt
FIREFOX_BINARY=/path/to/firefox GECKODRIVER=/path/to/geckodriver python3 tests/browser/approval_smoke.py
FIREFOX_BINARY=/path/to/firefox GECKODRIVER=/path/to/geckodriver python3 tests/browser/backup_smoke.py
```

## Releasing and versioning

The current version is **1.3.3**. Version values are kept in sync across `package.json`, `manifest.json`, `manifest.firefox.json`, and the root entries of `package-lock.json`. Release archives are named `adicity.zip` (Chromium) and `adicity-firefox.zip` (Firefox).

A release cut follows this sequence:

1. Set the new version in all version fields listed above.
2. Run `npm run release`; this produces the archives and runs `verify:release`.
3. Commit the version update and push the branch; wait for CI.
4. Create a `v<version>` tag on the release commit and push the tag. The tag push runs `verify:release:tag` in CI, which checks the version fields and archives, requires a clean working tree, and verifies that the tag points at HEAD.
5. Attach the generated zip archives to a GitHub Release.

Existing tags are not moved by the release tooling, and no workflow automatically creates a tag or publishes a GitHub Release.

## Load locally

Build or package the extension first.

- Chromium (103+): open `chrome://extensions`, enable Developer mode, and load `dist-chromium/` as an unpacked extension.
- Firefox (121+): open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on, and select `dist-firefox/manifest.json`.

## Limitations

- Supported browsers are Chromium 103+ and Firefox 121+; other browsers and mobile browsers are not supported.
- Hardware wallets are not supported.
- Bitcoin, PSBT, Ordinals, and Runes are not supported.
- Only Stacks mainnet and testnet are supported; custom endpoints must implement the Stacks API/RPC interfaces used by the wallet.
- Backup and restore is a manual migration snapshot, not synchronization: restore replaces the vault and any included settings, address book, or asset lists without merging; omitted sections remain unchanged. Password changes require a new export, and concurrent use of a restored vault on multiple devices is not coordinated.
- Optional app data in backups is plain text; a backup file and its vault password together grant access to the vault.
- Only backup format version 1 and vault format v3 are supported; malformed or unsupported local vault records are not overwritten. Backup files are local downloads and imports; there is no cloud backup.
- The vault password cannot be recovered; recovery phrases and private keys are the only way to restore access.
- BNS resolution supports base names and one-level subdomains whose parent name has an inline JSON zonefile. External subdomain files and CID/URL zonefiles are not resolved. Subdomains must resolve to a standard Stacks address; they are not enumerated as owned names or used as primary names, and the Receive view does not display BNS names.
- Address book auto-collection does not scan transaction history and does not add incoming transfers, contract principals, or non-transfer calls.
- Local Clarity simulation is advisory and limited to the payload types listed in [Features](#features); native STX transfers and contract deployments are not locally simulated.
- Provider transfer methods accept Stacks addresses rather than BNS names.
- Remote metadata and image requests are restricted to HTTPS URLs without credentials or redirects, with the response limits described in [Permissions and data handling](#permissions-and-data-handling).

## Accessibility

The dashboard tabs use ARIA tab semantics (`tablist`, `tab`, `tabpanel`) with arrow-key, Home, and End navigation. Interactive elements use `focus-visible` outlines, and the styles include `prefers-reduced-motion` handling.

## License

GPL-3.0-only. See `LICENSE` and `THIRD_PARTY_NOTICES.md`.
