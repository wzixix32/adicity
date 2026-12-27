import * as adicitySend from "../send";
import { tr } from "../i18n";
import { state } from "./state";
import { rememberAddressBookCandidates } from "./address-book";
import { fetchBalances } from "./dashboard";
import { $ } from "./dom";
import { activeAccount, errorMessage, promptVaultPassword, setButtonBusy, setDashboardTab, showError, showToast, showView } from "./ui";

export function bindSendReviewEvents() {
  $("btn-send-review-back").addEventListener("click", () => {
    const returnView = state.sendReview?.returnView === "view-send-nft" ? "view-send-nft" : "view-send";
    state.sendReview = null;
    showView(returnView);
  });
  $("btn-send-review-confirm").addEventListener("click", async () => {
    showError("send-review-error", "");
    const review = state.sendReview;
    if (!review) return;
    const sender = activeAccount();
    if (!sender || sender.address !== review.accountAddress || sender.network !== review.network) {
      showError("send-review-error", "Account or network changed. Review the transaction again.");
      return;
    }
    const button = $("btn-send-review-confirm");
    const password = await promptVaultPassword();
    if (password === null) return;
    setButtonBusy(button, true);
    try {
      const sendOptions = { ...review.feeOptions, password, address: review.accountAddress, network: review.network };
      let result;
      if (review.method === "stx") {
        result = await adicitySend.sendStx(review.recipient, review.rawAmount, sendOptions);
      } else if (review.method === "sip10") {
        result = await adicitySend.sendSip10(review.contract, review.recipient, review.rawAmount, review.assetName, sendOptions);
      } else {
        result = await adicitySend.sendNft(review.contract, review.assetName, review.tokenId, review.recipient, sendOptions);
      }
      await rememberAddressBookCandidates([{ address: review.recipient, name: review.recipientBns || undefined }]);
      state.sendReview = null;
      showToast(tr("Sent {txid}…", { txid: result.txid.slice(0, 10) }));
      if (review.kind === "nft") {
        await fetchBalances();
        setDashboardTab("nfts");
      } else {
        void fetchBalances();
      }
      showView("view-dashboard");
    } catch (err) {
      showError("send-review-error", errorMessage(err) || "Unable to send transaction");
    } finally {
      setButtonBusy(button, false);
    }
  });
}
