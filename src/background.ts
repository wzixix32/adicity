import {
  getActiveAccount,
  getActiveWalletSummary,
  getSigningCredentialsForAddress,
  hasVault,
  type PublicAccount,
  type SigningCredentials,
} from "./wallet";
import { APPROVAL_METHODS, CONNECT_METHODS, SUPPORTED_METHODS } from "./methods";
import { buildTransactionPreview } from "./simulation";
import { SESSION_EXPIRES_KEY, SESSION_METADATA_KEY } from "./constants";
import { addConnectedSitePermission, hasConnectedSitePermission } from "./site-permissions";
import { handleRemoteFetch } from "./remote-fetch";
import { senderOrigin } from "./sender-origin";
import { approvalFeeForMethod, createApprovalQuote, isApprovalQuoteExpired, type ApprovalQuote } from "./approval-quote";
import { ProviderError, PROVIDER_ERROR_CODES, providerErrorPayload } from "./provider-errors";
import { parseProviderRequest, type ProviderRequest } from "./provider-params";
import {
  callContract,
  deployContract,
  sendSip10,
  sendStx,
  signHash,
  signMessage,
  signTx,
  sponsorTx,
  transferSip9Nft,
} from "./provider-actions";

const VERSION = browser.runtime.getManifest().version;
const ALARM_NAME = "adicity.autolock";
// The approval page sends a keepalive heartbeat so an idle background does not
// discard the pending request while the window is open.
const APPROVAL_TIMEOUT_MS = 2 * 60 * 1000;
const APPROVAL_RATE_WINDOW_MS = 60_000;
const MAX_APPROVAL_REQUESTS_PER_MINUTE = 20;
const MAX_PENDING_APPROVALS = 5;
const APPROVAL_PAGE_MESSAGE_TYPES = new Set(["GET_APPROVAL", "PREVIEW_APPROVAL", "APPROVE", "REJECT", "APPROVAL_KEEPALIVE"]);
const pendingApprovals = new Map<string, PendingApproval>();
const approvalRequestsByOrigin = new Map<string, number[]>();

type ApprovalOverrides = {
  fee?: string;
};
type ApprovalContext = {
  account: PublicAccount;
  walletName: string;
};
type ApprovalResult = {
  overrides: ApprovalOverrides;
  context: ApprovalContext;
  credentials?: SigningCredentials;
};
type PendingApproval = {
  method: string;
  request: ProviderRequest;
  params: Record<string, unknown>;
  origin: string;
  context?: ApprovalContext;
  windowId?: number;
  quotes: Map<string, ApprovalQuote>;
  resolve: (result: ApprovalResult) => void;
  reject: (error: Error) => void;
};

async function checkSessionExpiry() {
  const data = await browser.storage.session.get([SESSION_EXPIRES_KEY, SESSION_METADATA_KEY]);
  const expiresAt = data[SESSION_EXPIRES_KEY];
  const active = typeof expiresAt === "number" && Date.now() <= expiresAt && typeof data[SESSION_METADATA_KEY] === "string";
  if (!active && (SESSION_EXPIRES_KEY in data || SESSION_METADATA_KEY in data)) {
    await browser.storage.session.remove([SESSION_EXPIRES_KEY, SESSION_METADATA_KEY]);
  }
}

browser.runtime.onInstalled.addListener(() => {
  void browser.alarms?.create(ALARM_NAME, { periodInMinutes: 1 });
});
browser.runtime.onStartup.addListener(() => {
  void browser.alarms?.create(ALARM_NAME, { periodInMinutes: 1 });
  void checkSessionExpiry();
});
browser.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) void checkSessionExpiry();
});

function jsonSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item)));
}

async function approvalContextOrUndefined(): Promise<ApprovalContext | undefined> {
  const account = await getActiveAccount();
  if (!account) return undefined;
  const summary = await getActiveWalletSummary();
  return { account, walletName: summary?.name || "" };
}

// A locked vault does not expose account metadata, so an approval window can
// start without context and attach the active account after the user unlocks.
async function hydrateApprovalContext(pending: PendingApproval): Promise<ApprovalContext | undefined> {
  if (pending.context) return pending.context;
  const context = await approvalContextOrUndefined();
  if (!context) return undefined;
  if (APPROVAL_METHODS.has(pending.method) && !(await hasConnectedSitePermission(pending.origin, context.account))) {
    throw new ProviderError(PROVIDER_ERROR_CODES.UNAUTHORIZED, "Site is not connected to the active account");
  }
  pending.context = context;
  return context;
}

