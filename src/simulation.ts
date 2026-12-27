import {
  Cl,
  Pc,
  PostConditionMode,
  PayloadType,
  addressFromVersionHash,
  addressToString,
  cvToString,
  deserializeCV,
  deserializeTransaction,
  fetchAbi,
  fetchNonce,
  isContractCallPayload,
  isTokenTransferPayload,
  makeUnsignedContractCall,
  makeUnsignedContractDeploy,
  makeUnsignedSTXTokenTransfer,
  postConditionToHex,
  serializeCV,
  serializePostConditionWire,
  wireToPostCondition,
} from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";
import { addressBookName, getAddressBookEntries, type AddressBookEntry } from "./address-book";
import { formatTokenAmount, getStxBalance, readContract, unwrapClarity } from "./metadata";
import { getRpcUrl, getStacksNetwork } from "./rpc";
import { isValidContractName, parseContract } from "./address";
import {
  estimateTransactionFee,
  parseCustomFee,
  parseNonceValue,
  parseNftAssetIdentifier,
  parsePostConditionMode,
  parsePostConditions,
  parseUintClarityValue,
  type FeePriority,
} from "./tx";
import { NONCE_OVERRIDE_METHODS } from "./methods";
import { getActiveAccount, getActiveWalletSummary, type Network, type PublicAccount } from "./wallet";
import type { ClarityPostConditionMode, ClaritySimulationRequest } from "./clarity-simulation";
import {
  hasSponsorSignature,
  isSponsoredTransaction,
  readSponsorTransactionHex,
  verifySponsoredOrigin,
} from "./sponsored";

export interface PreviewField {
  label: string;
  value: string;
  sub?: string;
  mono?: boolean;
  subMono?: boolean;
  multiline?: boolean;
}

export interface PreviewFee {
  amount: string;
  source: "custom" | "priority";
  priority?: FeePriority;
}

export interface TransactionPreview {
  fields: PreviewField[];
  warnings: string[];
  simulation?: ClaritySimulationRequest;
  fee?: PreviewFee;
  sponsorFee?: PreviewFee;
}

export interface PreviewOptions {
  fee?: string;
  feePriority?: FeePriority;
  account?: PublicAccount;
  walletName?: string;
}

interface TokenSummary {
  symbol?: string;
  name?: string;
  decimals?: number;
  balance?: string;
}

const METHOD_TITLES: Record<string, string> = {
  stx_transferStx: "Transfer STX",
  stx_transferSip10Ft: "Transfer token",
  stx_transferSip9Nft: "Transfer collectible",
  stx_callContract: "Call contract",
  stx_deployContract: "Deploy contract",
  stx_signMessage: "Sign message",
  stx_signStructuredMessage: "Sign structured message",
  stx_signTransaction: "Sign transaction",
  stx_sponsorTransaction: "Sponsor transaction",
  stx_signHash: "Sign hash",
};

const POST_CONDITION_VERBS: Record<string, string> = {
  eq: "sends exactly",
  lte: "sends at most",
  lt: "sends less than",
  sent: "sends",
  "not-sent": "does not send",
};

function field(label: string, value: string, options: Partial<PreviewField> = {}): PreviewField {
  return { label, value, ...options };
}

function networkLabel(network: Network): string {
  return network === "mainnet" ? "Mainnet" : "Testnet";
}

function stxText(value: bigint | string): string {
  return formatTokenAmount(value, 6, { groupSeparator: true });
}

function tokenText(value: string | bigint, decimals: number, symbol = ""): string {
  const amount = formatTokenAmount(value, decimals, { groupSeparator: true });
  return symbol ? `${amount} ${symbol}` : amount;
}

function describeAddress(address: string, entries: AddressBookEntry[]): string {
  const name = addressBookName(entries, address);
  return name ? `${name} (${address})` : address;
}

function addressField(label: string, address: string, entries: AddressBookEntry[]): PreviewField {
  const name = addressBookName(entries, address);
  return name
    ? field(label, name, { sub: address, subMono: true })
    : field(label, address, { mono: true });
}

function clarityText(value: any, entries: AddressBookEntry[]): string {
  if (value?.type === "address") {
    const address = cvToString(value, "hex");
    return describeAddress(address, entries);
  }
  return cvToString(value, "hex");
}

function describePostConditionMode(mode: ClarityPostConditionMode): string {
  if (mode === "allow") return "Allow";
  if (mode === "originator") return "Originator";
  return "Deny";
}

function postConditionModeWarning(mode: ClarityPostConditionMode): string | undefined {
  if (mode === "allow") return "Post-condition mode allows the contract to move any of your assets.";
  if (mode === "originator") return "Post-condition mode allows asset transfers between principals other than the originator.";
  return undefined;
}

