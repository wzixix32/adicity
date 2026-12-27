import { FEE_METHODS } from "./methods";

export interface ApprovalQuote {
  fee?: string;
  sponsorFee?: string;
  expiresAt: number;
}

type QuotePreview = {
  fee?: { amount?: string };
  sponsorFee?: { amount?: string };
};

export function createApprovalQuote(preview: QuotePreview, now: number, ttlMs: number): ApprovalQuote {
  return {
    fee: preview.fee?.amount,
    sponsorFee: preview.sponsorFee?.amount,
    expiresAt: now + ttlMs,
  };
}

export function approvalFeeForMethod(method: string, quote: ApprovalQuote): string | undefined {
  if (!FEE_METHODS.has(method)) return undefined;
  const fee = method === "stx_sponsorTransaction" ? quote.sponsorFee : quote.fee;
  if (!fee) {
    throw new Error("Network fee is unavailable. Refresh the preview and try again.");
  }
  return fee;
}

export function isApprovalQuoteExpired(quote: ApprovalQuote, now = Date.now()): boolean {
  return quote.expiresAt <= now;
}
