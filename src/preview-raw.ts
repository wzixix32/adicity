import {
  PayloadType,
  addressFromVersionHash,
  addressToString,
  cvToString,
  deserializeTransaction,
  isContractCallPayload,
  isTokenTransferPayload,
  wireToPostCondition,
} from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";
import { getAddressBookEntries } from "./address-book";
import {
  abiArgsFor,
  addressField,
  argumentLines,
  clarityPostConditionMode,
  describePostConditionMode,
  field,
  formatPostCondition,
  loadContractAbi,
  loadPostConditionTokens,
  postConditionModeWarning,
  stxText,
} from "./preview-format";
import type { PreviewField } from "./preview-types";
import { isSponsoredTransaction } from "./sponsored";
import type { PublicAccount } from "./wallet";

function rawPostConditionsFromTransaction(tx: any): any[] {
  const values = Array.isArray(tx?.postConditions?.values) ? tx.postConditions.values : [];
  return values
    .map((value: any) => {
      try {
        return wireToPostCondition(value);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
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

export async function previewRawTransaction(
  raw: string,
  account: PublicAccount,
  fields: PreviewField[],
  warnings: string[],
  stacksNetwork: StacksNetwork,
  sponsorSigning = false
): Promise<void> {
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
        fields.push(
          field("Origin", addressToString(addressFromVersionHash(stacksNetwork.addressVersion.singleSig, originSigner)), { mono: true })
        );
      } catch {
        // Leave the origin field out when the signer hash cannot be rendered as an address.
      }
    }
    if (!sponsorSigning)
      warnings.push("This sponsored transaction needs both an origin signature and a sponsor signature before broadcast.");
  }
  const payload = tx.payload;
  if (isTokenTransferPayload(payload)) {
    const recipient = cvToString(payload.recipient, "tryAscii");
    fields.push(addressField("Recipient", recipient, entries));
    fields.push(field("Amount", `${stxText(payload.amount)} STX`));
    const memo = payload.memo?.content;
    if (memo) fields.push(field("Memo", String(memo)));
  } else if (isContractCallPayload(payload)) {
    const contractAddress = addressToString(payload.contractAddress);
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
  const mode = clarityPostConditionMode(tx.postConditionMode);
  fields.push(
    field(
      "Post-conditions",
      postConditions.length ? postConditions.map((item) => formatPostCondition(item, entries, tokenMap)).join("\n") : "None",
      { multiline: true, sub: `Mode: ${describePostConditionMode(mode)}` }
    )
  );
  const modeWarning = postConditionModeWarning(mode);
  if (modeWarning) warnings.push(modeWarning);
}
