import { deserializeCV } from "@stacks/transactions";
import { isValidContractName, isValidPrincipalOrContract, parseContract } from "./address";
import { type SUPPORTED_METHODS } from "./methods";
import { ProviderError, PROVIDER_ERROR_CODES } from "./provider-errors";
import { readSponsorTransactionHex } from "./sponsored";
import {
  parseCustomFee,
  parseNftAssetIdentifier,
  parseNonceValue,
  parsePostConditionMode,
  parsePostConditions,
  parseUintClarityValue,
  type FeePriority,
} from "./tx";
import type { Network } from "./wallet";

type AmountValue = string | number | bigint;
type FeeValue = string | number | bigint;
type NonceValue = string | number | bigint;

export type EmptyParams = Record<string, never>;

export interface NetworkParams {
  network?: Network;
}

export interface FeeParams extends NetworkParams {
  fee?: FeeValue;
  feePriority?: FeePriority | "custom";
}

export interface NonceParams {
  nonce?: NonceValue;
}

export interface StxTransferParams extends FeeParams, NonceParams {
  recipient: string;
  amount: AmountValue;
  memo?: string;
}

export interface StxTransferSip10Params extends FeeParams, NonceParams {
  asset: string;
  recipient: string;
  amount: AmountValue;
}

export interface StxTransferSip9NftParams extends FeeParams, NonceParams {
  asset: string;
  assetId: string | number | bigint;
  recipient: string;
}

export interface StxCallContractParams extends FeeParams, NonceParams {
  contract: string;
  functionName: string;
  functionArgs?: string[];
  postConditions?: string[];
  postConditionMode?: string | number;
}

export interface StxDeployContractParams extends FeeParams, NonceParams {
  name: string;
  clarityCode: string;
}

export interface StxSignMessageParams extends NetworkParams {
  message: string;
}

export interface StxSignStructuredMessageParams extends NetworkParams {
  domain: string;
  message: string;
}

export interface StxSignTransactionParams extends NetworkParams {
  transaction?: string;
  txHex?: string;
}

export interface StxSponsorTransactionParams extends FeeParams {
  transaction?: string;
  txHex?: string;
  handoff?: unknown;
}

export interface StxSignHashParams extends NetworkParams {
  hash: string;
}

export interface ProviderRequestParamsMap {
  stx_getAddresses: EmptyParams;
  getAddresses: EmptyParams;
  getInfo: EmptyParams;
  stx_transferStx: StxTransferParams;
  stx_transferSip10Ft: StxTransferSip10Params;
  stx_transferSip9Nft: StxTransferSip9NftParams;
  stx_callContract: StxCallContractParams;
  stx_deployContract: StxDeployContractParams;
  stx_signMessage: StxSignMessageParams;
  stx_signStructuredMessage: StxSignStructuredMessageParams;
  stx_signTransaction: StxSignTransactionParams;
  stx_sponsorTransaction: StxSponsorTransactionParams;
  stx_signHash: StxSignHashParams;
}

export type ProviderMethod = (typeof SUPPORTED_METHODS)[number];
export type ProviderRequest = {
  [M in ProviderMethod]: { method: M; params: ProviderRequestParamsMap[M] };
}[ProviderMethod];

function paramsRecord(rawParams: unknown): Record<string, unknown> {
  if (rawParams === undefined || rawParams === null) return {};
  if (typeof rawParams !== "object" || Array.isArray(rawParams)) {
    throw new Error("Invalid request parameters");
  }
  return rawParams as Record<string, unknown>;
}

function validateNetwork(value: unknown): void {
  if (value === undefined || value === null || value === "") return;
  if (value !== "mainnet" && value !== "testnet") throw new Error("Invalid network");
}

function validateFee(value: unknown): void {
  if (value === undefined || value === null || value === "") return;
  try {
    parseCustomFee(value);
  } catch (error) {
    if (error instanceof Error && error.message === "Fee must be greater than zero") throw error;
    throw new Error("Invalid fee");
  }
}

function validateNonce(value: unknown): void {
  if (value === undefined || value === null || value === "") return;
  parseNonceValue(value);
}

function validateFeeFields(params: Record<string, unknown>): void {
  validateNetwork(params.network);
  validateFee(params.fee);
}

function validateTransferFields(params: Record<string, unknown>): void {
  validateFeeFields(params);
  validateNonce(params.nonce);
  if (typeof params.recipient !== "string" || !params.recipient.trim() || !isValidPrincipalOrContract(params.recipient)) {
    throw new Error("Invalid Stacks recipient address");
  }
  validateAmount(params.amount);
}

function validateAmount(value: unknown): void {
  try {
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint") {
      throw new Error("Invalid amount");
    }
    if (typeof value === "number" && !Number.isInteger(value)) throw new Error("Invalid amount");
    if (typeof value === "string" && !value.trim()) throw new Error("Invalid amount");
    const amount = BigInt(value);
    if (amount < 0n) throw new Error("Invalid amount");
  } catch {
    throw new Error("Invalid amount");
  }
}

function parseTransferStx(rawParams: unknown): StxTransferParams {
  const params = paramsRecord(rawParams);
  validateTransferFields(params);
  if (params.memo !== undefined && params.memo !== null && typeof params.memo !== "string") {
    throw new Error("Invalid memo");
  }
  return params as unknown as StxTransferParams;
}

function parseTransferSip10(rawParams: unknown): StxTransferSip10Params {
  const params = paramsRecord(rawParams);
  validateTransferFields(params);
  if (typeof params.asset !== "string" || !params.asset.includes("::")) {
    throw new Error("Invalid SIP-010 asset identifier");
  }
  const [contractPart, assetName] = params.asset.split("::");
  if (!contractPart || !assetName) throw new Error("Invalid SIP-010 asset identifier");
  parseContract(contractPart);
  return params as unknown as StxTransferSip10Params;
}

