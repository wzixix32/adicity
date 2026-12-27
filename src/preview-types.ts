import type { ClaritySimulationRequest } from "./clarity-simulation";
import type { FeePriority } from "./tx";
import type { PublicAccount } from "./wallet";

export interface PreviewField {
  label: string;
  value: string;
  sub?: string;
  mono?: boolean;
  subMono?: boolean;
  multiline?: boolean;
}

export interface PreviewFee {
  amount: string;
  source: "custom" | "priority";
  priority?: FeePriority;
}

export interface TransactionPreview {
  fields: PreviewField[];
  warnings: string[];
  simulation?: ClaritySimulationRequest;
  fee?: PreviewFee;
  sponsorFee?: PreviewFee;
}

export interface PreviewOptions {
  fee?: string;
  feePriority?: FeePriority;
  account?: PublicAccount;
  walletName?: string;
}