function formatPostCondition(postCondition: any, entries: AddressBookEntry[], tokens?: Map<string, TokenSummary>): string {
  const actor = describeAddress(String(postCondition.address || ""), entries);
  const verb = POST_CONDITION_VERBS[postCondition.condition] || `condition (${String(postCondition.condition)})`;
  if (postCondition.type === "stx-postcondition") {
    return `${actor} ${verb} ${stxText(postCondition.amount)} STX`;
  }
  if (postCondition.type === "ft-postcondition") {
    const asset = String(postCondition.asset || "");
    const summary = tokens?.get(asset);
    const assetName = asset.split("::")[1] || "";
    const amount = summary?.decimals !== undefined
      ? formatTokenAmount(postCondition.amount, summary.decimals, { groupSeparator: true })
      : String(postCondition.amount);
    return `${actor} ${verb} ${amount} ${summary?.symbol || assetName} (${asset})`;
  }
  if (postCondition.type === "nft-postcondition") {
    const assetId = postCondition.assetId !== undefined ? clarityText(postCondition.assetId, entries) : "";
    return `${actor} ${verb} ${String(postCondition.asset || "")}${assetId ? ` #${assetId}` : ""}`;
  }
  return `${actor} ${verb}`;
}

async function loadPostConditionTokens(
  postConditions: any[],
  account: PublicAccount,
  network: Network
): Promise<Map<string, TokenSummary>> {
  const assets = [...new Set(postConditions
    .filter((item) => item?.type === "ft-postcondition" && typeof item.asset === "string")
    .map((item) => String(item.asset)))].slice(0, 5);
  const entries = await Promise.all(assets.map(async (asset) => {
    const [contractPart] = asset.split("::");
    if (!contractPart) return null;
    try {
      const { address, name } = parseContract(contractPart, network);
      return [asset, await readTokenSummary(`${address}.${name}`, account.address, network)] as const;
    } catch {
      return null;
    }
  }));
  return new Map(entries.filter((entry): entry is readonly [string, TokenSummary] => Boolean(entry)));
}

async function readTokenSummary(contract: string, owner: string, network: Network): Promise<TokenSummary> {
  const readValue = async (functionName: string, args: any[] = []) => {
    try {
      return unwrapClarity(await readContract(contract, functionName, args, owner, network));
    } catch {
      return undefined;
    }
  };
  const [symbolRaw, nameRaw, decimalsRaw, balanceRaw] = await Promise.all([
    readValue("get-symbol"),
    readValue("get-name"),
    readValue("get-decimals"),
    readValue("get-balance", [Cl.principal(owner)]),
  ]);
  const decimals = Number(decimalsRaw);
  const summary: TokenSummary = {
    symbol: typeof symbolRaw === "string" ? symbolRaw : undefined,
    name: typeof nameRaw === "string" ? nameRaw : undefined,
    decimals: Number.isInteger(decimals) && decimals >= 0 ? decimals : undefined,
    balance: balanceRaw === undefined || balanceRaw === null ? undefined : String(balanceRaw),
  };
  return summary;
}

async function loadContractAbi(contractAddress: string, contractName: string, network: Network): Promise<any | null> {
  try {
    return await fetchAbi({ contractAddress, contractName, network: await getStacksNetwork(network) } as any);
  } catch {
    return null;
  }
}

function abiArgsFor(abi: any, functionName: string): any[] {
  const fn = Array.isArray(abi?.functions) ? abi.functions.find((item: any) => item.name === functionName) : null;
  return Array.isArray(fn?.args) ? fn.args : [];
}

function formatAbiType(type: any): string {
  if (typeof type === "string") return type;
  if (!type || typeof type !== "object") return "value";
  if ("optional" in type) return `(optional ${formatAbiType(type.optional)})`;
  if ("buffer" in type) return `(buff ${type.buffer?.length ?? "?"})`;
  if ("list" in type) return `(list ${type.list?.length ?? "?"} ${formatAbiType(type.list?.type)})`;
  if ("tuple" in type) {
    const fields = Array.isArray(type.tuple) ? type.tuple.map((item: any) => `(${item.name} ${formatAbiType(item.type)})`).join(" ") : "";
    return `(tuple ${fields})`;
  }
  if ("response" in type) return `(response ${formatAbiType(type.response?.ok)} ${formatAbiType(type.response?.err)})`;
  if ("string-ascii" in type) return `(string-ascii ${type["string-ascii"]?.length ?? "?"})`;
  if ("string-utf8" in type) return `(string-utf8 ${type["string-utf8"]?.length ?? "?"})`;
  if ("principal" in type) return "principal";
  return "value";
}

function argumentLines(values: any[], abiArgs: any[], entries: AddressBookEntry[]): string {
  if (!values.length) return "None";
  return values.map((value, index) => {
    const abiArg = abiArgs[index];
    const name = abiArg?.name || `Argument ${index + 1}`;
    const type = abiArg?.type ? formatAbiType(abiArg.type) : value?.type || "value";
    const typeLabel = type.startsWith("(") ? type : `(${type})`;
    return `${name} ${typeLabel}: ${clarityText(value, entries)}`;
  }).join("\n");
}

function parseRequestArgs(values: unknown): any[] {
  if (!Array.isArray(values)) return [];
  return values.map((value) => deserializeCV(String(value)));
}