async function assertActiveApprovalContext(context: ApprovalContext): Promise<void> {
  const active = await getActiveAccount();
  if (!matchesActiveApprovalContext(active, context)) {
    throw new ProviderError(
      PROVIDER_ERROR_CODES.UNAUTHORIZED,
      "Active account changed. Reopen the request to approve the current account."
    );
  }
}

function matchesActiveApprovalContext(active: PublicAccount | undefined, context: ApprovalContext): boolean {
  return Boolean(active && active.address === context.account.address && active.network === context.account.network);
}

function isApprovalPageSender(sender: browser.runtime.MessageSender): boolean {
  if (!sender) return false;
  if (sender.id && sender.id !== browser.runtime.id) return false;
  const approvalUrl = browser.runtime.getURL("approval.html");
  return (
    typeof sender.url === "string" &&
    (sender.url === approvalUrl || sender.url.startsWith(`${approvalUrl}?`) || sender.url.startsWith(`${approvalUrl}#`))
  );
}

function isExtensionPageSender(sender: browser.runtime.MessageSender): boolean {
  if (!sender) return false;
  if (sender.id && sender.id !== browser.runtime.id) return false;
  if (!sender.url) return false;
  return sender.url.startsWith(browser.runtime.getURL(""));
}

function closeApprovalWindow(pending: PendingApproval): void {
  if (pending.windowId === undefined) return;
  const windowId = pending.windowId;
  pending.windowId = undefined;
  browser.windows.remove(windowId).catch(() => {});
}

function rejectApproval(id: string, error: Error, closeWindow = false): boolean {
  const pending = pendingApprovals.get(id);
  if (!pending) return false;
  pendingApprovals.delete(id);
  if (closeWindow) closeApprovalWindow(pending);
  pending.reject(error);
  return true;
}

function assertApprovalRequestAllowed(origin: string): void {
  if (!origin) throw new ProviderError(PROVIDER_ERROR_CODES.UNAUTHORIZED, "Unable to determine site origin");
  const now = Date.now();
  const recent = (approvalRequestsByOrigin.get(origin) ?? []).filter((timestamp) => now - timestamp < APPROVAL_RATE_WINDOW_MS);
  if (recent.length >= MAX_APPROVAL_REQUESTS_PER_MINUTE) {
    throw new ProviderError(PROVIDER_ERROR_CODES.PROVIDER_BUSY, "Too many approval requests. Try again shortly.");
  }
  if ([...pendingApprovals.values()].some((pending) => pending.origin === origin)) {
    throw new ProviderError(PROVIDER_ERROR_CODES.PROVIDER_BUSY, "An approval request is already open for this site");
  }
  if (pendingApprovals.size >= MAX_PENDING_APPROVALS) {
    throw new ProviderError(PROVIDER_ERROR_CODES.PROVIDER_BUSY, "Too many approval requests are open");
  }
  recent.push(now);
  approvalRequestsByOrigin.set(origin, recent);
}

async function rejectStaleApprovalContexts(): Promise<void> {
  if (!pendingApprovals.size) return;
  const active = await getActiveAccount();
  if (!active) return;
  for (const [id, pending] of [...pendingApprovals]) {
    if (!pending.context || matchesActiveApprovalContext(active, pending.context)) continue;
    rejectApproval(
      id,
      new ProviderError(PROVIDER_ERROR_CODES.UNAUTHORIZED, "Active account changed. Reopen the request to approve the current account."),
      true
    );
  }
}

browser.windows.onRemoved.addListener((windowId) => {
  for (const [id, pending] of pendingApprovals) {
    if (pending.windowId !== windowId) continue;
    pendingApprovals.delete(id);
    pending.reject(new ProviderError(PROVIDER_ERROR_CODES.USER_REJECTED, "Approval window was closed"));
    break;
  }
});

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !("adicity.vault" in changes)) return;
  void rejectStaleApprovalContexts();
});

async function credentialsFor(requested: unknown, password: unknown, context: ApprovalContext) {
  if (typeof password !== "string" || !password) throw new Error("Password is required");
  if (requested !== undefined && requested !== null && requested !== "" && requested !== context.account.network) {
    throw new Error("Requested network does not match the active account");
  }
  return getSigningCredentialsForAddress(password, context.account.address, context.account.network);
}

