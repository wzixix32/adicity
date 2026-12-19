# Privacy Policy

Last updated: December 19, 2026

This Privacy Policy is provided by the Adicity Wallet project and explains how the Adicity Wallet browser extension for Chromium and Firefox handles information. It does not cover the practices of websites you connect to or of third-party services.

## Local data

- Adicity Wallet stores an encrypted vault containing mnemonic wallets and imported private keys on your device. Your vault password and unencrypted secrets, such as your recovery phrase and private keys, are never sent off your device by Adicity Wallet.
- Your settings, network configuration, address book entries, token and collectible lists, connected-site permissions, metadata and simulation caches, pending nonce records, and unlock expiry are stored in extension storage on your device.
- You do not need to create an account with the developer to use Adicity Wallet. The extension contains no analytics, telemetry, advertising, or tracking code.

## Data sent to blockchain and metadata services

- To query balances, activity, contract interfaces, and token or collectible data, Adicity Wallet sends your active account address, contract identifiers, token or collectible IDs, and related request data to the configured Stacks RPC endpoint. Default RPC endpoints are provided by third parties; you can configure custom RPC endpoints in Settings.
- To prepare and submit transactions, Adicity Wallet sends transaction data, including your active account address, public key, recipients, amounts, fees, and post-conditions, to the configured RPC endpoint. Submitted transactions are broadcast to the Stacks network and are public.
- Token and collectible metadata and images are requested from the configured IPFS or Arweave gateway, the configured or default RPC host, or the `assets.hiro.so` metadata fallback. These requests may include contract identifiers, token or collectible IDs, metadata URIs, and your active account address when required for a balance query.
- Third-party RPC, gateway, metadata, and blockchain services receive standard network request information, such as IP addresses and request headers, and handle it under their own terms and privacy policies. These services are not controlled by Adicity Wallet.

## Data shared with connected sites

- When you connect a site, Adicity Wallet provides the selected account address and public key to that site.
- When you approve a signing or transaction request, the signature or signed transaction is returned to the requesting site and, for transactions, may be broadcast to the Stacks network.
- Connected site origins are stored locally so Adicity Wallet can apply site permissions and show connected sites in Settings.

## Retention and user controls

- You can disconnect sites in Settings. You can remove tokens, collectible collections, address book entries, and cached data from the extension. You can also lock the wallet, configure auto-lock behavior, and remove accounts or wallets by entering the wallet password.
- Uninstalling Adicity Wallet removes locally stored extension data. Data already recorded on a public blockchain cannot be deleted by Adicity Wallet.
- Adicity Wallet does not sell personal data.

## Changes and contact

This policy may be updated; the latest version will be posted on this page. For privacy questions or requests, contact us through the support contact shown on the extension's Firefox Add-ons (AMO) listing. For general, non-sensitive questions, you can also open an issue in the Adicity Wallet GitHub repository.

---

# 隱私政策

最後更新：2026 年 12 月 19 日

本隱私政策由 Adicity 錢包項目提供，說明 Adicity 錢包瀏覽器擴展程序（適用於 Chromium 與 Firefox）如何處理信息。本政策不涵蓋您連接的網站或第三方服務的處理方式。

## 本地數據

- Adicity 錢包會在您的設備上存儲加密保險庫，內含助記詞錢包與導入的私鑰。您的保險庫密碼與助記詞、私鑰等未加密的敏感信息，不會由 Adicity 錢包發送到您的設備之外。
- 您的設置、網絡配置、地址簿項目、代幣與數字藏品列表、已連接網站權限、元數據與模擬緩存、待處理 nonce 記錄及解鎖到期時間，會存儲在設備上的擴展程序存儲空間中。
- 使用 Adicity 錢包不需要向開發者註冊賬戶。本擴展程序不含分析、遙測、廣告或追蹤代碼。

## 發送給區塊鏈與元數據服務的數據

- 為了查詢餘額、活動、合約界面及代幣或數字藏品數據，Adicity 錢包會將您的當前賬戶地址、合約 ID、代幣或數字藏品 ID 及相關請求數據，發送給已設置的 Stacks RPC 端點。默認 RPC 端點由第三方提供；您可在設置中自定義 RPC 端點。
- 為了準備並提交交易，Adicity 錢包會將交易數據（包括您的當前賬戶地址、公鑰、收款對象、金額、網絡費及後置條件）發送給已設置的 RPC 端點。提交的交易會廣播到 Stacks 網絡，並成為公開數據。
- Adicity 錢包會向已設置的 IPFS 或 Arweave 網關、已設置或默認的 RPC 主機，或 `assets.hiro.so` 元數據備援來源請求代幣與數字藏品的元數據及圖片。查詢餘額時，這些請求可能包含合約 ID、代幣或數字藏品 ID、元數據 URI 及您的當前賬戶地址。
- 第三方 RPC、網關、元數據及區塊鏈服務會收到標準網絡請求信息，例如 IP 地址與請求頭，並依照其各自的條款與隱私政策處理。這些服務不受 Adicity 錢包控制。

## 與已連接網站分享的數據

- 當您連接網站時，Adicity 錢包會向該網站提供所選賬戶地址與公鑰。
- 當您批准簽名或交易請求時，簽名或已簽名交易會返回給提出請求的網站；交易還可能被廣播到 Stacks 網絡。
- 已連接網站的來源（origin）會存儲在本地，以便 Adicity 錢包應用網站權限，並在設置中顯示已連接網站。

## 數據保留與用戶控制

- 您可在設置中斷開網站連接，也可從擴展程序中移除代幣、藏品系列、地址簿項目與緩存數據。您還可以鎖定錢包、設置自動鎖定行為，並通過輸入錢包密碼移除賬戶或錢包。
- 卸載 Adicity 錢包後，本地存儲的擴展程序數據會被瀏覽器清除。已記錄在公開區塊鏈上的數據無法由 Adicity 錢包刪除。
- Adicity 錢包不會出售個人信息。

## 變更與聯繫方式

本政策可能會更新；最新版本會發布在本頁面。如您有隱私相關問題或請求，請通過本擴展程序在 Firefox 附加組件商店（AMO）頁面上公布的支持聯繫方式與我們聯繫。對於一般性且不涉及敏感信息的問題，您也可以在 Adicity 錢包 GitHub 倉庫提交 issue。
