// Shared response-size and timeout limits. Values intentionally differ where
// the transport differs (RPC contract reads vs remote content fetches), but
// duplicated limits should come from this module.
export const MAX_JSON_RESPONSE_BYTES = 512 * 1024;
export const MAX_REMOTE_IMAGE_BYTES = 4 * 1024 * 1024;
export const RPC_READ_TIMEOUT_MS = 8_000;
export const REMOTE_FETCH_TIMEOUT_MS = 15_000;