function resolveFeeChoice(params: any, options: PreviewOptions): { kind: "custom"; fee: bigint } | { kind: "priority"; priority: FeePriority } {
  if (options.fee !== undefined && options.fee !== null) {
    const fee = parseCustomFee(options.fee);
    if (fee !== null) return { kind: "custom", fee };
  }
  if (options.feePriority === "low" || options.feePriority === "standard" || options.feePriority === "high") {
    return { kind: "priority", priority: options.feePriority };
  }
  if (params?.fee !== undefined && params?.fee !== null && params?.fee !== "") {
    const fee = parseCustomFee(params.fee);
    if (fee !== null) return { kind: "custom", fee };
  }
  const priority = params?.feePriority === "standard" || params?.feePriority === "high" ? params.feePriority : "low";
  return { kind: "priority", priority };
}

async function buildUnsignedTransaction(method: string, params: any, account: PublicAccount, network: StacksNetwork): Promise<any> {
  let nonce = 0n;
  if (params?.nonce !== undefined && params?.nonce !== null && params?.nonce !== "") {
    nonce = parseNonceValue(params.nonce);
  } else {
    try {
      nonce = await fetchNonce({ address: account.address, network });
    } catch {
      nonce = 0n;
    }
  }
  const common = { publicKey: account.publicKey, fee: 0n, nonce, network } as any;
  if (method === "stx_transferStx") {
    return makeUnsignedSTXTokenTransfer({
      recipient: String(params?.recipient ?? ""),
      amount: BigInt(params?.amount ?? 0),
      memo: params?.memo ? String(params.memo).slice(0, 34) : undefined,
      ...common,
    });
  }
  if (method === "stx_transferSip10Ft") {
    const raw = String(params?.asset ?? "");
    const [contractPart, assetName] = raw.split("::");
    if (!assetName) throw new Error("Invalid SIP-010 asset identifier");
    const { address: contractAddress, name: contractName } = parseContract(contractPart || "", account.network);
    const amount = BigInt(params?.amount ?? 0);
    return makeUnsignedContractCall({
      contractAddress,
      contractName,
      functionName: "transfer",
      functionArgs: [Cl.uint(amount), Cl.principal(account.address), Cl.principal(String(params?.recipient ?? "")), Cl.none()],
      postConditions: [Pc.principal(account.address).willSendEq(amount).ft(contractPart as `${string}.${string}`, assetName)],
      postConditionMode: PostConditionMode.Deny,
      ...common,
    });
  }
  if (method === "stx_transferSip9Nft") {
    const { contract, assetName } = parseNftAssetIdentifier(params?.asset);
    const { address: contractAddress, name: contractName } = parseContract(contract, account.network);
    const tokenId = parseUintClarityValue(params?.assetId);
    return makeUnsignedContractCall({
      contractAddress,
      contractName,
      functionName: "transfer",
      functionArgs: [Cl.uint(tokenId), Cl.principal(account.address), Cl.principal(String(params?.recipient ?? ""))],
      postConditions: [Pc.principal(account.address).willSendAsset().nft(`${contract}::${assetName}` as `${string}.${string}::${string}`, Cl.uint(tokenId))],
      postConditionMode: PostConditionMode.Deny,
      ...common,
    });
  }
  if (method === "stx_callContract") {
    const { address: contractAddress, name: contractName } = parseContract(String(params?.contract ?? ""), account.network);
    return makeUnsignedContractCall({
      contractAddress,
      contractName,
      functionName: String(params?.functionName ?? ""),
      functionArgs: parseRequestArgs(params?.functionArgs),
      postConditions: parsePostConditions(params?.postConditions),
      postConditionMode: parsePostConditionMode(params?.postConditionMode),
      ...common,
    });
  }
  if (method === "stx_deployContract") {
    if (!params?.name || !params?.clarityCode) throw new Error("Contract name and code are required");
    if (!isValidContractName(String(params.name))) throw new Error("Invalid contract name");
    return makeUnsignedContractDeploy({
      contractName: String(params.name),
      codeBody: String(params.clarityCode),
      ...common,
    });
  }
  throw new Error(`Unsupported transaction simulation method: ${method}`);
}

async function estimatePreviewFee(
  method: string,
  params: any,
  account: PublicAccount,
  stacksNetwork: StacksNetwork,
  options: PreviewOptions
): Promise<{ fee?: bigint; previewFee?: PreviewFee; field?: PreviewField; warnings: string[] }> {
  const warnings: string[] = [];
  const choice = resolveFeeChoice(params, options);
  let fee: bigint | undefined;
  const source: PreviewFee["source"] = choice.kind;
  const priority = choice.kind === "priority" ? choice.priority : undefined;
  if (choice.kind === "custom") {
    fee = choice.fee;
  } else {
    try {
      const transaction = await buildUnsignedTransaction(method, params, account, stacksNetwork);
      fee = await estimateTransactionFee(transaction, stacksNetwork, choice.priority);
    } catch {
      warnings.push("Unable to estimate the network fee.");
    }
  }
  if (fee === undefined) return { warnings };
  return {
    fee,
    previewFee: { amount: fee.toString(), source, ...(priority ? { priority } : {}) },
    field: field("Network fee", `${stxText(fee)} STX`, { sub: choice.kind === "custom" ? "Custom" : "Estimated" }),
    warnings,
  };
}

