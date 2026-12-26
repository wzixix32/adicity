import { DEFAULT_AUTOLOCK_MINUTES } from "../constants";
import type { AddressBookEntry } from "../address-book";
import type { GatewayConfig } from "../gateways";
import type { RpcConfig } from "../rpc";
import type { StoredVault } from "../wallet";

export interface PopupState {
  generatedMnemonic: string;
  vault: StoredVault | null;
  unlocked: boolean;
  stxMicroBalance: string;
  stxStatus: "idle" | "loading" | "ready" | "error";
  tokensStatus: "idle" | "loading" | "ready" | "error";
  activityStatus: "idle" | "loading" | "ready" | "error";
  nftStatus: "idle" | "loading" | "ready" | "error";
  activity: any[];
  activityOffset: number;
  activityHasMore: boolean;
  activityLoadingMore: boolean;
  tokens: any[];
  detailToken: string | null;
  nftCollections: any[];
  detailNftCollection: string | null;
  detailNft: any | null;
  nftSendTarget: any | null;
  sendReview: any | null;
  importMode: "mnemonic" | "private";
  importSetup: boolean;
  renameTarget: any | null;
  rpcConfig: RpcConfig;
  gatewayConfig: GatewayConfig;
  ttlMinutes: number;
  addressBook: AddressBookEntry[];
  addressBookEditId: string | null;
}

export const state: PopupState = {
  generatedMnemonic: "",
  vault: null,
  unlocked: false,
  stxMicroBalance: "0",
  stxStatus: "idle",
  tokensStatus: "idle",
  activityStatus: "idle",
  nftStatus: "idle",
  activity: [],
  activityOffset: 0,
  activityHasMore: false,
  activityLoadingMore: false,
  tokens: [],
  detailToken: null,
  nftCollections: [],
  detailNftCollection: null,
  detailNft: null,
  nftSendTarget: null,
  sendReview: null,
  importMode: "mnemonic",
  importSetup: false,
  renameTarget: null,
  rpcConfig: { mainnet: "", testnet: "" },
  gatewayConfig: { ipfs: "https://ipfs.io", arweave: "https://arweave.net" },
  ttlMinutes: DEFAULT_AUTOLOCK_MINUTES,
  addressBook: [],
  addressBookEditId: null,
};
