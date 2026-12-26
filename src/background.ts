import {
  Cl,
  PostConditionMode,
  deserializeCV,
  deserializeTransaction,
  makeContractCall,
  makeContractDeploy,
  makeSTXTokenTransfer,
  Pc,
  signMessageHashRsv,
  signStructuredData,
} from "@stacks/transactions";
import {
  broadcastStacksTransaction,
  estimateTransactionFee,
  parseCustomFee,
  parseNftAssetIdentifier,
  parseNonceValue,
  parsePostConditionMode,
  parsePostConditions,
  parseUintClarityValue,
} from "./tx";
import { hashMessage } from "@stacks/encryption";
import { getActiveAccount, getActiveWalletSummary, getSigningCredentialsForAddress, hasVault, type PublicAccount, type SigningCredentials } from "./wallet";
import { getStacksNetwork } from "./rpc";
import { isValidContractName, isValidPrincipalOrContract, parseContract } from "./address";
import { APPROVAL_METHODS, CONNECT_METHODS, SUPPORTED_METHODS } from "./methods";
import { buildTransactionPreview } from "./simulation";
import { SESSION_EXPIRES_KEY, SESSION_METADATA_KEY } from "./constants";
import { addConnectedSitePermission, hasConnectedSitePermission } from "./site-permissions";
import { handleRemoteFetch } from "./remote-fetch";
import { withPendingNonce } from "./nonce-manager";
import { rememberAddressBookEntries } from "./address-book";
import {
  createSponsorHandoff,
  hasSponsorSignature,
  isSponsoredTransaction,
  readSponsorTransactionHex,
  signOriginTransaction,
  signSponsorTransaction,
  verifySponsoredOrigin,
} from "./sponsored";
import { senderOrigin } from "./sender-origin";
import { approvalFeeForMethod, createApprovalQuote, type ApprovalQuote } from "./approval-quote";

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
  params: any;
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
  if (!active && ((SESSION_EXPIRES_KEY in data) || (SESSION_METADATA_KEY in data))) {
    await browser.storage.session.remove([SESSION_EXPIRES_KEY, SESSION_METADATA_KEY]);
  }
}

browser.runtime.onInstalled.addListener(() => {
  browser.alarms?.create(ALARM_NAME, { periodInMinutes: 1 });
});
browser.runtime.onStartup.addListener(() => {
  browser.alarms?.create(ALARM_NAME, { periodInMinutes: 1 });
  void checkSessionExpiry();
});
browser.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) void checkSessionExpiry();
});

function jsonSafe(value: any): any {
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
    throw new Error("Site is not connected to the active account");
  }
  pending.context = context;
  return context;
}

