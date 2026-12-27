import {
  Cl,
  Pc,
  PostConditionMode,
  fetchNonce,
  makeUnsignedContractCall,
  makeUnsignedContractDeploy,
  makeUnsignedSTXTokenTransfer,
} from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";
import { isValidContractName, parseContract } from "./address";
import { getStxBalance } from "./metadata";
import { field, parseRequestArgs, stxText } from "./preview-format";
import type { PreviewFee, PreviewField, PreviewOptions } from "./preview-types";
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
import type { Network, PublicAccount } from "./wallet";

export function resolveFeeChoice(
  params: any,
  options: PreviewOptions
): { kind: "custom"; fee: bigint } | { kind: "priority"; priority: FeePriority } {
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
      postConditions: [
        Pc.principal(account.address)
          .willSendEq(amount)
          .ft(contractPart as `${string}.${string}`, assetName),
      ],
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
      postConditions: [
        Pc.principal(account.address)
          .willSendAsset()
          .nft(`${contract}::${assetName}` as `${string}.${string}::${string}`, Cl.uint(tokenId)),
      ],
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

export async function estimatePreviewFee(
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

export async function stxAfterField(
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
