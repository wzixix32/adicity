import {
  Cl,
  Pc,
  PostConditionMode,
  addressFromVersionHash,
  addressToString,
  deserializeTransaction,
  isContractCallPayload,
  postConditionToHex,
  serializeCV,
  serializePostConditionWire,
} from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";
import { parseContract } from "./address";
import type { ClaritySimulationRequest } from "./clarity-simulation";
import { getRpcUrl } from "./rpc";
import { clarityPostConditionMode } from "./preview-format";
import { readSponsorTransactionHex } from "./sponsored";
import {
  parseNftAssetIdentifier,
  parsePostConditionMode,
  parseUintClarityValue,
} from "./tx";
import type { PublicAccount } from "./wallet";

export async function buildClaritySimulationRequest(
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