async function stxAfterField(
  account: PublicAccount,
  network: Network,
  fee: bigint,
  amount: bigint,
  warnings: string[]
): Promise<PreviewField | null> {
  try {
    const balance = await getStxBalance(account.address, network);
    const before = BigInt(balance.microStx);
    const after = before - fee - amount;
    if (after < 0n) warnings.push(amount > 0n ? "Insufficient STX for amount and fee." : "Insufficient STX for the network fee.");
    return field("STX after", `${stxText(before)} → ${stxText(after)} STX`);
  } catch {
    return null;
  }
}

function parseForegroundAsset(value: unknown): { contract: string; assetName: string } {
  const raw = String(value ?? "");
  const separator = raw.indexOf("::");
  if (separator <= 0) throw new Error("Invalid SIP-010 asset identifier");
  const contract = raw.slice(0, separator).trim();
  const assetName = raw.slice(separator + 2).trim();
  const [contractAddress, contractName] = contract.split(".");
  if (!contractAddress || !contractName || !assetName) throw new Error("Invalid SIP-010 asset identifier");
  return { contract, assetName };
}

function accountFields(account: PublicAccount): PreviewField[] {
  return [field("Account", account.name, { sub: account.address, subMono: true })];
}

function commonFields(method: string, params: any, account: PublicAccount, walletName: string): PreviewField[] {
  const title = method === "stx_signMessage" && params?.messageType === "structured" ? "Sign structured message" : METHOD_TITLES[method] || method;
  const fields: PreviewField[] = [field("Method", title)];
  if (walletName) fields.push(field("Wallet", walletName));
  fields.push(field("Network", networkLabel(account.network)));
  fields.push(...accountFields(account));
  if (NONCE_OVERRIDE_METHODS.has(method) && params?.nonce !== undefined && params?.nonce !== null && params?.nonce !== "") {
    fields.push(field("Nonce", parseNonceValue(params.nonce).toString(), { sub: "Provided by site" }));
  }
  return fields;
}

function assertRequestNetwork(params: any, account: PublicAccount): void {
  const requested = params?.network;
  if (requested === undefined || requested === null || requested === "") return;
  if (requested !== account.network) throw new Error("Requested network does not match the active account");
}

async function previewTransferStx(params: any, account: PublicAccount, fields: PreviewField[], warnings: string[], options: PreviewOptions, stacksNetwork: StacksNetwork): Promise<PreviewFee | undefined> {
  const recipient = String(params?.recipient ?? "");
  const amount = BigInt(params?.amount ?? 0);
  fields.push(addressField("Recipient", recipient, await getAddressBookEntries()));
  fields.push(field("Amount", `${stxText(amount)} STX`));
  if (params?.memo) fields.push(field("Memo", String(params.memo).slice(0, 34)));
  const fee = await estimatePreviewFee("stx_transferStx", params, account, stacksNetwork, options);
  if (fee.field) fields.push(fee.field);
  warnings.push(...fee.warnings);
  if (fee.fee !== undefined) {
    const after = await stxAfterField(account, account.network, fee.fee, amount, warnings);
    if (after) fields.push(after);
  }
  return fee.previewFee;
}

async function previewTransferToken(params: any, account: PublicAccount, fields: PreviewField[], warnings: string[], options: PreviewOptions, stacksNetwork: StacksNetwork): Promise<PreviewFee | undefined> {
  const entries = await getAddressBookEntries();
  const { contract, assetName } = parseForegroundAsset(params?.asset);
  const amount = BigInt(params?.amount ?? 0);
  const [summary, fee] = await Promise.all([
    readTokenSummary(contract, account.address, account.network),
    estimatePreviewFee("stx_transferSip10Ft", params, account, stacksNetwork, options),
  ]);
  const symbol = summary.symbol || assetName;
  const decimals = summary.decimals;
  fields.push(field("Asset", summary.symbol && summary.name ? `${summary.name} (${summary.symbol})` : symbol, { sub: contract, subMono: true }));
  fields.push(addressField("Recipient", String(params?.recipient ?? ""), entries));
  fields.push(field("Amount", decimals !== undefined ? tokenText(amount, decimals, summary.symbol || assetName) : `${String(amount)} (raw units)`));
  if (fee.field) fields.push(fee.field);
  warnings.push(...fee.warnings);
  if (fee.fee !== undefined) {
    const [stxAfter, tokenAfter] = await Promise.all([
      stxAfterField(account, account.network, fee.fee, 0n, warnings),
      (async (): Promise<PreviewField | null> => {
        if (summary.balance === undefined || decimals === undefined) return null;
        const before = BigInt(summary.balance);
        const after = before - amount;
        if (after < 0n) warnings.push("Insufficient token balance.");
        return field(`${summary.symbol || assetName} after`, `${tokenText(before, decimals, summary.symbol || assetName)} → ${tokenText(after, decimals, summary.symbol || assetName)}`);
      })(),
    ]);
    if (stxAfter) fields.push(stxAfter);
    if (tokenAfter) fields.push(tokenAfter);
  }
  return fee.previewFee;
}

