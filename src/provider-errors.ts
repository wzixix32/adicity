export const PROVIDER_ERROR_CODES = {
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  PROVIDER_BUSY: -32000,
  USER_REJECTED: 4001,
  UNAUTHORIZED: 4100,
} as const;

export type ProviderErrorCode = (typeof PROVIDER_ERROR_CODES)[keyof typeof PROVIDER_ERROR_CODES];

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;

  constructor(code: ProviderErrorCode, message: string) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
  }
}

export type ProviderErrorPayload = {
  code: ProviderErrorCode;
  message: string;
};

export function providerErrorPayload(
  error: unknown,
  fallbackCode: ProviderErrorCode = PROVIDER_ERROR_CODES.INTERNAL_ERROR
): ProviderErrorPayload {
  if (error instanceof ProviderError) return { code: error.code, message: error.message };
  return { code: fallbackCode, message: error instanceof Error ? error.message : String(error) };
}
