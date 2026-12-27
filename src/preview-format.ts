import { Cl, PostConditionMode, cvToString, deserializeCV, fetchAbi } from "@stacks/transactions";
import type { ClarityPostConditionMode } from "./clarity-simulation";
import { addressBookName, type AddressBookEntry } from "./address-book";
import { parseContract } from "./address";
import { formatTokenAmount, readContract, unwrapClarity } from "./metadata";
import { NONCE_OVERRIDE_METHODS } from "./methods";
import type { PreviewField } from "./preview-types";
import { getStacksNetwork } from "./rpc";
import { parseNonceValue } from "./tx";
import type { Network, PublicAccount } from "./wallet";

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

export function field(label: string, value: string, options: Partial<PreviewField> = {}): PreviewField {
  return { label, value, ...options };
}

function networkLabel(network: Network): string {
  return network === "mainnet" ? "Mainnet" : "Testnet";
}

export function stxText(value: bigint | string): string {
  return formatTokenAmount(value, 6, { groupSeparator: true });
}

export function tokenText(value: string | bigint, decimals: number, symbol = ""): string {
  const amount = formatTokenAmount(value, decimals, { groupSeparator: true });
  return symbol ? `${amount} ${symbol}` : amount;
}

function describeAddress(address: string, entries: AddressBookEntry[]): string {
  const name = addressBookName(entries, address);
  return name ? `${name} (${address})` : address;
}

export function addressField(label: string, address: string, entries: AddressBookEntry[]): PreviewField {
  const name = addressBookName(entries, address);
  return name ? field(label, name, { sub: address, subMono: true }) : field(label, address, { mono: true });
}

function clarityText(value: any, entries: AddressBookEntry[]): string {
  if (value?.type === "address") {
    const address = cvToString(value, "hex");
    return describeAddress(address, entries);
  }
  return cvToString(value, "hex");
}

export function describePostConditionMode(mode: ClarityPostConditionMode): string {
  if (mode === "allow") return "Allow";
  if (mode === "originator") return "Originator";
  return "Deny";
}

export function postConditionModeWarning(mode: ClarityPostConditionMode): string | undefined {
  if (mode === "allow") return "Post-condition mode allows the contract to move any of your assets.";
  if (mode === "originator") return "Post-condition mode allows asset transfers between principals other than the originator.";
  return undefined;
}

export function formatPostCondition(postCondition: any, entries: AddressBookEntry[], tokens?: Map<string, TokenSummary>): string {
  const actor = describeAddress(String(postCondition.address || ""), entries);
  const verb = POST_CONDITION_VERBS[postCondition.condition] || `condition (${String(postCondition.condition)})`;
  if (postCondition.type === "stx-postcondition") {
    return `${actor} ${verb} ${stxText(postCondition.amount)} STX`;
  }
  if (postCondition.type === "ft-postcondition") {
    const asset = String(postCondition.asset || "");
    const summary = tokens?.get(asset);
    const assetName = asset.split("::")[1] || "";
    const amount =
      summary?.decimals !== undefined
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

export async function loadPostConditionTokens(
  postConditions: any[],
  account: PublicAccount,
  network: Network
): Promise<Map<string, TokenSummary>> {
  const assets = [
    ...new Set(
      postConditions.filter((item) => item?.type === "ft-postcondition" && typeof item.asset === "string").map((item) => String(item.asset))
    ),
  ].slice(0, 5);
  const entries = await Promise.all(
    assets.map(async (asset) => {
      const [contractPart] = asset.split("::");
      if (!contractPart) return null;
      try {
        const { address, name } = parseContract(contractPart, network);
        return [asset, await readTokenSummary(`${address}.${name}`, account.address, network)] as const;
      } catch {
        return null;
      }
    })
  );
  return new Map(entries.filter((entry): entry is readonly [string, TokenSummary] => Boolean(entry)));
}

export async function readTokenSummary(contract: string, owner: string, network: Network): Promise<TokenSummary> {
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

export interface AbiArgument {
  name?: unknown;
  type?: unknown;
}

export interface ContractAbi {
  functions: Array<{ name: string; args?: AbiArgument[] }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isAbiArgument(value: unknown): value is AbiArgument {
  return isRecord(value);
}

export function isContractAbi(value: unknown): value is ContractAbi {
  if (!isRecord(value) || !Array.isArray(value.functions)) return false;
  return value.functions.every((fn) => {
    if (!isRecord(fn) || typeof fn.name !== "string") return false;
    if (fn.args === undefined) return true;
    return Array.isArray(fn.args) && fn.args.every(isAbiArgument);
  });
}

export async function loadContractAbi(contractAddress: string, contractName: string, network: Network): Promise<ContractAbi | null> {
  try {
    const abi: unknown = await fetchAbi({ contractAddress, contractName, network: await getStacksNetwork(network) });
    return isContractAbi(abi) ? abi : null;
  } catch {
    return null;
  }
}

export function abiArgsFor(abi: ContractAbi | null, functionName: string): AbiArgument[] {
  const fn = abi?.functions.find((item) => item.name === functionName);
  return fn?.args ?? [];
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

export function argumentLines(values: any[], abiArgs: AbiArgument[], entries: AddressBookEntry[]): string {
  if (!values.length) return "None";
  return values
    .map((value, index) => {
      const abiArg = abiArgs[index];
      const name = typeof abiArg?.name === "string" && abiArg.name ? abiArg.name : `Argument ${index + 1}`;
      const type = abiArg?.type ? formatAbiType(abiArg.type) : value?.type || "value";
      const typeLabel = type.startsWith("(") ? type : `(${type})`;
      return `${name} ${typeLabel}: ${clarityText(value, entries)}`;
    })
    .join("\n");
}

export function parseRequestArgs(values: unknown): any[] {
  if (!Array.isArray(values)) return [];
  return values.map((value) => deserializeCV(String(value)));
}

export function parseForegroundAsset(value: unknown): { contract: string; assetName: string } {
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

export function commonFields(method: string, params: any, account: PublicAccount, walletName: string): PreviewField[] {
  const title =
    method === "stx_signMessage" && params?.messageType === "structured" ? "Sign structured message" : METHOD_TITLES[method] || method;
  const fields: PreviewField[] = [field("Method", title)];
  if (walletName) fields.push(field("Wallet", walletName));
  fields.push(field("Network", networkLabel(account.network)));
  fields.push(...accountFields(account));
  if (NONCE_OVERRIDE_METHODS.has(method) && params?.nonce !== undefined && params?.nonce !== null && params?.nonce !== "") {
    fields.push(field("Nonce", parseNonceValue(params.nonce).toString(), { sub: "Provided by site" }));
  }
  return fields;
}

export function clarityPostConditionMode(mode: PostConditionMode): ClarityPostConditionMode {
  if (mode === PostConditionMode.Allow) return "allow";
  if (mode === PostConditionMode.Originator) return "originator";
  return "deny";
}
