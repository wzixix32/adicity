import { cvToString, deserializeCV, deserializeTransaction, isContractCallPayload } from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";
import { getAddressBookEntries } from "./address-book";
import type { ClaritySimulationRequest } from "./clarity-simulation";
import { buildClaritySimulationRequest } from "./preview-clarity";
import { estimatePreviewFee, resolveFeeChoice, stxAfterField } from "./preview-fees";
import {
  abiArgsFor,
  addressField,
  argumentLines,
  clarityPostConditionMode,
  commonFields,
  describePostConditionMode,
  field,
  formatPostCondition,
  loadContractAbi,
  loadPostConditionTokens,
  parseForegroundAsset,
  parseRequestArgs,
  postConditionModeWarning,
  readTokenSummary,
  stxText,
  tokenText,
} from "./preview-format";
import type { PreviewField, PreviewFee, PreviewOptions, TransactionPreview } from "./preview-types";
import { previewRawTransaction } from "./preview-raw";
import { getStacksNetwork } from "./rpc";
import { hasSponsorSignature, isSponsoredTransaction, readSponsorTransactionHex, verifySponsoredOrigin } from "./sponsored";
import { estimateTransactionFee, parsePostConditionMode, parsePostConditions, parseUintClarityValue } from "./tx";
import { getActiveAccount, getActiveWalletSummary, type PublicAccount } from "./wallet";

export type { PreviewField, PreviewFee, PreviewOptions, TransactionPreview } from "./preview-types";

function assertRequestNetwork(params: any, account: PublicAccount): void {
  const requested = params?.network;
  if (requested === undefined || requested === null || requested === "") return;
  if (requested !== account.network) throw new Error("Requested network does not match the active account");
}

async function previewTransferStx(
  params: any,
  account: PublicAccount,
  fields: PreviewField[],
  warnings: string[],
  options: PreviewOptions,
  stacksNetwork: StacksNetwork
): Promise<PreviewFee | undefined> {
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

async function previewTransferToken(
  params: any,
  account: PublicAccount,
  fields: PreviewField[],
  warnings: string[],
  options: PreviewOptions,
  stacksNetwork: StacksNetwork
): Promise<PreviewFee | undefined> {
  const entries = await getAddressBookEntries();
  const { contract, assetName } = parseForegroundAsset(params?.asset);
  const amount = BigInt(params?.amount ?? 0);
  const [summary, fee] = await Promise.all([
    readTokenSummary(contract, account.address, account.network),
    estimatePreviewFee("stx_transferSip10Ft", params, account, stacksNetwork, options),
  ]);
  const symbol = summary.symbol || assetName;
  const decimals = summary.decimals;
  fields.push(
    field("Asset", summary.symbol && summary.name ? `${summary.name} (${summary.symbol})` : symbol, { sub: contract, subMono: true })
  );
  fields.push(addressField("Recipient", String(params?.recipient ?? ""), entries));
  fields.push(
    field("Amount", decimals !== undefined ? tokenText(amount, decimals, summary.symbol || assetName) : `${String(amount)} (raw units)`)
  );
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
        return field(
          `${summary.symbol || assetName} after`,
          `${tokenText(before, decimals, summary.symbol || assetName)} → ${tokenText(after, decimals, summary.symbol || assetName)}`
        );
      })(),
    ]);
    if (stxAfter) fields.push(stxAfter);
    if (tokenAfter) fields.push(tokenAfter);
  }
  return fee.previewFee;
}

async function previewTransferNft(
  params: any,
  account: PublicAccount,
  fields: PreviewField[],
  warnings: string[],
  options: PreviewOptions,
  stacksNetwork: StacksNetwork
): Promise<PreviewFee | undefined> {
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

async function previewContractCall(
  params: any,
  account: PublicAccount,
  fields: PreviewField[],
  warnings: string[],
  options: PreviewOptions,
  stacksNetwork: StacksNetwork
): Promise<PreviewFee | undefined> {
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
  fields.push(
    field(
      "Post-conditions",
      postConditions.length ? postConditions.map((item) => formatPostCondition(item, entries, tokenMap)).join("\n") : "None",
      { multiline: true, sub: `Mode: ${describePostConditionMode(mode)}` }
    )
  );
  if (fee.field) fields.push(fee.field);
  warnings.push(...fee.warnings);
  const modeWarning = postConditionModeWarning(mode);
  if (modeWarning) warnings.push(modeWarning);
  return fee.previewFee;
}

async function previewDeployContract(
  params: any,
  account: PublicAccount,
  fields: PreviewField[],
  warnings: string[],
  options: PreviewOptions,
  stacksNetwork: StacksNetwork
): Promise<PreviewFee | undefined> {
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

async function previewSignTransaction(
  params: any,
  account: PublicAccount,
  fields: PreviewField[],
  warnings: string[],
  stacksNetwork: StacksNetwork
): Promise<void> {
  const raw = params?.transaction || params?.txHex;
  if (!raw) throw new Error("Missing transaction");
  await previewRawTransaction(String(raw), account, fields, warnings, stacksNetwork);
}

async function previewSponsorTransaction(
  params: any,
  account: PublicAccount,
  fields: PreviewField[],
  warnings: string[],
  options: PreviewOptions,
  stacksNetwork: StacksNetwork
): Promise<PreviewFee | undefined> {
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

export async function buildTransactionPreview(method: string, params: any, options: PreviewOptions = {}): Promise<TransactionPreview> {
  const account = options.account ?? (await getActiveAccount());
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
        const raw =
          method === "stx_sponsorTransaction" ? readSponsorTransactionHex(params, account.network) : params?.transaction || params?.txHex;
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
