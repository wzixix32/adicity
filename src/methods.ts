export const SUPPORTED_METHODS = [
  "stx_getAddresses",
  "stx_transferStx",
  "stx_transferSip10Ft",
  "stx_transferSip9Nft",
  "stx_callContract",
  "stx_deployContract",
  "stx_signMessage",
  "stx_signStructuredMessage",
  "stx_signTransaction",
  "stx_sponsorTransaction",
  "stx_signHash",
  "getAddresses",
  "getInfo",
] as const;

export const APPROVAL_METHODS = new Set([
  "stx_transferStx",
  "stx_transferSip10Ft",
  "stx_transferSip9Nft",
  "stx_callContract",
  "stx_signMessage",
  "stx_signTransaction",
  "stx_signStructuredMessage",
  "stx_sponsorTransaction",
  "stx_deployContract",
  "stx_signHash",
]);

export const FEE_METHODS = new Set([
  "stx_transferStx",
  "stx_transferSip10Ft",
  "stx_transferSip9Nft",
  "stx_callContract",
  "stx_deployContract",
  "stx_sponsorTransaction",
]);

export const NONCE_OVERRIDE_METHODS = new Set([
  "stx_transferStx",
  "stx_transferSip10Ft",
  "stx_transferSip9Nft",
  "stx_callContract",
  "stx_deployContract",
]);

export const CONNECT_METHODS = new Set(["getAddresses", "stx_getAddresses"]);
