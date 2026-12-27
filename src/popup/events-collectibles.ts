import * as adicityMetadata from "../metadata";
import * as adicityAssetHoldings from "../asset-holdings";
import * as adicitySend from "../send";
import type { SendFees } from "../send";
import * as adicityNft from "../nft";
import { tr } from "../i18n";
import * as adicityBns from "../bns";
import { state } from "./state";
import { storage } from "./storage";
import {
  COLLECTIBLE_COLLECTIONS_KEY,
  findNftCollection,
  findNftItem,
  loadNftCollectionStore,
  nftCollectionKey,
  nftCollectionName,
  parseNftCollectionEntry,
} from "./data";
import { fetchBalances } from "./dashboard";
import { $ } from "./dom";
import { appendSuggestionRow } from "./events-shared";
import {
  openNftSend,
  refreshNftCollectionDetail,
  refreshNftDetail,
  renderNftCollectionDetail,
  renderNftDetail,
  saveNftCollection,
  showSendReview,
} from "./nft";
import {
  activeAccount,
  activeNetwork,
  errorMessage,
  requireInlineConfirm,
  setButtonBusy,
  setDashboardTab,
  showError,
  showToast,
  showView,
} from "./ui";

export function bindCollectibleEvents() {
  let nftScanSequence = 0;

  async function scanHeldNfts() {
    const sequence = ++nftScanSequence;
    const list = $("nft-scan-list");
    const acct = activeAccount();
    const network = activeNetwork();
    list.textContent = "";
    if (!acct) return;
    try {
      const [holdings, stored] = await Promise.all([
        adicityAssetHoldings.getAddressAssetHoldings(acct.address, network),
        loadNftCollectionStore(),
      ]);
      if (sequence !== nftScanSequence) return;
      const saved = new Set(stored[network] || []);
      const suggestions = holdings.nftCollections.filter((item) => !saved.has(nftCollectionKey(item.contract, item.assetName)));
      for (const item of suggestions) {
        appendSuggestionRow(list, {
          contract: item.contract,
          assetName: item.assetName,
          subtitle: `${tr("{count} owned", { count: item.count })} · ${item.contract}`,
          failureKey: "Unable to add collection",
          onAdd: () => saveNftCollection(item.contract, item.assetName),
        });
      }
    } catch {
      // Discovery is optional; the manual form remains usable without it.
    }
  }

  // Collectibles
  $("btn-go-add-collection").addEventListener("click", () => {
    $("nft-contract-input").value = "";
    $("nft-asset-group").classList.add("hidden");
    $("btn-nft-add-submit").textContent = "Add collection";
    showError("nft-add-error", "");
    showView("view-add-nft");
    void scanHeldNfts();
  });
  $("nft-contract-input").addEventListener("input", () => {
    $("nft-asset-group").classList.add("hidden");
    $("btn-nft-add-submit").textContent = "Add collection";
  });
  $("btn-nft-add-back").addEventListener("click", () => {
    setDashboardTab("nfts");
    showView("view-dashboard");
  });
  $("btn-nft-add-submit").addEventListener("click", async () => {
    showError("nft-add-error", "");
    const val = $("nft-contract-input").value.trim();
    const network = activeNetwork();
    if (!activeAccount()) return;
    if (!adicityMetadata.isValidContractId(val, network)) {
      showError("nft-add-error", "Invalid contract ID");
      return;
    }
    const button = $("btn-nft-add-submit");
    setButtonBusy(button, true);
    let chooseAsset = false;
    try {
      let assetName = "";
      if ($("nft-asset-group").classList.contains("hidden")) {
        const names = await adicityNft.resolveNftAssetNames(val, network);
        if (!names.length) {
          showError("nft-add-error", "No non-fungible token found in this contract");
          return;
        }
        if (names.length > 1) {
          const assetSelect = $("nft-asset-select");
          assetSelect.textContent = "";
          for (const name of names) {
            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            assetSelect.appendChild(option);
          }
          $("nft-asset-group").classList.remove("hidden");
          chooseAsset = true;
          showToast("Select a collectible asset");
          return;
        }
        assetName = names[0];
      } else {
        assetName = $("nft-asset-select").value;
      }
      if (!assetName) {
        showError("nft-add-error", "Select a collectible asset");
        return;
      }
      await saveNftCollection(val, assetName);
    } catch (err) {
      showError("nft-add-error", errorMessage(err) || "Unable to add collection");
    } finally {
      setButtonBusy(button, false);
      if (chooseAsset) button.textContent = "Add selected collection";
    }
  });

  $("btn-nft-collection-back").addEventListener("click", () => {
    setDashboardTab("nfts");
    showView("view-dashboard");
  });
  $("btn-nft-collection-refresh").addEventListener("click", () => void refreshNftCollectionDetail());
  $("btn-nft-collection-remove").addEventListener("click", () => {
    const col = findNftCollection(state.detailNftCollection);
    const network = activeNetwork();
    if (!col) return;
    requireInlineConfirm($("btn-nft-collection-remove"), "Confirm remove", async () => {
      const stored = await loadNftCollectionStore();
      const entries = stored[network] || [];
      stored[network] = entries.filter((entry: any) => {
        const parsed = parseNftCollectionEntry(entry);
        return !(parsed.contract === col.contract && parsed.assetName === col.assetName);
      });
      await storage.setLocal(COLLECTIBLE_COLLECTIONS_KEY, stored);
      await adicityNft.deleteNftCollectionCache(col.contract, col.assetName, network);
      await fetchBalances();
      setDashboardTab("nfts");
      showToast("Collection removed");
      showView("view-dashboard");
    });
  });

  $("btn-nft-detail-back").addEventListener("click", () => {
    if (state.detailNftCollection) {
      renderNftCollectionDetail();
      showView("view-nft-collection");
    } else {
      setDashboardTab("nfts");
      showView("view-dashboard");
    }
  });
  $("btn-nft-refresh").addEventListener("click", () => void refreshNftDetail());
  $("btn-nft-send").addEventListener("click", () => openNftSend());

  $("btn-send-nft-back").addEventListener("click", () => {
    renderNftDetail();
    showView("view-nft-detail");
  });
  $("nft-send-fee-priority").addEventListener("change", () => {
    $("nft-send-custom-fee").classList.toggle("hidden", $("nft-send-fee-priority").value !== "custom");
  });
  $("btn-nft-send-submit").addEventListener("click", async () => {
    showError("nft-send-error", "");
    if (!state.nftSendTarget) return;
    const col = findNftCollection(state.nftSendTarget.collectionKey);
    const item = col ? findNftItem(col, state.nftSendTarget.tokenId) : null;
    const sender = activeAccount();
    if (!col || !item || !sender) {
      showError("nft-send-error", "This collectible is no longer available.");
      return;
    }
    if (item.owner && item.owner !== sender.address) {
      showError("nft-send-error", "This account does not own this collectible");
      return;
    }
    const recipient = $("nft-send-recipient").value.trim();
    if (!adicityBns.parseBnsRecipient(recipient) && !adicityMetadata.isValidPrincipalOrContract(recipient, sender.network)) {
      showError("nft-send-error", "Invalid Stacks recipient address or BNS name");
      return;
    }
    const feePriority = $("nft-send-fee-priority").value as "low" | "standard" | "high" | "custom";
    const customFeeText = $("nft-send-custom-fee").value.trim();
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
      showError("nft-send-error", errorMessage(err) || "Invalid fee");
      return;
    }
    const button = $("btn-nft-send-submit");
    setButtonBusy(button, true);
    try {
      const resolvedRecipient = await adicityBns.resolveRecipient(recipient, sender.network);
      if (!adicityMetadata.isValidPrincipalOrContract(resolvedRecipient.address, sender.network)) {
        throw new Error("BNS name resolves to an unsupported owner address");
      }
      const recipientBns = resolvedRecipient.bns?.fqdn || null;
      const previewAccount = { address: sender.address, publicKey: sender.publicKey, network: sender.network };
      const feePreview = await adicitySend.previewNftTransfer(
        item.contract,
        item.assetName,
        item.tokenId,
        resolvedRecipient.address,
        previewAccount,
        feeOptions
      );
      showSendReview({
        kind: "nft",
        method: "nft",
        assetLabel: adicityBns.isBnsCollection(item.contract, item.assetName)
          ? item.name || item.tokenId
          : `${nftCollectionName(col)} · #${item.tokenId}`,
        amountLabel: "1",
        recipient: resolvedRecipient.address,
        recipientBns,
        contract: item.contract,
        assetName: item.assetName,
        tokenId: item.tokenId,
        accountAddress: sender.address,
        accountName: sender.name,
        network: sender.network,
        feeOptions,
        feeMode: feePriority === "custom" ? "custom" : "priority",
        feePriority,
        feePreview,
        returnView: "view-send-nft",
      });
    } catch (err) {
      showError("nft-send-error", errorMessage(err) || "Unable to review transaction");
    } finally {
      setButtonBusy(button, false);
    }
  });
}
