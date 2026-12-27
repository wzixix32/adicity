import * as adicityMetadata from "../metadata";
import * as adicitySend from "../send";
import type { SendFees } from "../send";
import { identiconDataUri } from "../avatar-hash";
import { displayName } from "../i18n";
import * as adicityBns from "../bns";
import { state } from "./state";
import { formatAmount } from "./format";
import { bindAddressBookSelect, populateAddressBookSelect } from "./address-book";
import { $ } from "./dom";
import { showSendReview } from "./nft";
import {
  activeAccount,
  activeNetwork,
  activeWallet,
  bindBnsRecipientHint,
  copyText,
  errorMessage,
  setButtonBusy,
  showError,
  showView,
} from "./ui";

declare global {
  interface Window {
    qrcode?: (
      typeNumber: number,
      errorCorrectionLevel: string
    ) => {
      addData(data: string): void;
      make(): void;
      createSvgTag(cellSize: number, margin: number): string;
    };
  }
}

function updateSendAvailable() {
  const selected = $("send-asset").value;
  const token = selected === "STX" ? null : state.tokens.find((item) => item.key === selected);
  const ready =
    selected === "STX" ? state.stxStatus === "ready" : state.tokensStatus === "ready" && Boolean(token) && !token.balanceUnavailable;
  if (selected === "STX") {
    $("send-available").textContent = ready ? `${formatAmount(state.stxMicroBalance, 6)} STX` : "Unavailable";
  } else {
    $("send-available").textContent = ready ? `${formatAmount(token.balance, token.decimals ?? 0)} ${token.symbol}` : "Unavailable";
  }
  $("btn-send-max").disabled = !ready;
}