function parseTransferSip9Nft(rawParams: unknown): StxTransferSip9NftParams {
  const params = paramsRecord(rawParams);
  validateFeeFields(params);
  validateNonce(params.nonce);
  if (typeof params.recipient !== "string" || !params.recipient.trim() || !isValidPrincipalOrContract(params.recipient)) {
    throw new Error("Invalid Stacks recipient address");
  }
  parseNftAssetIdentifier(params.asset);
  parseUintClarityValue(params.assetId);
  return params as unknown as StxTransferSip9NftParams;
}

function validateFunctionArgs(value: unknown): void {
  if (value === undefined || value === null) return;
  if (!Array.isArray(value)) throw new Error("Invalid function arguments");
  for (const arg of value) {
    if (typeof arg !== "string") throw new Error("Invalid function arguments");
    try {
      deserializeCV(arg);
    } catch {
      throw new Error("Invalid function arguments");
    }
  }
}

function validatePostConditions(value: unknown): void {
  if (value === undefined || value === null) return;
  if (!Array.isArray(value)) throw new Error("Invalid request parameters");
  parsePostConditions(value);
}

function parseCallContract(rawParams: unknown): StxCallContractParams {
  const params = paramsRecord(rawParams);
  validateFeeFields(params);
  validateNonce(params.nonce);
  if (typeof params.contract !== "string") throw new Error("Invalid contract identifier");
  parseContract(params.contract);
  if (typeof params.functionName !== "string" || !params.functionName.trim()) {
    throw new Error("Invalid function name");
  }
  validateFunctionArgs(params.functionArgs);
  validatePostConditions(params.postConditions);
  parsePostConditionMode(params.postConditionMode);
  return params as unknown as StxCallContractParams;
}

function parseDeployContract(rawParams: unknown): StxDeployContractParams {
  const params = paramsRecord(rawParams);
  validateFeeFields(params);
  validateNonce(params.nonce);
  if (typeof params.name !== "string" || !params.name || typeof params.clarityCode !== "string" || !params.clarityCode) {
    throw new Error("Contract name and code are required");
  }
  if (!isValidContractName(params.name)) throw new Error("Invalid contract name");
  return params as unknown as StxDeployContractParams;
}

function parseSignMessage(rawParams: unknown): StxSignMessageParams {
  const params = paramsRecord(rawParams);
  validateNetwork(params.network);
  if (typeof params.message !== "string") throw new Error("Invalid message");
  return params as unknown as StxSignMessageParams;
}

function parseSignStructuredMessage(rawParams: unknown): StxSignStructuredMessageParams {
  const params = paramsRecord(rawParams);
  validateNetwork(params.network);
  if (typeof params.domain !== "string" || !params.domain || typeof params.message !== "string" || !params.message) {
    throw new Error("Structured message and domain are required");
  }
  return params as unknown as StxSignStructuredMessageParams;
}

function parseSignTransaction(rawParams: unknown): StxSignTransactionParams {
  const params = paramsRecord(rawParams);
  validateNetwork(params.network);
  const raw = params.transaction || params.txHex;
  if (typeof raw !== "string" || !raw.trim()) throw new Error("Missing transaction");
  return params;
}

function parseSponsorTransaction(rawParams: unknown): StxSponsorTransactionParams {
  const params = paramsRecord(rawParams);
  validateFeeFields(params);
  readSponsorTransactionHex(params);
  return params;
}

function parseSignHash(rawParams: unknown): StxSignHashParams {
  const params = paramsRecord(rawParams);
  validateNetwork(params.network);
  const hash = typeof params.hash === "string" ? params.hash.replace(/^0x/, "").toLowerCase() : "";
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("Hash must be 32 bytes of hexadecimal");
  return params as unknown as StxSignHashParams;
}

function parseProviderRequestChecked(method: string, rawParams: unknown): ProviderRequest {
  switch (method) {
    case "getInfo":
      return { method, params: {} };
    case "getAddresses":
      return { method, params: {} };
    case "stx_getAddresses":
      return { method, params: {} };
    case "stx_transferStx":
      return { method, params: parseTransferStx(rawParams) };
    case "stx_transferSip10Ft":
      return { method, params: parseTransferSip10(rawParams) };
    case "stx_transferSip9Nft":
      return { method, params: parseTransferSip9Nft(rawParams) };
    case "stx_callContract":
      return { method, params: parseCallContract(rawParams) };
    case "stx_deployContract":
      return { method, params: parseDeployContract(rawParams) };
    case "stx_signMessage":
      return { method, params: parseSignMessage(rawParams) };
    case "stx_signStructuredMessage":
      return { method, params: parseSignStructuredMessage(rawParams) };
    case "stx_signTransaction":
      return { method, params: parseSignTransaction(rawParams) };
    case "stx_sponsorTransaction":
      return { method, params: parseSponsorTransaction(rawParams) };
    case "stx_signHash":
      return { method, params: parseSignHash(rawParams) };
    default:
      throw new ProviderError(PROVIDER_ERROR_CODES.METHOD_NOT_FOUND, `Unsupported method: ${method}`);
  }
}

export function parseProviderRequest(method: string, rawParams: unknown): ProviderRequest {
  try {
    return parseProviderRequestChecked(method, rawParams);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(PROVIDER_ERROR_CODES.INVALID_PARAMS, error instanceof Error ? error.message : String(error));
  }
}