async function previewTransferNft(params: any, account: PublicAccount, fields: PreviewField[], warnings: string[], options: PreviewOptions, stacksNetwork: StacksNetwork): Promise<PreviewFee | undefined> {
  const entries = await getAddressBookEntries();
  const { contract, assetName } = parseForegroundAsset(params?.asset);
  const tokenId = parseUintClarityValue(params?.assetId);
  fields.push(field("Collectible", assetName, { sub: contract, subMono: true }));
  fields.push(field("Token ID", String(tokenId)));
  fields.push(addressField("Recipient", String(params?.recipient ?? ""), entries));
  const fee = await estimatePreviewFee("stx_transferSip9Nft", params, account, stacksNetwork, options);
  if (fee.field) fields.push(fee.field);
  warnings.push(...fee.warnings);
  if (fee.fee !== undefined) {
    const after = await stxAfterField(account, account.network, fee.fee, 0n, warnings);
    if (after) fields.push(after);
  }
  return fee.previewFee;
}

async function previewContractCall(params: any, account: PublicAccount, fields: PreviewField[], warnings: string[], options: PreviewOptions, stacksNetwork: StacksNetwork): Promise<PreviewFee | undefined> {
  const entries = await getAddressBookEntries();
  const [contractAddress, contractName] = String(params?.contract ?? "").split(".");
  if (!contractAddress || !contractName) throw new Error("Invalid contract identifier");
  const functionName = String(params?.functionName ?? "");
  const args = parseRequestArgs(params?.functionArgs);
  const postConditions = parsePostConditions(params?.postConditions);
  const mode = clarityPostConditionMode(parsePostConditionMode(params?.postConditionMode));
  const [abi, fee, tokenMap] = await Promise.all([
    loadContractAbi(contractAddress, contractName, account.network),
    estimatePreviewFee("stx_callContract", params, account, stacksNetwork, options),
    loadPostConditionTokens(postConditions, account, account.network),
  ]);
  fields.push(field("Contract", String(params?.contract ?? ""), { mono: true }));
  if (functionName) fields.push(field("Function", functionName));
  fields.push(field("Arguments", argumentLines(args, abiArgsFor(abi, functionName), entries), { multiline: true }));
  fields.push(field("Post-conditions", postConditions.length ? postConditions.map((item) => formatPostCondition(item, entries, tokenMap)).join("\n") : "None", { multiline: true, sub: `Mode: ${describePostConditionMode(mode)}` }));
  if (fee.field) fields.push(fee.field);
  warnings.push(...fee.warnings);
  const modeWarning = postConditionModeWarning(mode);
  if (modeWarning) warnings.push(modeWarning);
  return fee.previewFee;
}

async function previewDeployContract(params: any, account: PublicAccount, fields: PreviewField[], warnings: string[], options: PreviewOptions, stacksNetwork: StacksNetwork): Promise<PreviewFee | undefined> {
  if (!params?.name || !params?.clarityCode) throw new Error("Contract name and code are required");
  const code = String(params.clarityCode);
  const bytes = new TextEncoder().encode(code).length;
  fields.push(field("Contract Name", String(params.name)));
  fields.push(field("Code Size", `${bytes} bytes`));
  fields.push(field("Contract code", code, { mono: true, multiline: true }));
  const fee = await estimatePreviewFee("stx_deployContract", params, account, stacksNetwork, options);
  if (fee.field) fields.push(fee.field);
  warnings.push(...fee.warnings);
  if (fee.fee !== undefined) {
    const after = await stxAfterField(account, account.network, fee.fee, 0n, warnings);
    if (after) fields.push(after);
  }
  return fee.previewFee;
}

function previewSignMessage(params: any, method: string, fields: PreviewField[]): void {
  const structured = method === "stx_signStructuredMessage" || params?.messageType === "structured";
  if (structured) {
    const domain = deserializeCV(String(params?.domain ?? ""));
    const message = deserializeCV(String(params?.message ?? ""));
    fields.push(field("Domain", cvToString(domain, "hex"), { mono: true, multiline: true }));
    fields.push(field("Message", cvToString(message, "hex"), { mono: true, multiline: true }));
    return;
  }
  fields.push(field("Message", String(params?.message ?? ""), { multiline: true }));
}

function rawPostConditionsFromTransaction(tx: any): any[] {
  const values = Array.isArray(tx?.postConditions?.values) ? tx.postConditions.values : [];
  return values.map((value: any) => {
    try {
      return wireToPostCondition(value);
    } catch {
      return null;
    }
  }).filter(Boolean);
}

type ContractDeploymentPayload = {
  payloadType: PayloadType.SmartContract | PayloadType.VersionedSmartContract;
  contractName?: { content?: string };
  codeBody?: { content?: string };
  clarityVersion?: unknown;
};