export function bindSendReceiveEvents() {
  // Receive
  $("btn-go-receive").addEventListener("click", () => {
    const wallet = activeWallet();
    const acct = activeAccount();
    const network = activeNetwork();
    if (!acct) return;
    $("receive-avatar").src = identiconDataUri(acct.address, "circle", 28);
    $("receive-account-name").textContent = displayName(acct.name);
    if (wallet) {
      $("receive-wallet-name").textContent = displayName(wallet.name);
      $("receive-wallet-name").classList.remove("hidden");
    } else {
      $("receive-wallet-name").classList.add("hidden");
    }
    $("receive-network-pill").textContent = network === "mainnet" ? "Mainnet" : "Testnet";
    $("receive-network-pill").classList.toggle("testnet", network === "testnet");
    $("receive-address-full").textContent = acct.address;
    const qrEl = $("receive-qr");
    const makeQr = typeof window !== "undefined" ? window.qrcode : undefined;
    if (makeQr) {
      try {
        const qr = makeQr(0, "M");
        qr.addData(acct.address);
        qr.make();
        qrEl.innerHTML = qr.createSvgTag(4, 2);
      } catch {
        qrEl.innerHTML = "";
      }
    }
    showView("view-receive");
  });
  $("btn-receive-back").addEventListener("click", () => showView("view-dashboard"));
  $("btn-receive-copy").addEventListener("click", () => {
    const acct = activeAccount();
    if (acct) void copyText(acct.address, "Address copied");
  });

  // Send
  $("btn-go-send").addEventListener("click", () => {
    const network = activeNetwork();
    if (!activeAccount()) return;
    const sel = $("send-asset");
    sel.textContent = "";
    const stxOption = document.createElement("option");
    stxOption.value = "STX";
    stxOption.textContent = "STX (Stacks)";
    sel.appendChild(stxOption);
    for (const t of state.tokens) {
      const opt = document.createElement("option");
      opt.value = t.key || `${t.contract}::${t.assetName || ""}`;
      opt.textContent = t.assetName ? `${t.symbol} (${t.name}) · ${t.assetName}` : `${t.symbol} (${t.name})`;
      sel.appendChild(opt);
    }
    updateSendAvailable();
    $("send-network-label").textContent = network === "mainnet" ? "Mainnet" : "Testnet";
    populateAddressBookSelect("send-address-book", "send-address-book-group", network);
    $("send-recipient").value = "";
    $("send-recipient").dispatchEvent(new Event("input", { bubbles: true }));
    $("send-amount").value = "";
    $("send-fee-priority").value = "low";
    $("send-custom-fee").value = "";
    $("send-custom-fee").classList.add("hidden");
    showError("send-error", "");
    showView("view-send");
  });
  bindAddressBookSelect("send-address-book", "send-recipient");
  bindAddressBookSelect("nft-send-address-book", "nft-send-recipient");
  bindBnsRecipientHint("send-recipient", "send-recipient-hint");
  bindBnsRecipientHint("nft-send-recipient", "nft-send-recipient-hint");
  $("send-asset").addEventListener("change", updateSendAvailable);
  $("btn-send-back").addEventListener("click", () => showView("view-dashboard"));
  $("send-fee-priority").addEventListener("change", () => {
    $("send-custom-fee").classList.toggle("hidden", $("send-fee-priority").value !== "custom");
  });
  $("btn-send-max").addEventListener("click", () => {
    const selected = $("send-asset").value;
    if (selected === "STX") {
      if (state.stxStatus !== "ready") return;
      $("send-amount").value = formatAmount(state.stxMicroBalance, 6).replace(/,/g, "");
      return;
    }
    if (state.tokensStatus !== "ready") return;
    const token = state.tokens.find((item) => item.key === selected);
    if (token && !token.balanceUnavailable) {
      $("send-amount").value = formatAmount(token.balance, token.decimals ?? 0).replace(/,/g, "");
    }
  });
  $("btn-send-submit").addEventListener("click", async () => {
    showError("send-error", "");
    const sender = activeAccount();
    const recipient = $("send-recipient").value.trim();
    const amount = $("send-amount").value.trim();
    const asset = $("send-asset").value;
    const feePriority = $("send-fee-priority").value as "low" | "standard" | "high" | "custom";
    const customFeeText = $("send-custom-fee").value.trim();
    if (!sender) {
      showError("send-error", "Wallet is locked");
      return;
    }
    if (!adicityBns.parseBnsRecipient(recipient) && !adicityMetadata.isValidPrincipalOrContract(recipient, sender.network)) {
      showError("send-error", "Invalid Stacks recipient address or BNS name");
      return;
    }
    if (!/^\d+(\.\d+)?$/.test(amount) || Number(amount) <= 0) {
      showError("send-error", "Enter a valid positive amount");
      return;
    }
    let feeOptions: SendFees;
    try {
      if (feePriority === "custom") {
        if (!/^\d+(\.\d+)?$/.test(customFeeText)) throw new Error("Enter a valid custom fee in STX");
        const fee = adicityMetadata.parseTokenAmount(customFeeText, 6);
        if (fee <= 0n) throw new Error("Custom fee must be greater than zero");
        feeOptions = { fee: fee.toString() };
      } else {
        feeOptions = { feePriority };
      }
    } catch (err) {
      showError("send-error", errorMessage(err) || "Invalid fee");
      return;
    }
    const button = $("btn-send-submit");
    setButtonBusy(button, true);
    try {
      const resolvedRecipient = await adicityBns.resolveRecipient(recipient, sender.network);
      if (!adicityMetadata.isValidPrincipalOrContract(resolvedRecipient.address, sender.network)) {
        throw new Error("BNS name resolves to an unsupported owner address");
      }
      const recipientBns = resolvedRecipient.bns?.fqdn || null;
      const previewAccount = { address: sender.address, publicKey: sender.publicKey, network: sender.network };
      const feeMode = feePriority === "custom" ? "custom" : "priority";
      let review;
      if (asset === "STX") {
        const raw = adicityMetadata.parseTokenAmount(amount, 6).toString();
        const feePreview = await adicitySend.previewStxTransfer(resolvedRecipient.address, raw, previewAccount, feeOptions);
        review = {
          kind: "fungible",
          method: "stx",
          assetLabel: "STX",
          amountLabel: `${amount} STX`,
          recipient: resolvedRecipient.address,
          recipientBns,
          rawAmount: raw,
          accountAddress: sender.address,
          accountName: sender.name,
          network: sender.network,
          feeOptions,
          feeMode,
          feePriority,
          feePreview,
          returnView: "view-send",
        };
      } else {
        const token = state.tokens.find((item) => item.key === asset);
        if (!token) throw new Error("Selected token not found");
        const raw = adicityMetadata.parseTokenAmount(amount, token.decimals ?? 0).toString();
        const feePreview = await adicitySend.previewSip10Transfer(
          token.contract,
          resolvedRecipient.address,
          raw,
          token.assetName,
          previewAccount,
          feeOptions
        );
        review = {
          kind: "fungible",
          method: "sip10",
          assetLabel: token.name ? `${token.symbol} (${token.name})` : token.symbol,
          amountLabel: `${amount} ${token.symbol}`,
          recipient: resolvedRecipient.address,
          recipientBns,
          rawAmount: raw,
          contract: token.contract,
          assetName: token.assetName,
          accountAddress: sender.address,
          accountName: sender.name,
          network: sender.network,
          feeOptions,
          feeMode,
          feePriority,
          feePreview,
          returnView: "view-send",
        };
      }
      showSendReview(review);
    } catch (err) {
      showError("send-error", errorMessage(err) || "Unable to review transaction");
    } finally {
      setButtonBusy(button, false);
    }
  });
}
