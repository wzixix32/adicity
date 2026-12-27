import { AUTOLOCK_KEY, AUTOLOCK_MINUTES, SESSION_EXPIRES_KEY, SESSION_METADATA_KEY, THEME_KEY } from "./constants";
import { CONNECT_METHODS, FEE_METHODS } from "./methods";
import type { ClaritySimulationMessage, ClaritySimulationRequest } from "./clarity-simulation";
import { displayName, startDomTranslations, tr } from "./i18n";

(() => {
  const app = document.getElementById("app") as HTMLElement;
  function applyStoredTheme() {
    try {
      document.documentElement.dataset.theme = localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
    } catch {
      document.documentElement.dataset.theme = "dark";
    }
  }
  applyStoredTheme();
  window.addEventListener("storage", (event) => {
    if (event.key === THEME_KEY) applyStoredTheme();
  });
  startDomTranslations();
  const byId = <T extends HTMLElement>(elementId: string): T => {
    const element = document.getElementById(elementId);
    if (!element) throw new Error(`Missing element: ${elementId}`);
    return element as T;
  };
  const optionalById = <T extends HTMLElement>(elementId: string): T | null => document.getElementById(elementId) as T | null;
  const id = new URLSearchParams(location.search).get("id");
  const APPROVAL_KEEPALIVE_MS = 10_000;
  const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
  const esc = (value: unknown) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  const microToStx = (value: unknown): string => {
    const text = String(value ?? "").trim();
    if (!/^\d+$/.test(text)) return "";
    const micro = BigInt(text);
    const whole = micro / 1000000n;
    const fraction = (micro % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
    return fraction ? `${whole}.${fraction}` : whole.toString();
  };
  const stxToMicro = (value: unknown): bigint => {
    const text = String(value ?? "").trim();
    if (!/^\d+(\.\d+)?$/.test(text)) throw new Error("Enter a valid custom fee in STX");
    const [whole, fraction = ""] = text.split(".");
    if (fraction.length > 6) throw new Error("Custom fee supports up to 6 decimal places");
    const micro = BigInt(whole) * 1000000n + BigInt((fraction + "000000").slice(0, 6));
    if (micro <= 0n) throw new Error("Custom fee must be greater than zero");
    return micro;
  };
  type PreviewField = {
    label: string;
    value: string;
    sub?: string;
    mono?: boolean;
    subMono?: boolean;
    multiline?: boolean;
  };
  type PreviewFee = { amount: string; source: "custom" | "priority"; priority?: "low" | "standard" | "high" };
  type TransactionPreview = {
    fields: PreviewField[];
    warnings: string[];
    simulation?: ClaritySimulationRequest;
    fee?: PreviewFee;
    sponsorFee?: PreviewFee;
  };
  let view = "loading";
  let viewGeneration = 0;
  let currentRequest: any = null;
  let currentAccounts: any[] = [];
  let currentWalletName = "";

  async function isUnlocked() {
    try {
      const data = await browser.storage.session.get([SESSION_EXPIRES_KEY, SESSION_METADATA_KEY]);
      const expiresAt = data[SESSION_EXPIRES_KEY];
      return typeof expiresAt === "number" && Date.now() <= expiresAt && typeof data[SESSION_METADATA_KEY] === "string";
    } catch {
      return false;
    }
  }

  async function unlockWallet(password: string) {
    const wallet = await import(browser.runtime.getURL("wallet-api.js"));
    await wallet.unlockVault(password);
    try {
      const stored = await browser.storage.local.get(AUTOLOCK_KEY);
      const minutes = Number(stored?.[AUTOLOCK_KEY]);
      if ((AUTOLOCK_MINUTES as readonly number[]).includes(minutes)) await wallet.touchSession(minutes * 60 * 1000);
    } catch {
      // Keep the wallet's default session duration if the setting cannot be read.
    }
  }

  function renderAccountList(accounts: any[]): string {
    if (!accounts.length) return `<p class="muted">No accounts are available in this wallet.</p>`;
    return `<div class="account-list">${accounts
      .map(
        (account: any) => `
      <div class="account-row">
        <div class="account-name">${esc(displayName(account.name || "Account"))}</div>
        <div class="mono">${esc(account.address || "")}</div>
      </div>`
      )
      .join("")}
    </div>`;
  }

  function renderConnectDetails(request: any, accounts: any[], walletName: string): string {
    const network = accounts[0]?.network;
    const networkLabel = network === "mainnet" ? "Mainnet" : network === "testnet" ? "Testnet" : "";
    const row = (label: string, main: string) => `<div class="preview-label">${esc(label)}</div><div class="preview-main">${main}</div>`;
    return `<div class="preview-fields">
      ${row("Site", `<div class="mono">${esc(request.origin)}</div>`)}
      ${walletName ? row("Wallet", `<div class="mono">${esc(displayName(walletName))}</div>`) : ""}
      ${networkLabel ? row("Network", `<div class="mono">${esc(networkLabel)}</div>`) : ""}
      ${row("Account", renderAccountList(accounts))}
    </div>`;
  }

  async function rejectRequest(errorEl: HTMLElement) {
    errorEl.textContent = "";
    try {
      const result = await browser.runtime.sendMessage({ type: "REJECT", id });
      if (result?.error) throw new Error(result.error.message || result.error);
      window.close();
    } catch (error) {
      errorEl.textContent = errorText(error);
    }
  }

  // Keep account details out of the locked view; loadRequest() renders them
  // only after the vault has been unlocked.
  function showLocked() {
    const request = currentRequest;
    if (!request) return;
    view = "locked";
    viewGeneration += 1;
    const isConnectRequest = CONNECT_METHODS.has(request.method);
    app.innerHTML = `
      <h1>${isConnectRequest ? "Connect site" : "Approve request"}</h1>
      <div class="card stack">
        <div class="preview-fields">
          <div class="preview-label">Site</div>
          <div class="preview-main"><div class="mono">${esc(request.origin)}</div></div>
        </div>
        <p class="muted">Wallet is locked</p>
        <form id="approval-unlock-form">
          <label>Password
            <input id="approval-password" type="text" class="secret-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore>
          </label>
          <div class="actions">
            <button class="btn btn-primary" type="submit">Unlock</button>
            <button class="btn btn-danger" id="reject" type="button">Reject</button>
          </div>
        </form>
        <div id="error" class="error" role="alert"></div>
      </div>`;
    const passwordInput = byId<HTMLInputElement>("approval-password");
    const unlockForm = byId<HTMLFormElement>("approval-unlock-form");
    const errorEl = byId<HTMLElement>("error");
    const rejectButton = byId<HTMLButtonElement>("reject");
    unlockForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      errorEl.textContent = "";
      const button = unlockForm.querySelector<HTMLButtonElement>("button[type=submit]");
      if (button) button.disabled = true;
      const password = passwordInput.value;
      passwordInput.value = "";
      try {
        await unlockWallet(password);
        await loadRequest();
      } catch (error) {
        if (button) button.disabled = false;
        errorEl.textContent = errorText(error);
      }
    });
    rejectButton.addEventListener("click", () => void rejectRequest(errorEl));
    passwordInput.focus({ preventScroll: true });
  }

  function renderPreviewFields(preview: TransactionPreview): string {
    const fieldsHtml = (preview.fields || [])
      .map((item) => {
        const valueClass = ["preview-value", item.mono ? "mono" : "", item.multiline ? "multiline" : ""].filter(Boolean).join(" ");
        const subClass = `preview-sub${item.subMono ? " mono" : ""}`;
        return `<div class="preview-label">${esc(item.label)}</div><div class="preview-main">
        <div class="${valueClass}">${esc(item.value)}</div>
        ${item.sub ? `<div class="${subClass}">${esc(item.sub)}</div>` : ""}</div>`;
      })
      .join("");
    const warningsHtml = (preview.warnings || []).map((warning) => `<p class="preview-warning">${esc(warning)}</p>`).join("");
    return `<div class="preview-fields">${fieldsHtml}</div>${warningsHtml}`;
  }

  async function loadRequest() {
    const generation = ++viewGeneration;
    let response;
    try {
      response = await browser.runtime.sendMessage({ type: "GET_APPROVAL", id });
      if (response?.error) throw new Error(response.error.message || response.error);
    } catch (error) {
      if (generation !== viewGeneration) return;
      view = "error";
      app.innerHTML = `<h1>${tr("Unable to load request")}</h1><p class="error">${esc(errorText(error))}</p><div class="actions"><button id="close" class="btn btn-danger" type="button">${tr("Close")}</button></div>`;
      byId<HTMLButtonElement>("close").addEventListener("click", () => window.close());
      return;
    }
    if (generation !== viewGeneration) return;
    currentRequest = response.request;
    const request = currentRequest;
    const isConnectRequest = CONNECT_METHODS.has(request.method);
    currentAccounts = request.account ? [request.account] : [];
    currentWalletName = typeof request.walletName === "string" ? request.walletName : "";
    if (!(await isUnlocked()) || !request.account) {
      if (generation === viewGeneration) showLocked();
      return;
    }
    if (generation !== viewGeneration) return;
    view = "request";
    const isTransaction = FEE_METHODS.has(request.method);
    const requestedFee = request.params?.fee;
    const hasRequestedFee = requestedFee !== undefined && requestedFee !== null && String(requestedFee).trim() !== "";
    const priority = hasRequestedFee
      ? "custom"
      : ["low", "standard", "high"].includes(request.params?.feePriority)
        ? request.params.feePriority
        : "low";
    const priorityField = isTransaction
      ? `
      <label>Network fee
        <select id="approval-priority">
          <option value="low"${priority === "low" ? " selected" : ""}>Low</option>
          <option value="standard"${priority === "standard" ? " selected" : ""}>Standard</option>
          <option value="high"${priority === "high" ? " selected" : ""}>High</option>
          <option value="custom"${priority === "custom" ? " selected" : ""}>Custom</option>
        </select>
      </label>
      <label id="approval-custom-fee-label" class="${priority === "custom" ? "" : "hidden"}">Custom fee (STX)
        <input id="approval-custom-fee" type="text" inputmode="decimal" value="${esc(hasRequestedFee ? microToStx(requestedFee) : "")}">
      </label>`
      : "";
    if (isConnectRequest) {
      app.innerHTML = `
        <h1>Connect site</h1>
        <div class="card stack">
          ${renderConnectDetails(request, currentAccounts, currentWalletName)}
          <div class="actions"><button id="approve" class="btn btn-primary" type="button">Connect</button><button id="reject" class="btn btn-danger" type="button">Reject</button></div>
          <div id="error" class="error" role="alert"></div>
        </div>`;
    } else {
      app.innerHTML = `
        <h1>Approve request</h1>
        <div class="card stack">
          <div class="preview-fields"><div class="preview-label">Site</div><div class="preview-main"><div class="mono">${esc(request.origin)}</div></div></div>
          <div id="preview" class="preview"><p class="muted">Loading…</p></div>
          <div id="clarity-preview" class="preview" aria-live="polite"></div>
          <div id="clarity-actions" class="actions hidden">
            <button id="simulate" class="btn btn-secondary" type="button" aria-controls="clarity-preview">${tr("Simulate execution")}</button>
          </div>
          ${priorityField}
          <label>Password
            <input id="approval-password" type="text" class="secret-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore>
          </label>
          <details class="raw-request"><summary>Raw request</summary><pre>${esc(JSON.stringify(request.params ?? null, null, 2))}</pre></details>
          <div class="actions"><button id="approve" class="btn btn-primary" type="button">Approve</button><button id="reject" class="btn btn-danger" type="button">Reject</button></div>
          <div id="error" class="error" role="alert"></div>
        </div>`;
    }
    const prioritySelect = optionalById<HTMLSelectElement>("approval-priority");
    const customFeeLabel = optionalById<HTMLElement>("approval-custom-fee-label");
    const customFeeInput = optionalById<HTMLInputElement>("approval-custom-fee");
    const approveButton = byId<HTMLButtonElement>("approve");
    const rejectButton = byId<HTMLButtonElement>("reject");
    const errorEl = byId<HTMLElement>("error");
    const clarityActions = optionalById<HTMLElement>("clarity-actions");
    const simulateButton = optionalById<HTMLButtonElement>("simulate");
    let previewGeneration = 0;
    let simulationWorker: Worker | null = null;
    let simulationTimeout: number | undefined;
    let simulationStarted = false;
    let simulationRequest: ClaritySimulationRequest | undefined;
    let quoteId: string | null = null;
    let previewPending = !isConnectRequest;
    let approving = false;

    function updateApproveButton() {
      approveButton.disabled = approving || (!isConnectRequest && (previewPending || !quoteId));
    }
    updateApproveButton();

    function stopClaritySimulation() {
      if (simulationTimeout !== undefined) {
        window.clearTimeout(simulationTimeout);
        simulationTimeout = undefined;
      }
      if (simulationWorker) {
        simulationWorker.terminate();
        simulationWorker = null;
      }
    }

    function showClarityWarning(message: string) {
      const target = document.getElementById("clarity-preview");
      if (target) target.innerHTML = `<p class="preview-warning">${esc(message)}</p>`;
    }

    function startClaritySimulation(simulation: ClaritySimulationRequest) {
      if (simulationStarted) return;
      simulationStarted = true;
      clarityActions?.classList.add("hidden");
      const target = document.getElementById("clarity-preview");
      if (!target) return;
      target.innerHTML = `<p class="muted">Simulating execution…</p>`;
      let worker: Worker;
      try {
        worker = new Worker(browser.runtime.getURL("clarity-simulation-worker.js"), { type: "module" });
      } catch (error) {
        showClarityWarning(tr("Execution simulation unavailable: {error}", { error: errorText(error) }));
        return;
      }
      simulationWorker = worker;
      simulationTimeout = window.setTimeout(() => {
        if (simulationWorker === worker) stopClaritySimulation();
        showClarityWarning("Execution simulation timed out.");
      }, 60_000);
      worker.onmessage = (event) => {
        const message = event.data as ClaritySimulationMessage | undefined;
        if (!message || message.id !== "clarity") return;
        stopClaritySimulation();
        if (message.type === "result") target.innerHTML = renderPreviewFields(message.result);
        else if (message.type === "error") showClarityWarning(tr("Execution simulation failed: {error}", { error: message.error }));
      };
      worker.onerror = (event) => {
        stopClaritySimulation();
        showClarityWarning(tr("Execution simulation unavailable: {error}", { error: event.message || tr("worker error") }));
      };
      worker.postMessage({ type: "simulate", id: "clarity", request: simulation });
    }

    async function refreshPreview() {
      if (isConnectRequest) return;
      const previewEl = document.getElementById("preview");
      if (!previewEl) return;
      quoteId = null;
      previewPending = true;
      updateApproveButton();
      simulationRequest = undefined;
      clarityActions?.classList.add("hidden");
      const previewRequest: Record<string, unknown> = { type: "PREVIEW_APPROVAL", id };
      const requestGeneration = ++previewGeneration;
      if (prioritySelect) {
        if (prioritySelect.value === "custom") {
          try {
            previewRequest.fee = stxToMicro(customFeeInput?.value).toString();
          } catch (error) {
            previewPending = false;
            updateApproveButton();
            previewEl.innerHTML = `<p class="error">${esc(errorText(error))}</p>`;
            return;
          }
        } else {
          previewRequest.feePriority = prioritySelect.value;
        }
      }
      previewEl.innerHTML = `<p class="muted">Loading…</p>`;
      try {
        const result = await browser.runtime.sendMessage(previewRequest);
        if (requestGeneration !== previewGeneration) return;
        if (result?.error) throw new Error(result.error.message || result.error);
        const preview = result?.preview as TransactionPreview | undefined;
        if (!preview) throw new Error("Unable to build transaction preview");
        const nextQuoteId = typeof result?.quoteId === "string" ? result.quoteId : "";
        if (!nextQuoteId) throw new Error("Missing approval preview");
        if (isTransaction && !preview.fee && !preview.sponsorFee) {
          quoteId = null;
          previewPending = false;
          updateApproveButton();
          previewEl.innerHTML = renderPreviewFields(preview);
          return;
        }
        quoteId = nextQuoteId;
        previewPending = false;
        updateApproveButton();
        previewEl.innerHTML = renderPreviewFields(preview);
        if (preview.simulation && !simulationStarted) {
          simulationRequest = preview.simulation;
          clarityActions?.classList.remove("hidden");
        }
      } catch (error) {
        if (requestGeneration === previewGeneration) {
          quoteId = null;
          previewPending = false;
          updateApproveButton();
          previewEl.innerHTML = `<p class="error">${esc(errorText(error))}</p>`;
        }
      }
    }

    prioritySelect?.addEventListener("change", () => {
      customFeeLabel?.classList.toggle("hidden", prioritySelect.value !== "custom");
      void refreshPreview();
    });
    customFeeInput?.addEventListener("change", () => {
      if (prioritySelect?.value === "custom") void refreshPreview();
    });
    simulateButton?.addEventListener("click", () => {
      if (simulationRequest) startClaritySimulation(simulationRequest);
    });
    if (!isConnectRequest) void refreshPreview();
    if (!isConnectRequest) window.addEventListener("beforeunload", stopClaritySimulation, { once: true });

    approveButton.addEventListener("click", async () => {
      if (approving) return;
      errorEl.textContent = "";
      if (!isConnectRequest && !quoteId) {
        errorEl.textContent = "Preview is required before approval.";
        return;
      }
      approving = true;
      updateApproveButton();
      if (!(await isUnlocked())) {
        approving = false;
        updateApproveButton();
        showLocked();
        return;
      }
      try {
        const payload: Record<string, unknown> = { type: "APPROVE", id };
        if (!isConnectRequest) payload.quoteId = quoteId;
        if (!isConnectRequest) {
          const passwordInput = optionalById<HTMLInputElement>("approval-password");
          payload.password = passwordInput?.value || "";
          if (passwordInput) passwordInput.value = "";
        }
        const result = await browser.runtime.sendMessage(payload);
        if (result?.error) throw new Error(result.error.message || result.error);
        window.close();
      } catch (error) {
        errorEl.textContent = errorText(error);
        approving = false;
        updateApproveButton();
      }
    });
    rejectButton.addEventListener("click", () => void rejectRequest(errorEl));
  }

  function startApprovalKeepalive() {
    if (!id) return;
    const timer = window.setInterval(() => {
      try {
        void browser.runtime.sendMessage({ type: "APPROVAL_KEEPALIVE", id }).catch(() => undefined);
      } catch {
        // The background may be reloading; the next user action reports the failure.
      }
    }, APPROVAL_KEEPALIVE_MS);
    window.addEventListener("pagehide", () => window.clearInterval(timer), { once: true });
  }

  async function boot() {
    if (!id) throw new Error("Missing approval id");
    startApprovalKeepalive();
    return loadRequest();
  }

  browser.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== "session") return;
    if (!(SESSION_EXPIRES_KEY in changes)) return;
    if (view === "locked" && (await isUnlocked())) {
      await loadRequest();
    } else if (view === "request" && !(await isUnlocked()) && currentRequest) {
      showLocked();
    }
  });

  boot().catch((error) => {
    app.innerHTML = `<h1>Unable to load request</h1><p class="error" role="alert">${esc(errorText(error))}</p>`;
  });
})();