function isContractDeploymentPayload(payload: any): payload is ContractDeploymentPayload {
  return payload?.payloadType === PayloadType.SmartContract || payload?.payloadType === PayloadType.VersionedSmartContract;
}

const CLARITY_VERSION_NAMES: Record<number, string> = {
  1: "Clarity 1",
  2: "Clarity 2",
  3: "Clarity 3",
  4: "Clarity 4",
  5: "Clarity 5",
  6: "Clarity 6",
};

function clarityVersionLabel(value: unknown): string {
  const version = Number(value);
  if (Number.isInteger(version) && CLARITY_VERSION_NAMES[version]) return CLARITY_VERSION_NAMES[version];
  return Number.isFinite(version) ? `Clarity ${version}` : String(value ?? "");
}

function transactionPayloadTitle(tx: any): string {
  if (isTokenTransferPayload(tx.payload)) return "STX transfer";
  if (isContractCallPayload(tx.payload)) return "Contract call";
  if (isContractDeploymentPayload(tx.payload)) return "Contract deployment";
  return "Unsupported transaction";
}

async function previewRawTransaction(raw: string, account: PublicAccount, fields: PreviewField[], warnings: string[], stacksNetwork: StacksNetwork, sponsorSigning = false): Promise<void> {
  const tx = deserializeTransaction(raw);
  if (String(tx.chainId) !== String(stacksNetwork.chainId)) throw new Error("Transaction network does not match the active account");
  const entries = await getAddressBookEntries();
  const sponsored = isSponsoredTransaction(tx);
  const fee = tx.auth?.spendingCondition?.fee;
  const nonce = tx.auth?.spendingCondition?.nonce;
  fields.push(field("Type", transactionPayloadTitle(tx)));
  if (fee !== undefined) fields.push(field(sponsored ? "Origin fee" : "Network fee", `${stxText(fee)} STX`));
  if (nonce !== undefined) fields.push(field(sponsored ? "Origin nonce" : "Nonce", String(nonce)));
  if (sponsored) {
    fields.push(field("Authorization", "Sponsored"));
    const originSigner = (tx.auth?.spendingCondition as { signer?: unknown } | undefined)?.signer;
    if (typeof originSigner === "string") {
      try {
        fields.push(field("Origin", addressToString(addressFromVersionHash(stacksNetwork.addressVersion.singleSig, originSigner)), { mono: true }));
      } catch {
        // Leave the origin field out when the signer hash cannot be rendered as an address.
      }
    }
    if (!sponsorSigning) warnings.push("This sponsored transaction needs both an origin signature and a sponsor signature before broadcast.");
  }
  const payload = tx.payload;
  if (isTokenTransferPayload(payload)) {
    const recipient = cvToString(payload.recipient, "tryAscii");
    fields.push(addressField("Recipient", recipient, entries));
    fields.push(field("Amount", `${stxText(payload.amount)} STX`));
    const memo = payload.memo?.content;
    if (memo) fields.push(field("Memo", String(memo)));
  } else if (isContractCallPayload(payload)) {
    const contractAddress = addressToString(payload.contractAddress as any);
    const contractName = String(payload.contractName?.content ?? "");
    const functionName = String(payload.functionName?.content ?? "");
    const args = Array.isArray(payload.functionArgs) ? payload.functionArgs : [];
    const abi = await loadContractAbi(contractAddress, contractName, account.network);
    fields.push(field("Contract", `${contractAddress}.${contractName}`, { mono: true }));
    fields.push(field("Function", functionName));
    fields.push(field("Arguments", argumentLines(args, abiArgsFor(abi, functionName), entries), { multiline: true }));
  } else if (isContractDeploymentPayload(payload)) {
    const contractName = String(payload.contractName?.content ?? "");
    const code = String(payload.codeBody?.content ?? "");
    fields.push(field("Contract Name", contractName));
    if (payload.payloadType === PayloadType.VersionedSmartContract) {
      fields.push(field("Clarity version", clarityVersionLabel(payload.clarityVersion)));
    }
    fields.push(field("Code Size", `${new TextEncoder().encode(code).length} bytes`));
    fields.push(field("Contract code", code, { mono: true, multiline: true }));
  } else {
    warnings.push("Unsupported transaction type. Review the raw request before signing.");
  }
  const postConditions = rawPostConditionsFromTransaction(tx);
  const tokenMap = await loadPostConditionTokens(postConditions, account, account.network);
  const mode = clarityPostConditionMode(tx.postConditionMode as PostConditionMode);
  fields.push(field("Post-conditions", postConditions.length ? postConditions.map((item) => formatPostCondition(item, entries, tokenMap)).join("\n") : "None", { multiline: true, sub: `Mode: ${describePostConditionMode(mode)}` }));
  const modeWarning = postConditionModeWarning(mode);
  if (modeWarning) warnings.push(modeWarning);
}

