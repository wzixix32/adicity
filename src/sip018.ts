import { STACKS_MAINNET, STACKS_TESTNET } from "@stacks/network";
import { Cl, deserializeCV, encodeStructuredData, signStructuredData, type ClarityValue } from "@stacks/transactions";
import { getSigningCredentials, type Network } from "./wallet";

export interface Sip018SignInput {
  name: string;
  version: string;
  additionalFields?: Record<string, string> | string;
  message: string;
}

export interface Sip018SignResult {
  signature: string;
  publicKey: string;
  address: string;
  network: Network;
  encoded: string;
}

const RESERVED_DOMAIN_FIELDS = new Set(["name", "version", "chain-id"]);
const DOMAIN_FIELD_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

function parseAsciiField(value: unknown, label: string): string {
  const text = String(value ?? "");
  if (!text.trim()) throw new Error(`${label} is required`);
  if (!/^[\x20-\x7e]+$/.test(text)) throw new Error(`${label} must contain ASCII characters only`);
  return text;
}

export function parseSip018ClarityHex(value: unknown, label: string): ClarityValue {
  const text = String(value ?? "").trim();
  if (!/^0x[0-9a-fA-F]+$/.test(text) || text.length % 2 !== 0) {
    throw new Error(`${label} must be hex-encoded Clarity data`);
  }
  try {
    return deserializeCV(text);
  } catch {
    throw new Error(`${label} is not a valid Clarity value`);
  }
}

function parseAdditionalFields(value: Sip018SignInput["additionalFields"]): Record<string, ClarityValue> {
  if (value === undefined || value === null || value === "") return {};
  let source: unknown = value;
  if (typeof value === "string") {
    try {
      source = JSON.parse(value);
    } catch {
      throw new Error("Extra fields must be valid JSON");
    }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("Extra fields must be a JSON object");
  }
  const fields: Record<string, ClarityValue> = {};
  for (const [key, raw] of Object.entries(source as Record<string, unknown>)) {
    if (!DOMAIN_FIELD_NAME_RE.test(key)) throw new Error(`Invalid domain field name: ${key}`);
    if (RESERVED_DOMAIN_FIELDS.has(key)) throw new Error(`Domain field ${key} is reserved`);
    fields[key] = parseSip018ClarityHex(raw, `Domain field ${key}`);
  }
  return fields;
}

export function sip018ChainId(network: Network): bigint {
  return BigInt(network === "mainnet" ? STACKS_MAINNET.chainId : STACKS_TESTNET.chainId);
}

export function sip018ChainIdText(network: Network): string {
  return sip018ChainId(network).toString();
}

export async function signSip018Input(password: string, input: Sip018SignInput): Promise<Sip018SignResult> {
  const account = await getSigningCredentials(password);
  const name = parseAsciiField(input?.name, "Domain name");
  const version = parseAsciiField(input?.version, "Domain version");
  const message = parseSip018ClarityHex(input?.message, "Message");
  const additionalFields = parseAdditionalFields(input?.additionalFields);
  const domain = Cl.tuple({
    name: Cl.stringAscii(name),
    version: Cl.stringAscii(version),
    "chain-id": Cl.uint(sip018ChainId(account.network)),
    ...additionalFields,
  });
  const signature = signStructuredData({ domain, message, privateKey: account.privateKey });
  return {
    signature,
    publicKey: account.publicKey,
    address: account.address,
    network: account.network,
    encoded: encodeStructuredData({ domain, message }),
  };
}
