import {
  Cl,
  Pc,
  PostConditionMode,
  deserializeCV,
  deserializeTransaction,
  makeContractCall,
  makeContractDeploy,
  makeSTXTokenTransfer,
  signMessageHashRsv,
  signStructuredData,
} from "@stacks/transactions";
import { hashMessage } from "@stacks/encryption";
import {
  broadcastStacksTransaction,
  estimateTransactionFee,
  parseCustomFee,
  parseNftAssetIdentifier,
  parseNonceValue,
  parsePostConditionMode,
  parsePostConditions,
  parseUintClarityValue,
  type FeePriority,
} from "./tx";
import { getStacksNetwork } from "./rpc";
import { isValidContractName, isValidPrincipalOrContract, parseContract } from "./address";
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
import type {
  NonceParams,
  StxCallContractParams,
  StxDeployContractParams,
  StxSignHashParams,
  StxSignTransactionParams,
  StxSponsorTransactionParams,
  StxTransferParams,
  StxTransferSip10Params,
  StxTransferSip9NftParams,
} from "./provider-params";
import type { Network, SigningCredentials } from "./wallet";

type MessageSigningParams = {
  message?: string;
  domain?: string;
  messageType?: string;
  network?: Network;
};

function approvedCredentials(credentials: SigningCredentials | undefined): SigningCredentials {
  if (!credentials) throw new Error("Password is required");
  return credentials;
}

function feePriorityForEstimate(priority: FeePriority | "custom" | undefined): FeePriority | undefined {
  return priority === "standard" || priority === "high" ? priority : undefined;
}

async function withNonceForSend<T>(
  params: NonceParams,
  account: SigningCredentials,
  network: Parameters<typeof withPendingNonce>[2],
  run: (nonce: bigint) => Promise<T>
): Promise<T> {
  if (params.nonce !== undefined && params.nonce !== null && params.nonce !== "") return run(parseNonceValue(params.nonce));
  return withPendingNonce(account.address, account.network, network, run);
}

async function rememberOutgoingRecipient(recipient: string): Promise<void> {
  try {
    await rememberAddressBookEntries([{ address: String(recipient ?? "") }]);
  } catch {
    // Address-book maintenance must not make a broadcast transaction fail.
  }
}

export async function deployContract(params: StxDeployContractParams, credentials: SigningCredentials | undefined) {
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
    const fee = parseCustomFee(params.fee) ?? (await estimateTransactionFee(tx, network, feePriorityForEstimate(params.feePriority)));
    tx = await build(fee);
    return broadcastStacksTransaction(tx, network);
  });
}

export async function transferSip9Nft(params: StxTransferSip9NftParams, credentials: SigningCredentials | undefined) {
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
    const fee = parseCustomFee(params.fee) ?? (await estimateTransactionFee(tx, network, feePriorityForEstimate(params.feePriority)));
    tx = await build(fee);
    const result = await broadcastStacksTransaction(tx, network);
    await rememberOutgoingRecipient(params.recipient);
    return result;
  });
}

export async function sendStx(params: StxTransferParams, credentials: SigningCredentials | undefined) {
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
    const fee = parseCustomFee(params.fee) ?? (await estimateTransactionFee(tx, network, feePriorityForEstimate(params.feePriority)));
    tx = await build(fee);
    const result = await broadcastStacksTransaction(tx, network);
    await rememberOutgoingRecipient(params.recipient);
    return result;
  });
}

export async function sendSip10(params: StxTransferSip10Params, credentials: SigningCredentials | undefined) {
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
    const fee = parseCustomFee(params.fee) ?? (await estimateTransactionFee(tx, network, feePriorityForEstimate(params.feePriority)));
    tx = await build(fee);
    const result = await broadcastStacksTransaction(tx, network);
    await rememberOutgoingRecipient(params.recipient);
    return result;
  });
}

export async function callContract(params: StxCallContractParams, credentials: SigningCredentials | undefined) {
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
    const fee = parseCustomFee(params.fee) ?? (await estimateTransactionFee(tx, network, feePriorityForEstimate(params.feePriority)));
    tx = await build(fee);
    return broadcastStacksTransaction(tx, network);
  });
}

export async function signHash(params: StxSignHashParams, credentials: SigningCredentials | undefined) {
  const account = approvedCredentials(credentials);
  const hash = String(params.hash || "")
    .replace(/^0x/, "")
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("Hash must be 32 bytes of hexadecimal");
  const signature = signMessageHashRsv({ messageHash: hash, privateKey: account.privateKey });
  return { signature, publicKey: account.publicKey };
}

export async function signMessage(params: MessageSigningParams, credentials: SigningCredentials | undefined) {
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
    messageHash: (() => {
      const value: unknown = hashMessage(String(params.message));
      return typeof value === "string"
        ? value
        : Array.from(value as Uint8Array)
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join("");
    })(),
    privateKey: account.privateKey,
  });
  return { signature, publicKey: account.publicKey };
}

export async function signTx(params: StxSignTransactionParams, credentials: SigningCredentials | undefined) {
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

export async function sponsorTx(params: StxSponsorTransactionParams, credentials: SigningCredentials | undefined) {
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
  if (fee === null) fee = await estimateTransactionFee(tx, network, feePriorityForEstimate(params.feePriority));
  if (fee <= 0n) throw new Error("Sponsor fee must be greater than zero");
  const sponsorFee = fee;
  return withPendingNonce(account.address, account.network, network, async (sponsorNonce) => {
    const txHex = await signSponsorTransaction(raw, account.privateKey, sponsorFee, sponsorNonce, network);
    return { transaction: txHex, txHex, sponsored: true };
  });
}