async function previewSignTransaction(params: any, account: PublicAccount, fields: PreviewField[], warnings: string[], stacksNetwork: StacksNetwork): Promise<void> {
  const raw = params?.transaction || params?.txHex;
  if (!raw) throw new Error("Missing transaction");
  await previewRawTransaction(String(raw), account, fields, warnings, stacksNetwork);
}

async function previewSponsorTransaction(params: any, account: PublicAccount, fields: PreviewField[], warnings: string[], options: PreviewOptions, stacksNetwork: StacksNetwork): Promise<PreviewFee | undefined> {
  const raw = readSponsorTransactionHex(params, account.network);
  const tx = deserializeTransaction(raw);
  if (String(tx.chainId) !== String(stacksNetwork.chainId)) throw new Error("Transaction network does not match the active account");
  if (!isSponsoredTransaction(tx)) throw new Error("Transaction is not a sponsored transaction");
  if (hasSponsorSignature(tx)) throw new Error("Transaction already has a sponsor signature");
  try {
    verifySponsoredOrigin(tx);
  } catch {
    throw new Error("Origin signature is invalid or missing");
  }
  await previewRawTransaction(raw, account, fields, warnings, stacksNetwork, true);
  fields.push(field("Origin signature", "Verified"));
  const choice = resolveFeeChoice(params, options);
  let sponsorFee: bigint | undefined;
  let previewFee: PreviewFee | undefined;
  if (choice.kind === "custom") {
    sponsorFee = choice.fee;
    previewFee = { amount: sponsorFee.toString(), source: "custom" };
  } else {
    try {
      sponsorFee = await estimateTransactionFee(tx, stacksNetwork, choice.priority);
      previewFee = { amount: sponsorFee.toString(), source: "priority", priority: choice.priority };
    } catch {
      warnings.push("Unable to estimate the sponsor fee.");
    }
  }
  if (sponsorFee !== undefined) {
    fields.push(field("Sponsor fee", `${stxText(sponsorFee)} STX`, { sub: choice.kind === "custom" ? "Custom" : "Estimated" }));
  }
  warnings.push("This wallet will add the sponsor signature and return the signed transaction for broadcast.");
  return previewFee;
}

function clarityPostConditionMode(mode: PostConditionMode): ClarityPostConditionMode {
  if (mode === PostConditionMode.Allow) return "allow";
  if (mode === PostConditionMode.Originator) return "originator";
  return "deny";
}

async function buildClaritySimulationRequest(
  method: string,
  params: any,
  account: PublicAccount,
  stacksNetwork: StacksNetwork,
): Promise<ClaritySimulationRequest | undefined> {
  if (method === "stx_callContract") {
    const { address, name } = parseContract(String(params?.contract ?? ""), account.network);
    return {
      kind: "call",
      sender: account.address,
      network: account.network,
      apiUrl: await getRpcUrl(account.network),
      contract: `${address}.${name}`,
      functionName: String(params?.functionName ?? ""),
      functionArgs: Array.isArray(params?.functionArgs) ? params.functionArgs.map((value: unknown) => String(value)) : [],
      postConditions: Array.isArray(params?.postConditions) ? params.postConditions.map((value: unknown) => String(value)) : [],
      postConditionMode: clarityPostConditionMode(parsePostConditionMode(params?.postConditionMode)),
    };
  }
  if (method === "stx_transferSip10Ft") {
    const raw = String(params?.asset ?? "");
    const [contractPart, assetName] = raw.split("::");
    if (!contractPart || !assetName) return undefined;
    const { address, name } = parseContract(contractPart, account.network);
    const amount = BigInt(params?.amount ?? 0);
    const recipient = String(params?.recipient ?? "");
    const postCondition = Pc.principal(account.address).willSendEq(amount).ft(`${address}.${name}`, assetName);
    return {
      kind: "call",
      sender: account.address,
      network: account.network,
      apiUrl: await getRpcUrl(account.network),
      contract: `${address}.${name}`,
      functionName: "transfer",
      functionArgs: [
        serializeCV(Cl.uint(amount)),
        serializeCV(Cl.principal(account.address)),
        serializeCV(Cl.principal(recipient)),
        serializeCV(Cl.none()),
      ],
      postConditions: [postConditionToHex(postCondition)],
      postConditionMode: "deny",
    };
  }
  if (method === "stx_transferSip9Nft") {
    const { contract, assetName } = parseNftAssetIdentifier(params?.asset);
    const { address, name } = parseContract(contract, account.network);
    const tokenId = parseUintClarityValue(params?.assetId);
    const recipient = String(params?.recipient ?? "");
    const postCondition = Pc.principal(account.address).willSendAsset().nft(`${contract}::${assetName}` as `${string}.${string}::${string}`, Cl.uint(tokenId));
    return {
      kind: "call",
      sender: account.address,
      network: account.network,
      apiUrl: await getRpcUrl(account.network),
      contract: `${address}.${name}`,
      functionName: "transfer",
      functionArgs: [
        serializeCV(Cl.uint(tokenId)),
        serializeCV(Cl.principal(account.address)),
        serializeCV(Cl.principal(recipient)),
      ],
      postConditions: [postConditionToHex(postCondition)],
      postConditionMode: "deny",
    };
  }
  if (method !== "stx_signTransaction" && method !== "stx_sponsorTransaction") return undefined;
  const raw = method === "stx_sponsorTransaction"
    ? readSponsorTransactionHex(params, account.network)
    : (params?.transaction || params?.txHex);
  if (!raw) return undefined;
  let tx: any;
  try {
    tx = deserializeTransaction(String(raw));
  } catch {
    return undefined;
  }
  if (String(tx.chainId) !== String(stacksNetwork.chainId)) return undefined;
  if (!isContractCallPayload(tx.payload)) return undefined;
  const spendingCondition = tx.auth?.spendingCondition as { signer?: unknown; signature?: unknown; hashMode?: unknown } | undefined;
  if (!spendingCondition || !("signature" in spendingCondition) || typeof spendingCondition.signer !== "string") return undefined;
  let sender: string;
  try {
    sender = addressToString(addressFromVersionHash(stacksNetwork.addressVersion.singleSig, spendingCondition.signer));
  } catch {
    return undefined;
  }
  const payload = tx.payload;
  const contractAddress = addressToString(payload.contractAddress as any);
  const contractName = String(payload.contractName?.content ?? "");
  const functionName = String(payload.functionName?.content ?? "");
  const functionArgs = Array.isArray(payload.functionArgs) ? payload.functionArgs : [];
  const postConditions = Array.isArray(tx.postConditions?.values) ? tx.postConditions.values : [];
  return {
    kind: "call",
    sender,
    network: account.network,
    apiUrl: await getRpcUrl(account.network),
    contract: `${contractAddress}.${contractName}`,
    functionName,
    functionArgs: functionArgs.map((value: any) => serializeCV(value)),
    postConditions: postConditions.map((value: any) => serializePostConditionWire(value)),
    postConditionMode: clarityPostConditionMode(tx.postConditionMode as PostConditionMode),
  };
}