function requestApproval(
  method: string,
  request: ProviderRequest,
  params: Record<string, unknown>,
  origin: string,
  context?: ApprovalContext
): Promise<ApprovalResult> {
  try {
    assertApprovalRequestAllowed(origin);
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    pendingApprovals.set(id, { method, request, params, origin, context, quotes: new Map(), resolve, reject });
    browser.windows
      .create({
        url: browser.runtime.getURL(`approval.html?id=${encodeURIComponent(id)}`),
        type: "popup",
        width: 420,
        height: 620,
      })
      .then((window) => {
        if (window?.id === undefined) return;
        const pending = pendingApprovals.get(id);
        if (!pending) {
          browser.windows.remove(window.id).catch(() => {});
          return;
        }
        pending.windowId = window.id;
      })
      .catch((error) => {
        rejectApproval(id, error instanceof Error ? error : new Error(String(error)));
      });
    setTimeout(() => {
      rejectApproval(id, new ProviderError(PROVIDER_ERROR_CODES.PROVIDER_BUSY, "Approval timed out"), true);
    }, APPROVAL_TIMEOUT_MS);
  });
}

async function handleProvider(method: string, rawParams: unknown, origin = "") {
  if (method === "getInfo") return { name: "Adicity", version: VERSION };
  if (method === "supportedMethods") return [...SUPPORTED_METHODS];
  if (!(SUPPORTED_METHODS as readonly string[]).includes(method)) {
    throw new ProviderError(PROVIDER_ERROR_CODES.METHOD_NOT_FOUND, `Unsupported method: ${method}`);
  }
  let request = parseProviderRequest(method, rawParams);
  let params = request.params as unknown as Record<string, unknown>;

  let context = await approvalContextOrUndefined();
  let signingCredentials: SigningCredentials | undefined;
  if (!context && !(await hasVault())) throw new ProviderError(PROVIDER_ERROR_CODES.UNAUTHORIZED, "No active account");
  if (APPROVAL_METHODS.has(method)) {
    if (context && !(await hasConnectedSitePermission(origin, context.account))) {
      throw new ProviderError(PROVIDER_ERROR_CODES.UNAUTHORIZED, "Site is not connected to the active account");
    }
    const approval = await requestApproval(method, request, params, origin, context);
    context = approval.context;
    signingCredentials = approval.credentials;
    const overrides = approval.overrides;
    params = { ...params, ...overrides };
    request = parseProviderRequest(method, params);
    if (!(await hasConnectedSitePermission(origin, context.account))) {
      throw new ProviderError(PROVIDER_ERROR_CODES.UNAUTHORIZED, "Site connection was revoked");
    }
  }
  if (CONNECT_METHODS.has(method)) {
    if (!context || !(await hasConnectedSitePermission(origin, context.account))) {
      const approval = await requestApproval(method, request, params, origin, context);
      context = approval.context;
      await addConnectedSitePermission(origin, context.account);
    }
  }
  if (!context) throw new ProviderError(PROVIDER_ERROR_CODES.UNAUTHORIZED, "No active account");
  switch (request.method) {
    case "stx_getAddresses":
    case "getAddresses": {
      const account = context.account;
      const addresses = [
        {
          address: account.address,
          publicKey: account.publicKey,
          derivationPath: account.path || "",
        },
      ];
      return request.method === "getAddresses" ? { addresses } : addresses;
    }
    case "stx_transferStx":
      return sendStx(request.params, signingCredentials);
    case "stx_transferSip10Ft":
      return sendSip10(request.params, signingCredentials);
    case "stx_transferSip9Nft":
      return transferSip9Nft(request.params, signingCredentials);
    case "stx_callContract":
      return callContract(request.params, signingCredentials);
    case "stx_signMessage":
      return signMessage(request.params, signingCredentials);
    case "stx_deployContract":
      return deployContract(request.params, signingCredentials);
    case "stx_signStructuredMessage":
      return signMessage({ ...request.params, messageType: "structured" }, signingCredentials);
    case "stx_signHash":
      return signHash(request.params, signingCredentials);
    case "stx_signTransaction":
      return signTx(request.params, signingCredentials);
    case "stx_sponsorTransaction":
      return sponsorTx(request.params, signingCredentials);
    default:
      throw new ProviderError(PROVIDER_ERROR_CODES.METHOD_NOT_FOUND, `Unsupported method: ${method}`);
  }
}

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void (async () => {
    try {
      if (APPROVAL_PAGE_MESSAGE_TYPES.has(message?.type) && !isApprovalPageSender(sender)) {
        throw new Error("Unauthorized approval message");
      }
      if (message?.type === "SAFE_REMOTE_FETCH") {
        if (!isExtensionPageSender(sender)) throw new Error("Unauthorized remote fetch request");
        sendResponse({ result: await handleRemoteFetch(message.url, message.kind, message.noCache === true) });
        return;
      }
      if (message?.type === "APPROVAL_KEEPALIVE") {
        sendResponse({ alive: pendingApprovals.has(message.id) });
        return;
      }
      if (message?.type === "GET_APPROVAL") {
        const pending = pendingApprovals.get(message.id);
        if (!pending) throw new Error("Approval request not found or expired");
        try {
          await hydrateApprovalContext(pending);
        } catch (error) {
          const rejection = error instanceof Error ? error : new Error(String(error));
          rejectApproval(message.id, rejection);
          throw rejection;
        }
        sendResponse({
          request: {
            method: pending.method,
            params: jsonSafe(pending.params),
            origin: pending.origin,
            account: pending.context?.account ?? null,
            walletName: pending.context?.walletName ?? "",
          },
        });
        return;
      }
      if (message?.type === "PREVIEW_APPROVAL") {
        const pending = pendingApprovals.get(message.id);
        if (!pending) throw new Error("Approval request not found or expired");
        if (!APPROVAL_METHODS.has(pending.method)) throw new Error("Preview is not available for this request");
        if (!pending.context) throw new Error("Approval account context is missing");
        const preview = await buildTransactionPreview(pending.request.method, pending.request.params, {
          fee: typeof message.fee === "string" && message.fee ? message.fee : undefined,
          feePriority: ["low", "standard", "high"].includes(message.feePriority) ? message.feePriority : undefined,
          account: pending.context.account,
          walletName: pending.context.walletName,
        });
        const quoteId = crypto.randomUUID();
        pending.quotes.set(quoteId, createApprovalQuote(preview, Date.now(), APPROVAL_TIMEOUT_MS));
        sendResponse({ preview, quoteId });
        return;
      }
      if (message?.type === "APPROVE") {
        const pending = pendingApprovals.get(message.id);
        if (!pending) throw new Error("Approval request not found or expired");
        const context = pending.context;
        if (!context) throw new Error("Approval account context is missing");
        try {
          await assertActiveApprovalContext(context);
        } catch (error) {
          rejectApproval(message.id, error instanceof Error ? error : new Error(String(error)), true);
          throw error;
        }
        const overrides: ApprovalOverrides = {};
        let credentials: SigningCredentials | undefined;
        if (APPROVAL_METHODS.has(pending.method)) {
          const quoteId = typeof message.quoteId === "string" ? message.quoteId : "";
          const quote = quoteId ? pending.quotes.get(quoteId) : undefined;
          if (!quote || isApprovalQuoteExpired(quote)) {
            throw new Error("Preview expired. Refresh the request and try again.");
          }
          const fee = approvalFeeForMethod(pending.method, quote);
          if (fee !== undefined) overrides.fee = fee;
        }
        if (APPROVAL_METHODS.has(pending.method)) {
          const password = typeof message.password === "string" ? message.password : "";
          if (!password) throw new Error("Password is required");
          // Verify the password and derive the approved account's signing
          // credentials once. The handler reuses these credentials, so the
          // approved password never enters the provider params or pending request.
          credentials = await credentialsFor(pending.params.network, password, context);
        }
        pendingApprovals.delete(message.id);
        pending.resolve({ overrides, context, credentials });
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === "REJECT") {
        const pending = pendingApprovals.get(message.id);
        if (!pending) throw new Error("Approval request not found or expired");
        pendingApprovals.delete(message.id);
        pending.reject(new ProviderError(PROVIDER_ERROR_CODES.USER_REJECTED, "User rejected the request"));
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === "ADICITY_RPC") {
        try {
          const origin = senderOrigin(sender);
          if (!origin) throw new ProviderError(PROVIDER_ERROR_CODES.UNAUTHORIZED, "Unable to determine site origin");
          const result = await handleProvider(message.method, message.params || {}, origin);
          sendResponse({ result });
        } catch (error) {
          sendResponse({ error: providerErrorPayload(error) });
        }
        return;
      }
      throw new Error("Unknown message");
    } catch (error) {
      sendResponse({ error: providerErrorPayload(error) });
    }
  })();
  return true;
});
