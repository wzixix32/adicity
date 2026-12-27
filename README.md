# Adicity Wallet

Adicity is a browser wallet extension for Stacks, available for Chromium and Firefox. It keeps mnemonic wallets and imported private-key accounts in a locally encrypted vault, supports STX, SIP-010 token, and SIP-009 collectible transfers, and provides a DApp provider with approval previews, BNSv2 resolution, SIP-018 signing, sponsored transactions, and local Clarity simulation. The interface is available in English and Traditional Chinese.

## Features

- **Wallets and accounts:** Multiple mnemonic wallets with derived accounts and imported private-key accounts (hex or WIF). Imported private keys preserve their compressed or uncompressed form: 64-character hex and uncompressed WIF derive an uncompressed address, while 66-character hex ending in `01` and compressed WIF derive a compressed address. Wallets and accounts can be created, imported, derived, renamed, and removed, and one vault password protects them all.
- **Networks:** Mainnet and testnet support, each with its own configurable Stacks API/RPC endpoint. Switching to an account or wallet on the other network asks for confirmation.
- **Assets and activity:** Balances, recent activity, SIP-010 tokens, and SIP-009 collectibles for the active account. Tokens and collections can be added by contract identifier; adding one scans the active address's holdings and offers unadded matches, while manual contract entry remains available.
- **Transfers and receive:** Direct STX, SIP-010, and SIP-009 transfers support fee priority or a custom fee and show a review before signing. Recipients can be Stacks addresses or BNS names, and outgoing recipients are added to the address book after broadcast. The Receive view shows the active account address, its network, and a QR code.
- **BNSv2 names:** Base names (`name.namespace`) resolve to their current NFT owner. One-level subdomains (`label.name.namespace`) resolve through the parent name's inline JSON zonefile. Owned base names are discovered from BNSv2 NFT holdings and included in Collectibles by default. Resolved addresses are displayed before direct sends and stored in address-book entries rather than kept as live name bindings. BNS names are accepted as recipients in direct sends and address-book entries; provider transfer methods take Stacks addresses.
- **Address book:** Manual add, edit, and remove, plus automatic collection of imported private-key account addresses and outgoing transfer recipients after imports and broadcasts. Incoming transfers, contract principals, and non-transfer calls are not added, and transaction history is not scanned. Existing entries and names are preserved. Automatic entries use the imported account name, a resolved BNS name where available, or a shortened address; entries can display resolved BNS names.
- **DApp provider and approvals:** The in-page provider exposes Stacks connection, transfer, contract, and signing methods. Connections are scoped to the site origin, account, and network and can be reviewed or removed in Settings. Signing and transaction requests require a connected site and open an approval window with request details and warnings. See [DApp provider](#dapp-provider) and [Security](#security).
- **SIP-018 signer:** A Settings form signs SIP-018 structured data with the active network's chain ID, a domain name and version, optional additional domain fields, and a Clarity message.
- **Sponsored transactions:** The provider verifies an origin-signed sponsored transaction, adds the sponsor fee and a sponsor nonce, and returns the completed transaction for broadcast without broadcasting it.
- **Local Clarity simulation:** Contract calls, SIP-010 and SIP-009 transfers, and contract-call transactions can be simulated locally from approval previews, showing the return value, events, and execution cost. Simulations are advisory; native STX transfers and contract deployments are not locally simulated.
- **Settings:** Language, theme, auto-lock timer (5, 15, or 30 minutes; default 15), RPC endpoints, IPFS/Arweave gateways, cache sizes and clearing, address book, connected sites, password change, recovery phrase and private-key reveal, and the SIP-018 signer.

## DApp provider

The content script injects the provider into HTTPS pages and `localhost`/`127.0.0.1` pages; it does not inject it into other HTTP pages or `file://` pages. The provider is exposed as `window.AdicityProvider` and, when that name is unused, `window.StacksProvider`. It exposes `request(method, params)`, `supportedMethods()`, and `getProductInfo()`.

Supported request methods:

| Area                    | Methods                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| Connection              | `getAddresses`, `stx_getAddresses`, `getInfo`                                                                   |
| Transfers and contracts | `stx_transferStx`, `stx_transferSip10Ft`, `stx_transferSip9Nft`, `stx_callContract`, `stx_deployContract`       |
| Signing                 | `stx_signMessage`, `stx_signStructuredMessage`, `stx_signTransaction`, `stx_sponsorTransaction`, `stx_signHash` |

`getInfo` returns the provider name and version without opening an approval. Connection methods open a connection approval unless the site already has permission for the active account and network. Signing and transaction methods require that permission and open an approval window; provider transfer methods take Stacks addresses rather than BNS names. Provider requests are validated at the background entry point before approval or dispatch; malformed fields and unsupported enum values are rejected. Account or network changes invalidate pending approvals.

Approval windows show the site origin, request details and raw request JSON, transaction previews with fees and post-conditions where applicable, and warnings. An approval window expires after two minutes. Each origin may have one pending approval and up to 20 approval requests per minute, and at most five approvals can be pending overall.

## Security

- **Vault:** All wallets, imported private-key accounts, and their metadata are stored in a single version 3 vault. The password is processed with Argon2id (64 MiB memory, 3 iterations, parallelism 1, 16-byte salt) to derive a 256-bit key. Secrets and metadata are encrypted with AES-256-GCM; additional authenticated data binds records to their identifiers, and a separate metadata key is wrapped with the password-derived key.
- **Passwords:** Passwords may contain arbitrary Unicode. New and changed passwords must be at least 64 bits when encoded as UTF-8, and existing passwords remain valid for unlocking. Password and private-key fields use masked text inputs rather than native browser password fields, and the extension does not use browser credential storage. Password fields are cleared after submission and when leaving a view; revealed recovery phrases and private keys are cleared after 60 seconds and when the popup is hidden, navigated away from, locked, or closed.
- **Sessions:** The unlock expiry and a session metadata key are kept in session storage; the password-derived vault key is not persisted. The wallet can be locked manually and otherwise expires according to the selected auto-lock interval.
- **Approvals:** Approval windows show request details before signing. When the vault is locked, they prompt for the password before showing account or request details, and signing and transaction approvals verify the password. Open approvals are bound to the active account and network and become invalid if either changes.
- **Preview enforcement:** Non-connect approvals require a current preview and a valid quote. The fee shown in the preview is stored in that quote and reused for the approved transaction, including the sponsor fee, rather than being re-estimated after approval. Site-supplied nonces on transfer, contract-call, and deployment requests are validated and shown as provided by the site. Contract deployments show the contract name, full code, size, and Clarity version when applicable; `stx_signHash` shows a blind-signing warning.
- **Raw transactions and post-conditions:** Raw `stx_signTransaction` and `stx_sponsorTransaction` previews decode contract calls and both unversioned and versioned contract deployments. Unsupported transaction payload types produce an explicit warning instead of a generic preview. Post-condition modes are displayed as `Allow`, `Deny`, or `Originator`, and previews warn for `Allow` and `Originator` modes.
- **Simulation:** Clarity simulation is advisory. Approval previews warn when contract calls are not simulated or when post-condition mode permits broader asset movement (`Allow` or `Originator`).

## Permissions and data handling

- **Browser permissions:** The Chromium and Firefox manifests request `storage` and `alarms`, plus host access to `https://*/*`, `http://localhost/*`, and `http://127.0.0.1/*`. Host access is used for provider injection on HTTPS and loopback pages, configured Stacks API/RPC requests, and token/collectible metadata and image requests. Provider injection is limited to HTTPS and loopback pages and does not run on other HTTP pages or `file://` pages.
- **Local data:** `browser.storage.local` contains the encrypted vault, extension settings (including auto-lock, RPC, and gateway configuration), token and collectible lists, address book, connected-site permissions, pending nonce reservations, and metadata caches. `browser.storage.session` contains the unlock expiry and session metadata key. `localStorage` contains the UI language and theme preferences. IndexedDB holds the image and contract-code caches.
- **Caches:** The metadata cache is limited to 2 MiB, the image cache to 64 MiB, and the contract cache to 8 MiB; each can be cleared from Settings. Changing IPFS/Arweave gateways clears the metadata and image caches. Changing RPC endpoints does not clear existing caches. The contract cache stores contract code for local simulation, not simulation results.
- **Network requests:** Configured Stacks API/RPC endpoints receive account addresses, balances, activity, token and contract reads, BNS lookups, fee and nonce requests, and transaction broadcasts. Token and collectible metadata and images are requested from HTTPS URLs declared by asset data or from configured IPFS/Arweave gateways; a failed IPFS read is retried through `https://gateway.pinata.cloud`. Remote metadata and image requests require HTTPS, reject URLs containing credentials, do not follow redirects, and enforce timeout and response-size limits. Custom RPC endpoints must use HTTPS; HTTP is allowed only for `localhost` and `127.0.0.1`.
- **No project backend or telemetry:** The extension does not include analytics or telemetry and does not use a project-operated server.

## Architecture

- `popup.html`, `styles.css`, and the TypeScript modules under `src/popup/` implement the wallet views; event bindings are split across `src/popup/events-*.ts` and assembled by `src/popup/events.ts`. The build generates `popup.js` from `src/popup/main.ts`. `approval.html` and `src/approval.ts` implement DApp approval windows.
- `src/background.ts` handles approval windows, rate limits, site permissions, and remote fetch requests; `src/provider-params.ts` validates provider request parameters, and `src/provider-actions.ts` implements signing and transaction submission. `src/content.ts` and `src/inpage.ts` inject and bridge the page provider.
- Shared modules under `src/` implement the vault (`src/wallet.ts` with `wallet-keys.ts`, `wallet-crypto.ts`, and `wallet-types.ts`), BNS resolution, address book, asset and activity loading, SIP-018 signing, sponsored transactions, Clarity simulation (`src/simulation.ts` with `src/preview-*.ts` helpers), and caches. A Web Worker (`src/clarity-simulation-worker.ts`) runs local Clarity simulations.
- `scripts/build.mjs` bundles the entry points (including `popup.js` from `src/popup/main.ts`) with esbuild under `.build/`, then stages the generated bundles and static extension files into `dist-chromium/` and `dist-firefox/`. Both distributions contain the same application code with browser-specific manifests. `scripts/package.py` creates the zip archives.

## Build

Requires Node.js 22.13 or newer (CI uses Node.js 22), Python 3, and npm.

```bash
npm ci
npm run release
```

`npm run release` runs the quality checks and Node test suite, builds both browser targets, writes `dist-chromium/`, `dist-firefox/`, `adicity.zip`, and `adicity-firefox.zip`, and verifies the version fields and packaged manifests. `npm test` builds the extension and runs the Node test suite. `npm run typecheck` checks the shared and popup TypeScript projects.

## Load locally

- Chromium (103+): open `chrome://extensions`, enable Developer mode, and load `dist-chromium/` as an unpacked extension.
- Firefox (121+): open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on, and select `dist-firefox/manifest.json`.

## Development and testing

Local quality commands:

```bash
npm run quality      # format:check, lint, lint:arch, check:unused, typecheck
npm run format       # apply Prettier
npm run lint:fix     # apply ESLint fixes
npm run lint:prune   # prune unused ESLint suppressions
npm run verify:release      # check version fields and packaged manifests
npm run verify:release:tag  # additionally require a clean tree and v<version> at HEAD
```

`npm run quality` runs Prettier, typed ESLint, dependency-direction checks, Knip, and typechecking. Existing ESLint findings are recorded in `eslint-suppressions.json`.

CI runs the quality checks, `npm test`, `npm run package`, and `npm audit --audit-level=high` on every push and pull request. A scheduled workflow runs the dependency audit weekly.

CI also runs a headless-Firefox approval smoke test (`tests/browser/approval_smoke.py`) after building and packaging the extension. It covers wallet setup, site connection, a previewed `stx_signMessage` approval, and the `stx_signHash` blind-signing warning. A local run requires the dependencies in `tests/browser/requirements.txt`, Firefox, and geckodriver.

## Limitations

- Hardware wallets are not supported.
- Bitcoin, PSBT, Ordinals, and Runes are not supported.
- Only Stacks mainnet and testnet are supported; custom endpoints must be compatible with the Stacks API/RPC interfaces used by the wallet.
- Only vault format v3 is supported. Older or unsupported vault records are not migrated or overwritten.
- The vault password cannot be recovered; recovery phrases and private keys are the only way to restore access.
- BNS resolution supports base names and one-level subdomains whose parent name has an inline JSON zonefile. External subdomain files and CID/URL zonefiles are not resolved. Subdomains must resolve to a standard Stacks address; they are not enumerated as owned names or used as primary names, and the Receive view does not display BNS names.
- Address book auto-collection does not scan transaction history and does not add incoming transfers, contract principals, or non-transfer calls.
- Local Clarity simulation is advisory; native STX transfers and contract deployments are not locally simulated.

## Accessibility

The interface uses ARIA tab semantics with keyboard navigation and visible focus indicators.

## License

GPL-3.0-only. See `LICENSE` and `THIRD_PARTY_NOTICES.md`.