export async function buildTransactionPreview(method: string, params: any, options: PreviewOptions = {}): Promise<TransactionPreview> {
  const account = options.account ?? await getActiveAccount();
  if (!account) throw new Error("No active account");
  assertRequestNetwork(params, account);
  const walletName = options.walletName !== undefined ? options.walletName : (await getActiveWalletSummary())?.name || "";
  const fields = commonFields(method, params, account, walletName);
  const warnings: string[] = [];
  const stacksNetwork = await getStacksNetwork(account.network);
  let fee: PreviewFee | undefined;
  let sponsorFee: PreviewFee | undefined;
  switch (method) {
    case "stx_transferStx":
      fee = await previewTransferStx(params, account, fields, warnings, options, stacksNetwork);
      break;
    case "stx_transferSip10Ft":
      fee = await previewTransferToken(params, account, fields, warnings, options, stacksNetwork);
      break;
    case "stx_transferSip9Nft":
      fee = await previewTransferNft(params, account, fields, warnings, options, stacksNetwork);
      break;
    case "stx_callContract":
      fee = await previewContractCall(params, account, fields, warnings, options, stacksNetwork);
      break;
    case "stx_deployContract":
      fee = await previewDeployContract(params, account, fields, warnings, options, stacksNetwork);
      break;
    case "stx_signMessage":
    case "stx_signStructuredMessage":
      previewSignMessage(params, method, fields);
      break;
    case "stx_signTransaction":
      await previewSignTransaction(params, account, fields, warnings, stacksNetwork);
      break;
    case "stx_sponsorTransaction":
      sponsorFee = await previewSponsorTransaction(params, account, fields, warnings, options, stacksNetwork);
      break;
    case "stx_signHash":
      fields.push(field("Hash", String(params?.hash ?? ""), { mono: true }));
      warnings.push("Blind signing: this signature can authorize transactions or messages you have not reviewed.");
      break;
    default:
      throw new Error(`Unsupported method: ${method}`);
  }
  let simulation: ClaritySimulationRequest | undefined;
  try {
    simulation = await buildClaritySimulationRequest(method, params, account, stacksNetwork);
  } catch {
    simulation = undefined;
  }
  if (!simulation) {
    let unexecutedContractCall = method === "stx_callContract";
    if (method === "stx_signTransaction" || method === "stx_sponsorTransaction") {
      try {
        const raw = method === "stx_sponsorTransaction"
          ? readSponsorTransactionHex(params, account.network)
          : (params?.transaction || params?.txHex);
        unexecutedContractCall = Boolean(raw && isContractCallPayload(deserializeTransaction(String(raw)).payload));
      } catch {
        unexecutedContractCall = false;
      }
    }
    if (unexecutedContractCall) warnings.push("Contract execution is not simulated.");
  }
  const preview: TransactionPreview = { fields, warnings: [...new Set(warnings)] };
  if (fee) preview.fee = fee;
  if (sponsorFee) preview.sponsorFee = sponsorFee;
  if (simulation) preview.simulation = simulation;
  return preview;
}
