# Third-party notices

Adicity is licensed under GPL-3.0-only. The packaged browser extension also includes the following third-party software:

- **Clarinet SDK for the Web** (`@stacks/clarinet-sdk-browser` 4.3.0) and **Clarinet SDK WASM** (`@stacks/clarinet-sdk-wasm-browser` 4.3.0) — GPL-3.0. Copyright Stacks Labs. These provide the Clarity VM and Clarinet's browser simulation APIs. Source: https://github.com/stx-labs/clarinet/tree/v4.3.0
- **Stacks.js** (`@stacks/network`, `@stacks/transactions`, `@stacks/wallet-sdk`, and transitive packages) — MIT. Copyright their respective contributors.
- **@noble/hashes**, **@scure/bip32**, and **@scure/bip39** — MIT. Copyright their respective contributors.
- **QR Code Generator for JavaScript** by Kazuhiko Arase — MIT (its license notice is included in `qrcode.js`).

The full text of the GPL-3.0 license is in `LICENSE`. Dependency versions are recorded in `package-lock.json`. The corresponding source for the bundled Clarinet components is available from the upstream Clarinet repository; the Adicity source is the source repository from which this extension was built.
