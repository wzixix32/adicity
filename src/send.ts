import {
  Cl,
  PostConditionMode,
  fetchNonce,
  makeContractCall,
  makeSTXTokenTransfer,
  makeUnsignedContractCall,
  makeUnsignedSTXTokenTransfer,
  Pc,
} from "@stacks/transactions";
import type { StacksNetwork } from "@stacks/network";
import { getSigningCredentials, getSigningCredentialsForAddress, type Network } from "./wallet";
import { fetchWithTimeout } from "./metadata";
import { getRpcUrl, getStacksNetwork } from "./rpc";
import { isValidPrincipalOrContract, parseContract } from "./address";
import { broadcastStacksTransaction, estimateTransactionFee, parseCustomFee, type FeePriority } from "./tx";
import { withPendingNonce } from "./nonce-manager";

export interface SendFees {
  feePriority?: FeePriority;
  fee?: string | bigint;
}

export interface SendOptions extends SendFees {
  password: string;
  address?: string;
  network?: Network;
}

export interface SendPreviewAccount {
  address: string;
  publicKey: string;
  network: Network;
}

export async function resolveAssetNames(contract: string, network: Network): Promise<string[]> {
  const { address, name } = parseContract(contract, network);
  const base = await getRpcUrl(network);
  const label = network === "mainnet" ? "Mainnet" : "Testnet";
  const encodedAddress = encodeURIComponent(address);
  const encodedName = encodeURIComponent(name);

  const sourceResponse = await fetchWithTimeout(`${base}/v2/contracts/source/${encodedAddress}/${encodedName}`);
  if (sourceResponse.ok) {
    const data = (await sourceResponse.json()) as { source?: string };
    const names = [...new Set([...(data.source || "").matchAll(/\(define-fungible-token\s+([a-zA-Z0-9_-]+)/g)].map((match) => match[1]))];
    if (names.length) return names;
  }

  const interfaceResponse = await fetchWithTimeout(`${base}/v2/contracts/interface/${encodedAddress}/${encodedName}`);
  if (interfaceResponse.ok) {
    const data = (await interfaceResponse.json()) as { fungible_tokens?: Array<{ name?: string }> };
    const names = [...new Set((data.fungible_tokens || []).map((token) => token.name).filter((value): value is string => Boolean(value)))];
    if (names.length) return names;
    throw new Error(`No fungible token found in ${contract} on ${label}`);
  }

  if (sourceResponse.status === 404 || interfaceResponse.status === 404) {
    throw new Error(`Contract not found on ${label}: ${contract}`);
  }
  throw new Error(`Unable to read contract on ${label} (HTTP ${interfaceResponse.status})`);
}

export async function resolveAssetName(contract: string, network: Network): Promise<string> {
  const names = await resolveAssetNames(contract, network);
  if (!names.length) throw new Error("No fungible token found in contract");
  return names[0];
}

async function signingAccount(options: SendOptions) {
  if (options.address && options.network) {
    return getSigningCredentialsForAddress(options.password, options.address, options.network);
  }
  return getSigningCredentials(options.password);
}

async function previewFee(
  account: SendPreviewAccount,
  options: SendFees,
  build: (network: StacksNetwork, nonce: bigint) => Promise<any>
): Promise<string | null> {
  const custom = parseCustomFee(options.fee);
  if (custom !== null) return custom.toString();
  const network = await getStacksNetwork(account.network);
  try {
    let nonce = 0n;
    try {
      nonce = BigInt(await fetchNonce({ address: account.address, network }));
    } catch {
      nonce = 0n;
    }
    const transaction = await build(network, nonce);
    return (await estimateTransactionFee(transaction, network, options.feePriority)).toString();
  } catch {
    return null;
  }
}

export async function previewStxTransfer(
  recipient: string,
  amount: string,
  account: SendPreviewAccount,
  options: SendFees = {}
): Promise<string | null> {
  if (!isValidPrincipalOrContract(recipient, account.network)) throw new Error("Invalid Stacks recipient address");
  return previewFee(account, options, async (network, nonce) =>
    makeUnsignedSTXTokenTransfer({
      recipient,
      amount: BigInt(amount),
      publicKey: account.publicKey,
      network,
      fee: 0n,
      nonce,
    })
  );
}

export async function previewSip10Transfer(
  contract: string,
  recipient: string,
  amount: string,
  assetNameInput: string,
  account: SendPreviewAccount,
  options: SendFees = {}
): Promise<string | null> {
  const { address: contractAddress, name: contractName } = parseContract(contract, account.network);
  const assetName = assetNameInput?.trim() || (await resolveAssetName(contract, account.network));
  if (!isValidPrincipalOrContract(recipient, account.network)) throw new Error("Invalid Stacks recipient address");
  const amountValue = BigInt(amount);
  return previewFee(account, options, async (network, nonce) =>
    makeUnsignedContractCall({
      contractAddress,
      contractName,
      functionName: "transfer",
      functionArgs: [Cl.uint(amountValue), Cl.principal(account.address), Cl.principal(recipient), Cl.none()],
      publicKey: account.publicKey,
      network,
      fee: 0n,
      nonce,
      postConditions: [
        Pc.principal(account.address)
          .willSendEq(amountValue)
          .ft(contract as `${string}.${string}`, assetName),
      ],
      postConditionMode: PostConditionMode.Deny,
    })
  );
}

export async function previewNftTransfer(
  contract: string,
  assetName: string,
  tokenId: string,
  recipient: string,
  account: SendPreviewAccount,
  options: SendFees = {}
): Promise<string | null> {
  const { address: contractAddress, name: contractName } = parseContract(contract, account.network);
  const asset = String(assetName || "").trim();
  if (!asset) throw new Error("Collectible asset name is missing");
  if (!/^\d+$/.test(String(tokenId))) throw new Error("Invalid collectible token id");
  if (!isValidPrincipalOrContract(recipient, account.network)) throw new Error("Invalid Stacks recipient address");
  const tokenIdValue = BigInt(tokenId);
  return previewFee(account, options, async (network, nonce) =>
    makeUnsignedContractCall({
      contractAddress,
      contractName,
      functionName: "transfer",
      functionArgs: [Cl.uint(tokenIdValue), Cl.principal(account.address), Cl.principal(recipient)],
      publicKey: account.publicKey,
      network,
      fee: 0n,
      nonce,
      postConditions: [
        Pc.principal(account.address)
          .willSendAsset()
          .nft((contractAddress + "." + contractName + "::" + asset) as `${string}.${string}::${string}`, Cl.uint(tokenIdValue)),
      ],
      postConditionMode: PostConditionMode.Deny,
    })
  );
}

export async function sendStx(recipient: string, amount: string, options: SendOptions) {
  const account = await signingAccount(options);
  const network = await getStacksNetwork(account.network);
  if (!isValidPrincipalOrContract(recipient, account.network)) throw new Error("Invalid Stacks recipient address");
  return withPendingNonce(account.address, account.network, network, async (nonce) => {
    const build = (fee: bigint) =>
      makeSTXTokenTransfer({
        recipient,
        amount: BigInt(amount),
        senderKey: account.privateKey,
        network,
        fee,
        nonce,
      });
    let tx = await build(0n);
    const fee = parseCustomFee(options.fee) ?? (await estimateTransactionFee(tx, network, options.feePriority));
    tx = await build(fee);
    return broadcastStacksTransaction(tx, network);
  });
}

export async function sendNft(contract: string, assetName: string, tokenId: string, recipient: string, options: SendOptions) {
  const account = await signingAccount(options);
  const network = await getStacksNetwork(account.network);
  const { address: contractAddress, name: contractName } = parseContract(contract, account.network);
  const asset = String(assetName || "").trim();
  if (!asset) throw new Error("Collectible asset name is missing");
  if (!/^\d+$/.test(String(tokenId))) throw new Error("Invalid collectible token id");
  if (!isValidPrincipalOrContract(recipient, account.network)) throw new Error("Invalid Stacks recipient address");
  const tokenIdValue = BigInt(tokenId);
  return withPendingNonce(account.address, account.network, network, async (nonce) => {
    const build = (fee: bigint) =>
      makeContractCall({
        contractAddress,
        contractName,
        functionName: "transfer",
        functionArgs: [Cl.uint(tokenIdValue), Cl.principal(account.address), Cl.principal(recipient)],
        senderKey: account.privateKey,
        network,
        fee,
        nonce,
        postConditions: [
          Pc.principal(account.address)
            .willSendAsset()
            .nft((contractAddress + "." + contractName + "::" + asset) as `${string}.${string}::${string}`, Cl.uint(tokenIdValue)),
        ],
        postConditionMode: PostConditionMode.Deny,
      });
    let tx = await build(0n);
    const fee = parseCustomFee(options.fee) ?? (await estimateTransactionFee(tx, network, options.feePriority));
    tx = await build(fee);
    return broadcastStacksTransaction(tx, network);
  });
}

export async function sendSip10(contract: string, recipient: string, amount: string, assetNameInput: string, options: SendOptions) {
  const account = await signingAccount(options);
  const networkName = account.network;
  const network = await getStacksNetwork(networkName);
  const { address: contractAddress, name: contractName } = parseContract(contract, networkName);
  const assetName = assetNameInput?.trim() || (await resolveAssetName(contract, networkName));
  if (!isValidPrincipalOrContract(recipient, networkName)) throw new Error("Invalid Stacks recipient address");
  const amountValue = BigInt(amount);
  return withPendingNonce(account.address, account.network, network, async (nonce) => {
    const build = (fee: bigint) =>
      makeContractCall({
        contractAddress,
        contractName,
        functionName: "transfer",
        functionArgs: [Cl.uint(amountValue), Cl.principal(account.address), Cl.principal(recipient), Cl.none()],
        senderKey: account.privateKey,
        network,
        fee,
        nonce,
        postConditions: [
          Pc.principal(account.address)
            .willSendEq(amountValue)
            .ft(contract as `${string}.${string}`, assetName),
        ],
        postConditionMode: PostConditionMode.Deny,
      });
    let tx = await build(0n);
    const fee = parseCustomFee(options.fee) ?? (await estimateTransactionFee(tx, network, options.feePriority));
    tx = await build(fee);
    return broadcastStacksTransaction(tx, network);
  });
}
