// Adicity source boundaries. Run with: npm run lint:arch
const config = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Source modules must not depend on each other in a cycle.",
      from: {},
      to: { circular: true },
    },
    {
      name: "vault-internals-stay-isolated",
      severity: "error",
      comment: "The vault's type, key, and crypto primitives may only depend on each other.",
      from: { path: "^src/wallet-(types|crypto|keys)\\.ts$" },
      to: {
        path: "^src/",
        pathNot: "^src/wallet-(types|crypto|keys)\\.ts$",
      },
    },
    {
      name: "core-does-not-depend-on-runtime-or-ui",
      severity: "error",
      comment:
        "Wallet, transaction, preview, and data modules must not depend on the background, provider actions, approval, or popup code.",
      from: {
        path: "^src/(?!background\\.ts$|approval\\.ts$|content\\.ts$|inpage\\.ts$|provider-actions\\.ts$|provider-params\\.ts$|popup/)",
      },
      to: {
        path: "^src/(background\\.ts$|approval\\.ts$|content\\.ts$|inpage\\.ts$|provider-actions\\.ts$|provider-params\\.ts$|popup/)",
      },
    },
    {
      name: "provider-does-not-depend-on-ui-or-runtime",
      severity: "error",
      comment: "Provider validation and action handlers must remain callable from the background without pulling in UI or entrypoint code.",
      from: { path: "^src/(provider-actions|provider-params)\\.ts$" },
      to: { path: "^src/(popup/|background\\.ts$|approval\\.ts$|content\\.ts$|inpage\\.ts$)" },
    },
    {
      name: "ui-does-not-depend-on-runtime-internals",
      severity: "error",
      comment: "Popup and approval code communicate with runtime internals through extension messages and shared modules.",
      from: { path: "^src/(popup/|approval\\.ts$)" },
      to: { path: "^src/(background\\.ts$|provider-actions\\.ts$|provider-params\\.ts$|content\\.ts$|inpage\\.ts$)" },
    },
    {
      name: "injected-scripts-stay-light",
      severity: "error",
      comment: "Injected page scripts must not pull in wallet, provider, approval, or background implementation code.",
      from: { path: "^src/(content|inpage)\\.ts$" },
      to: { path: "^src/(wallet|background|provider|approval|popup|simulation|preview|metadata|sponsored)\\." },
    },
    {
      name: "no-dev-dependencies-in-source",
      severity: "error",
      comment: "Source modules must not import devDependencies.",
      from: { path: "^src/" },
      to: { dependencyTypes: ["npm-dev"], dependencyTypesNot: ["type-only"] },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.json" },
    exclude: { path: "^src/.*\\.d\\.ts$" },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};

export default config;