async function assertActiveApprovalContext(context: ApprovalContext): Promise<void> {
  const active = await getActiveAccount();
  if (!matchesActiveApprovalContext(active, context)) {
    throw new Error("Active account changed. Reopen the request to approve the current account.");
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
  if (!origin) throw new Error("Unable to determine site origin");
  const now = Date.now();
  const recent = (approvalRequestsByOrigin.get(origin) ?? []).filter(
    (timestamp) => now - timestamp < APPROVAL_RATE_WINDOW_MS
  );
  if (recent.length >= MAX_APPROVAL_REQUESTS_PER_MINUTE) {
    throw new Error("Too many approval requests. Try again shortly.");
  }
  if ([...pendingApprovals.values()].some((pending) => pending.origin === origin)) {
    throw new Error("An approval request is already open for this site");
  }
  if (pendingApprovals.size >= MAX_PENDING_APPROVALS) {
    throw new Error("Too many approval requests are open");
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
    rejectApproval(id, new Error("Active account changed. Reopen the request to approve the current account."), true);
  }
}

browser.windows.onRemoved.addListener((windowId) => {
  for (const [id, pending] of pendingApprovals) {
    if (pending.windowId !== windowId) continue;
    pendingApprovals.delete(id);
    pending.reject(new Error("Approval window was closed"));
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

function approvedCredentials(credentials: SigningCredentials | undefined): SigningCredentials {
  if (!credentials) throw new Error("Password is required");
  return credentials;
}

async function withNonceForSend<T>(
  params: any,
  account: SigningCredentials,
  network: Parameters<typeof withPendingNonce>[2],
  run: (nonce: any) => Promise<T>
): Promise<T> {
  if (params.nonce !== undefined && params.nonce !== null && params.nonce !== "") return run(parseNonceValue(params.nonce));
  return withPendingNonce(account.address, account.network, network, run);
}

async function rememberOutgoingRecipient(recipient: unknown): Promise<void> {
  try {
    await rememberAddressBookEntries([{ address: String(recipient ?? "") }]);
  } catch {
    // Address-book maintenance must not make a broadcast transaction fail.
  }
}

async function deployContract(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const network = await getStacksNetwork(account.network);
  if (!params.name || !params.clarityCode) throw new Error("Contract name and code are required");
  if (!isValidContractName(String(params.name))) throw new Error("Invalid contract name");
  return withNonceForSend(params, account, network, async (nonce) => {
    const build = (fee: bigint) =>
      makeContractDeploy({
        contractName: params.name,
        codeBody: params.clarityCode,
        senderKey: account.privateKey,
        network: network,
        fee,
        nonce,
      });
    let tx = await build(0n);
    const fee = parseCustomFee(params.fee) ?? await estimateTransactionFee(tx, network, params.feePriority);
    tx = await build(fee);
    return broadcastStacksTransaction(tx, network);
  });
}


async function transferSip9Nft(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const network = await getStacksNetwork(account.network);
  const { contract, assetName } = parseNftAssetIdentifier(params.asset);
  const { address: contractAddress, name: contractName } = parseContract(contract, account.network);
  const tokenId = parseUintClarityValue(params.assetId);
  if (!isValidPrincipalOrContract(params.recipient, account.network)) throw new Error("Invalid Stacks recipient address");
  return withNonceForSend(params, account, network, async (nonce) => {
    const build = (fee: bigint) =>
      makeContractCall({
        contractAddress,
        contractName,
        functionName: "transfer",
        functionArgs: [Cl.uint(tokenId), Cl.principal(account.address), Cl.principal(params.recipient)],
        senderKey: account.privateKey,
        network: network,
        fee,
        nonce,
        postConditions: [
          Pc.principal(account.address)
            .willSendAsset()
            .nft(`${contract}::${assetName}` as `${string}.${string}::${string}`, Cl.uint(tokenId)),
        ],
        postConditionMode: PostConditionMode.Deny,
      });
    let tx = await build(0n);
    const fee = parseCustomFee(params.fee) ?? await estimateTransactionFee(tx, network, params.feePriority);
    tx = await build(fee);
    const result = await broadcastStacksTransaction(tx, network);
    await rememberOutgoingRecipient(params.recipient);
    return result;
  });
}

async function sendStx(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const network = await getStacksNetwork(account.network);
  if (!isValidPrincipalOrContract(params.recipient, account.network)) throw new Error("Invalid Stacks recipient address");
  const amount = BigInt(params.amount);
  const memo = params.memo ? String(params.memo).slice(0, 34) : undefined;
  return withNonceForSend(params, account, network, async (nonce) => {
    const build = (fee: bigint) =>
      makeSTXTokenTransfer({
        recipient: params.recipient,
        amount,
        memo,
        senderKey: account.privateKey,
        network: network,
        fee,
        nonce,
      });
    let tx = await build(0n);
    const fee = parseCustomFee(params.fee) ?? await estimateTransactionFee(tx, network, params.feePriority);
    tx = await build(fee);
    const result = await broadcastStacksTransaction(tx, network);
    await rememberOutgoingRecipient(params.recipient);
    return result;
  });
}

async function sendSip10(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const network = await getStacksNetwork(account.network);
  const asset = String(params.asset);
  const [contractPart, assetName] = asset.split("::");
  if (!assetName) throw new Error("Invalid SIP-010 asset identifier");
  const { address: contractAddress, name: contractName } = parseContract(contractPart || "", account.network);
  if (!isValidPrincipalOrContract(params.recipient, account.network)) throw new Error("Invalid Stacks recipient address");
  const amount = BigInt(params.amount);
  const postCondition = Pc.principal(account.address).willSendEq(amount).ft(`${contractAddress}.${contractName}`, assetName);
  return withNonceForSend(params, account, network, async (nonce) => {
    const build = (fee: bigint) =>
      makeContractCall({
        contractAddress,
        contractName,
        functionName: "transfer",
        functionArgs: [Cl.uint(amount), Cl.principal(account.address), Cl.principal(params.recipient), Cl.none()],
        senderKey: account.privateKey,
        network: network,
        fee,
        nonce,
        postConditions: [postCondition],
        postConditionMode: PostConditionMode.Deny,
      });
    let tx = await build(0n);
    const fee = parseCustomFee(params.fee) ?? await estimateTransactionFee(tx, network, params.feePriority);
    tx = await build(fee);
    const result = await broadcastStacksTransaction(tx, network);
    await rememberOutgoingRecipient(params.recipient);
    return result;
  });
}

async function callContract(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const network = await getStacksNetwork(account.network);
  const { address: contractAddress, name: contractName } = parseContract(String(params.contract), account.network);
  const args = (params.functionArgs || []).map((hex: string) => deserializeCV(hex));
  const postConditions = parsePostConditions(params.postConditions);
  const postConditionMode = parsePostConditionMode(params.postConditionMode);
  return withNonceForSend(params, account, network, async (nonce) => {
    const build = (fee: bigint) =>
      makeContractCall({
        contractAddress,
        contractName,
        functionName: params.functionName,
        functionArgs: args,
        senderKey: account.privateKey,
        network: network,
        fee,
        nonce,
        postConditions,
        postConditionMode,
      });
    let tx = await build(0n);
    const fee = parseCustomFee(params.fee) ?? await estimateTransactionFee(tx, network, params.feePriority);
    tx = await build(fee);
    return broadcastStacksTransaction(tx, network);
  });
}

async function signHash(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const hash = String(params.hash || "").replace(/^0x/, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("Hash must be 32 bytes of hexadecimal");
  const signature = signMessageHashRsv({ messageHash: hash, privateKey: account.privateKey });
  return { signature, publicKey: account.publicKey };
}

async function signMessage(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  if (params.messageType === "structured") {
    if (!params.domain || !params.message) throw new Error("Structured message and domain are required");
    const signature = signStructuredData({
      domain: deserializeCV(params.domain),
      message: deserializeCV(params.message),
      privateKey: account.privateKey,
    });
    return { signature, publicKey: account.publicKey };
  }
  const signature = signMessageHashRsv({
    messageHash: (() => { const value: any = hashMessage(String(params.message)); return typeof value === "string" ? value : Array.from(value as Uint8Array).map((byte) => byte.toString(16).padStart(2, "0")).join(""); })(),
    privateKey: account.privateKey,
  });
  return { signature, publicKey: account.publicKey };
}

async function signTx(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const raw = params.transaction || params.txHex;
  if (!raw) throw new Error("Missing transaction");
  const tx = deserializeTransaction(raw);
  const network = await getStacksNetwork(account.network);
  if (String(tx.chainId) !== String(network.chainId)) throw new Error("Transaction network does not match the active account");
  const signed = signOriginTransaction(raw, account.privateKey);
  const result: { transaction: string; txHex: string; sponsored?: boolean; handoff?: ReturnType<typeof createSponsorHandoff> } = {
    transaction: signed.txHex,
    txHex: signed.txHex,
  };
  if (signed.sponsored) {
    result.sponsored = true;
    result.handoff = createSponsorHandoff(signed.txHex, account.network);
  }
  return result;
}

async function sponsorTx(params: any, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const network = await getStacksNetwork(account.network);
  const raw = readSponsorTransactionHex(params, account.network);
  const tx = deserializeTransaction(raw);
  if (String(tx.chainId) !== String(network.chainId)) throw new Error("Transaction network does not match the active account");
  if (!isSponsoredTransaction(tx)) throw new Error("Transaction is not a sponsored transaction");
  if (hasSponsorSignature(tx)) throw new Error("Transaction already has a sponsor signature");
  try {
    verifySponsoredOrigin(tx);
  } catch {
    throw new Error("Origin signature is invalid or missing");
  }
  let fee = parseCustomFee(params.fee);
  if (fee === null) fee = await estimateTransactionFee(tx, network, params.feePriority);
  if (fee <= 0n) throw new Error("Sponsor fee must be greater than zero");
  const sponsorFee = fee;
  return withPendingNonce(account.address, account.network, network, async (sponsorNonce) => {
    const txHex = await signSponsorTransaction(raw, account.privateKey, sponsorFee, sponsorNonce, network);
    return { transaction: txHex, txHex, sponsored: true };
  });
}

function requestApproval(method: string, params: any, origin: string, context?: ApprovalContext): Promise<ApprovalResult> {
  try {
    assertApprovalRequestAllowed(origin);
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    pendingApprovals.set(id, { method, params, origin, context, quotes: new Map(), resolve, reject });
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
      rejectApproval(id, new Error("Approval timed out"), true);
    }, APPROVAL_TIMEOUT_MS);
  });
}

async function handleProvider(method: string, params: any, origin = "") {
  if (method === "getInfo") return { name: "Adicity", version: VERSION };
  if (method === "supportedMethods") return [...SUPPORTED_METHODS];
  if (!(SUPPORTED_METHODS as readonly string[]).includes(method)) throw new Error(`Unsupported method: ${method}`);

  let context = await approvalContextOrUndefined();
  let signingCredentials: SigningCredentials | undefined;
  if (!context && !(await hasVault())) throw new Error("No active account");
  if (APPROVAL_METHODS.has(method)) {
    if (context && !(await hasConnectedSitePermission(origin, context.account))) {
      throw new Error("Site is not connected to the active account");
    }
    const approval = await requestApproval(method, params, origin, context);
    context = approval.context;
    signingCredentials = approval.credentials;
    const overrides = approval.overrides;
    params = { ...params, ...overrides };
    if (!(await hasConnectedSitePermission(origin, context.account))) {
      throw new Error("Site connection was revoked");
    }
  }
  if (CONNECT_METHODS.has(method)) {
    if (!context || !(await hasConnectedSitePermission(origin, context.account))) {
      const approval = await requestApproval(method, params, origin, context);
      context = approval.context;
      await addConnectedSitePermission(origin, context.account);
    }
  }
  if (!context) throw new Error("No active account");
  switch (method) {
    case "stx_getAddresses":
    case "getAddresses": {
      const account = context.account;
      const addresses = [{
        address: account.address,
        publicKey: account.publicKey,
        derivationPath: account.path || "",
      }];
      return method === "getAddresses" ? { addresses } : addresses;
    }
    case "stx_transferStx":
      return sendStx(params, signingCredentials);
    case "stx_transferSip10Ft":
      return sendSip10(params, signingCredentials);
    case "stx_transferSip9Nft":
      return transferSip9Nft(params, signingCredentials);
    case "stx_callContract":
      return callContract(params, signingCredentials);
    case "stx_signMessage":
      return signMessage(params, signingCredentials);
    case "stx_deployContract":
      return deployContract(params, signingCredentials);
    case "stx_signStructuredMessage":
      return signMessage({ ...params, messageType: "structured" }, signingCredentials);
    case "stx_signHash":
      return signHash(params, signingCredentials);
    case "stx_signTransaction":
      return signTx(params, signingCredentials);
    case "stx_sponsorTransaction":
      return sponsorTx(params, signingCredentials);
    default:
      throw new Error(`Unsupported method: ${method}`);
  }
}

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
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
        const preview = await buildTransactionPreview(pending.method, pending.params, {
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
          if (!quote || quote.expiresAt <= Date.now()) {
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
        pending.reject(new Error("User rejected the request"));
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === "ADICITY_RPC") {
        try {
          const origin = senderOrigin(sender);
          if (!origin) throw new Error("Unable to determine site origin");
          const result = await handleProvider(message.method, message.params || {}, origin);
          sendResponse({ result });
        } catch (error) {
          sendResponse(error instanceof Error ? { error: { code: -32603, message: error.message } } : { error: { code: -32603, message: String(error) } });
        }
        return;
      }
      throw new Error("Unknown message");
    } catch (error) {
      sendResponse({ error: { code: -32603, message: error instanceof Error ? error.message : String(error) } });
    }
  })();
  return true;
});
