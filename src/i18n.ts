export type Language = "zh" | "en";

export const LANGUAGE_KEY = "adicity.lang";

// Keys are the English UI strings. The Chinese copy uses Traditional Chinese.
const ZH: Record<string, string> = {
  // App / unlock / language
  "Adicity Wallet": "Adicity 錢包",
  "Adicity approval": "Adicity 批准",
  "Generate": "生成",
  "Create or Import": "創建或導入",
  "Add Wallet": "添加錢包",
  "Import Account": "導入賬戶",
  "Unlock Wallet": "解鎖錢包",
  "Recovery Phrase": "助記詞",
  "Private Key": "私鑰",
  "Compressed keys (66-character hex ending in 01 or compressed WIF) derive a different address from uncompressed keys; the key form is preserved.": "壓縮私鑰（以 01 結尾的 66 位十六進制或壓縮 WIF）與未壓縮私鑰會派生不同地址；私鑰形式會被保留。",
  "Password": "密碼",
  "Enter password": "輸入密碼",
  "Password (min. 64 bits, UTF-8)": "密碼（UTF-8 編碼至少 64 bits）",
  "Create Wallet & Unlock": "創建錢包並解鎖",
  "Wallet Name": "錢包名稱",
  "Account Name": "賬戶名稱",
  "Wallet Network": "錢包網絡",
  "Confirm Password": "確認密碼",
  "I have safely backed up this recovery phrase": "我已安全備份此助記詞",
  "Set Up Wallet": "設置錢包",
  "Set Up Account": "設置賬戶",
  "Import Account & Unlock": "導入賬戶並解鎖",
  "Private Key Accounts": "私鑰賬戶",
  "No accounts in this wallet": "此錢包沒有賬戶",
  "Derive a new account to use this wallet.": "派生一個新賬戶以使用此錢包。",
  "No accounts yet": "暫無賬戶",
  "Derive an account to get started.": "派生賬戶後即可使用。",
  "Derive Account": "派生賬戶",
  "Derive": "派生",
  "+ Derive": "+ 派生",
  "Wallet created": "錢包已創建",
  "Wallet imported": "錢包已導入",
  "Wallet renamed": "錢包已重命名",
  "Wallet removed": "錢包已移除",
  "Wallet is locked": "錢包已鎖定",
  "Account derived": "賬戶已派生",
  "Account imported": "賬戶已導入",
  "Account renamed": "賬戶已重命名",
  "Account removed": "賬戶已移除",
  "Account Index": "賬戶索引",
  "Address Index": "地址索引",
  "Change Index": "找零索引",
  "Derivation Path": "派生路徑",
  "Invalid path": "無效的路徑",
  "Account index must be a non-negative integer": "賬戶索引必須是非負整數",
  "Address index must be a non-negative integer": "地址索引必須是非負整數",
  "Change index must be 0 or 1": "找零索引必須是 0 或 1",
  "Enter a recovery phrase": "輸入助記詞",
  "Enter a private key": "輸入私鑰",
  "Please confirm you backed up your recovery phrase": "請確認你已備份助記詞",
  "Passwords do not match": "兩次輸入的密碼不一致",
  "Password updated": "密碼已更新",
  "Failed to update password": "更新密碼失敗",
  "Phrase copied": "助記詞已複製",
  "Copied to clipboard": "已複製到剪貼板",
  "Copy unavailable": "無法複製",
  "Wallet not found": "未找到錢包",
  "Incorrect password": "密碼錯誤",
  "Show": "顯示",
  "Hide": "隱藏",
  "Toggle password visibility": "切換密碼可見性",
  "Back": "返回",
  "Lock Wallet": "鎖定錢包",
  "Switch account or wallet": "切換賬戶或錢包",
  "Switch network": "切換網絡",
  "Switch network?": "切換網絡？",
  "Dashboard tabs": "儀表板標籤頁",
  "Dashboard": "儀表板",
  "This account uses {network}. Switching will change the active network.": "此賬戶使用 {network}。切換後將更改當前網絡。",
  "Switch": "切換",
  "Account Avatar": "賬戶頭像",
  "Adicity Logo": "Adicity 標誌",
  "Confirm password to reveal": "輸入密碼以顯示",
  "Reveal": "顯示",
  "Reveal Wallet Recovery Phrase": "顯示錢包助記詞",
  "Reveal Account Private Key": "顯示賬戶私鑰",
  "Current password": "當前密碼",
  "New password (min. 64 bits, UTF-8)": "新密碼（UTF-8 編碼至少 64 bits）",
  "Update Password": "更新密碼",
  "Language": "語言",

  // Navigation / dashboard / assets
  "Wallets": "錢包",
  "Tokens": "代幣",
  "Activity": "活動",
  "Mainnet": "主網",
  "Testnet": "測試網",
  "Accounts": "賬戶",
  "Wallets & Accounts": "錢包與賬戶",
  "Accounts in {wallet}": "錢包 {wallet} 的賬戶",
  "Address Book": "地址簿",
  "Saved Addresses": "已保存的地址",
  "Name": "名稱",
  "Symbol": "符號",
  "Address": "地址",
  "Add Address": "添加地址",
  "Edit address": "編輯地址",
  "Delete address": "刪除地址",
  "Address added": "地址已添加",
  "Address saved": "地址已保存",
  "Address removed": "地址已移除",
  "Address copied": "地址已複製",
  "No saved addresses": "暫無已保存的地址",
  "Select address": "選擇地址",
  "Save": "保存",
  "Cancel": "取消",
  "Confirm": "確認",
  "Rename": "重命名",
  "Rename Wallet": "重命名錢包",
  "Rename wallet": "重命名錢包",
  "Rename Account": "重命名賬戶",
  "Rename account": "重命名賬戶",
  "Remove wallet": "移除錢包",
  "Remove account": "移除賬戶",
  "Remove": "移除",
  "Confirm Remove": "確認移除",
  "Unable to rename": "無法重命名",
  "Unable to remove wallet": "無法移除錢包",
  "Unable to remove account": "無法移除賬戶",
  "Unable to switch account": "無法切換賬戶",
  "Unable to switch wallet": "無法切換錢包",
  "Unable to switch network": "無法切換網絡",
  "Unable to complete action": "無法完成操作",
  "Unable to add token": "無法添加代幣",
  "Unable to add collection": "無法添加藏品系列",
  "Unable to save address": "無法保存地址",
  "Unable to save RPC": "無法保存 RPC",
  "Unable to clear contract cache": "無法清空合約緩存",
  "Unable to disconnect site": "無法斷開網站連接",
  "Unable to send transaction": "無法發送交易",
  "Unable to send collectible": "無法發送數字藏品",
  "Unable to load activity": "無法加載活動",
  "Load more": "加載更多",
  "Unable to load more activity": "無法加載更多活動",
  "Unable to load holdings": "無法加載持倉",
  "Unable to load collectibles": "無法加載數字藏品",
  "Unable to load collections": "無法加載藏品系列",
  "Unable to load token balances": "無法加載代幣餘額",
  "Unable to load tokens": "無法加載代幣",
  "Unable to refresh metadata.": "無法刷新元數據。",
  "Unable to refresh balance.": "無法刷新餘額。",
  "Unable to build transaction preview": "無法生成交易預覽",
  "Unable to estimate the network fee.": "無法估算網絡費。",
  "Unable to determine site origin": "無法確定網站來源",
  "Unavailable": "無法取得",
  "Empty": "空",
  "Pending": "待處理",
  "pending": "待處理",
  "success": "成功",
  "failed": "失敗",
  "Enter a name": "輸入名稱",
  "Wallet name cannot be empty": "錢包名稱不能為空",
  "Account name cannot be empty": "賬戶名稱不能為空",
  "Invalid BIP-39 recovery phrase": "無效的 BIP-39 助記詞",
  "Invalid Stacks private key": "無效的 Stacks 私鑰",
  "Invalid Stacks address": "無效的 Stacks 地址",
  "Address not found": "未找到地址",
  "Address already exists": "地址已存在",
  "Invalid contract format": "無效的合約格式",
  "Invalid owner address": "無效的持有人地址",
  "Invalid token amount": "無效的代幣數量",
  "Fee must be greater than zero": "費用必須大於零",
  "Invalid post-condition": "無效的後置條件",
  "Invalid post-condition hex": "無效的後置條件十六進制",
  "Unable to decode post-condition": "無法解碼後置條件",
  "Unable to read token balance": "無法讀取代幣餘額",
  "Invalid collectible token id": "無效的數字藏品代幣 ID",
  "Invalid collectible asset id": "無效的數字藏品資產 ID",
  "Collectible asset id must be a uint": "數字藏品資產 ID 必須是 uint",
  "Collectible asset name is missing": "缺少數字藏品資產名稱",
  "No fee estimate returned": "未返回費用預估",
  "No fungible token found in contract": "此合約中未找到同質化代幣",
  "Wallet is not initialized": "錢包尚未初始化",
  "Missing encrypted private key": "缺少加密私鑰",
  "Purpose must be 44'": "Purpose 必須是 44'",
  "Coin type must be 5757'": "Coin 類型必須是 5757'",
  "Unable to derive account": "無法派生賬戶",
  "Corrupted encoded data": "編碼數據已損壞",
  "Use m/44'/5757'/account'/change/index": "請使用 m/44'/5757'/account'/change/index",
  "Invalid contract name": "無效的合約名稱",
  "Insufficient token balance.": "代幣餘額不足。",
  "Insufficient STX for amount and fee.": "STX 不足以支付數量和費用。",
  "Insufficient STX for the network fee.": "STX 不足以支付網絡費。",
  "No active account": "未找到當前賬戶",
  "No tokens": "暫無代幣",
  "No collectibles": "暫無數字藏品",
  "No collectibles owned": "未持有數字藏品",
  "No recent transactions": "暫無近期交易",
  "No connected sites": "暫無已連接網站",
  "Add a collection to view its collectibles.": "添加一個藏品系列以查看其數字藏品。",
  "Collectibles held by this account in this collection will appear here.": "此賬戶在該藏品系列中持有的數字藏品將顯示在這裡。",
  "Fetching owned collectibles.": "正在獲取持有的數字藏品。",
  "Loading…": "加載中…",
  "Loading tokens…": "正在加載代幣…",
  "Loading collections…": "正在加載藏品系列…",
  "Loading collectibles…": "正在加載數字藏品…",
  "Loading activity…": "正在加載活動…",
  "Loading request…": "正在加載請求…",
  "Simulating execution…": "正在模擬執行…",
  "Simulate execution": "模擬執行",
  "Transaction": "交易",
  "Unsupported transaction": "不支持的事務",
  "Coinbase": "區塊獎勵",
  "Contract call": "合約調用",
  "Contract deploy": "合約部署",
  "Contract deployment": "合約部署",
  "Sent STX": "已發送 STX",
  "Received STX": "已接收 STX",
  "Sent Collectible": "已發送數字藏品",
  "Received Collectible": "已接收數字藏品",
  "External": "外部",
  "Media": "媒體",
  "Token Metadata": "代幣元數據",
  "Token URI": "代幣 URI",
  "Collection URI": "藏品系列 URI",
  "Description": "描述",
  "Token ID": "代幣 ID",
  "Token added": "代幣已添加",
  "Token removed": "代幣已移除",
  "Collection": "藏品系列",
  "Collection added": "藏品系列已添加",
  "Collection removed": "藏品系列已移除",
  "Add Collection": "添加藏品系列",
  "Add Token": "添加代幣",
  "Remove Token": "移除代幣",
  "Remove Collection": "移除藏品系列",
  "Add SIP-010 Token": "添加 SIP-010 代幣",
  "Add SIP-009 Collection": "添加 SIP-009 藏品系列",
  "Contract Identifier": "合約標識",
  "Format: <principal>.<contract-name>": "格式：<principal>.<contract-name>",
  "Balance": "餘額",
  "Decimals": "小數位",
  "STX Balance": "STX 餘額",
  "Send": "發送",
  "Send Collectible": "發送數字藏品",
  "+ Add Token": "+ 添加代幣",
  "+ Add Collection": "+ 添加藏品系列",
  "Receive": "接收",
  "Send Asset": "發送資產",
  "Receive Assets": "接收資產",
  "Review": "檢查",
  "Review send": "檢查發送",
  "Confirm & Send": "確認並發送",
  "Unable to review transaction": "無法檢查交易",
  "Account or network changed. Review the transaction again.": "賬戶或網絡已更改，請重新檢查交易。",
  "Recipient Stacks Address": "Stacks 接收地址",
  "Amount": "數量",
  "Memo": "備註",
  "Fee in STX": "STX 網絡費",
  "Custom": "自定義",
  "Low": "低",
  "Standard": "標準",
  "High": "高",
  "Network Fee": "網絡費",
  "Network fee": "網絡費",
  "Sponsor fee": "贊助手續費",
  "Estimated": "預估",
  "Provided by site": "由網站提供",
  "Max:": "最大：",
  "Copy": "複製",
  "Copy Address": "複製地址",
  "Address QR code": "地址二維碼",
  "Refresh": "刷新",
  "Refresh Metadata": "刷新元數據",
  "Refresh Collection": "刷新藏品系列",
  "Add Selected Asset": "添加所選資產",
  "Add Selected Collection": "添加所選藏品系列",
  "Select a fungible asset": "選擇同質化代幣",
  "Select a collectible asset": "選擇數字藏品",
  "No fungible token found in this contract": "此合約中未找到同質化代幣",
  "No non-fungible token found in this contract": "此合約中未找到非同質化代幣",
  "Invalid contract ID": "無效的合約 ID",
  "Invalid fee": "無效的費用",
  "Invalid Stacks recipient address": "無效的 Stacks 接收地址",
  "Selected token not found": "未找到所選代幣",
  "This account does not own this collectible": "此賬戶未持有該數字藏品",
  "This collectible is no longer available.": "該數字藏品已不再提供。",
  "Enter a valid positive amount": "輸入有效的正數數量",
  "Enter a valid custom fee in STX": "輸入有效的 STX 自定義費用",
  "Custom fee must be greater than zero": "自定義費用必須大於零",
  "Custom fee supports up to 6 decimal places": "自定義費用最多支持 6 位小數",
  "Attributes": "屬性",
  "Trait": "屬性",
  "Owner": "持有人",
  "Collectible Details": "數字藏品詳情",
  "Collectible Asset": "數字藏品資產",
  "Collectibles": "數字藏品",
  "Owned": "持有",
  "Owned Collectibles": "持有的數字藏品",
  "Total": "合計",
  "STX (Stacks)": "STX (Stacks)",
  "New password must be at least {n} bits when encoded as UTF-8": "新密碼以 UTF-8 編碼至少需要 {n} bits",
  "Password must be at least {n} bits when encoded as UTF-8": "密碼以 UTF-8 編碼至少需要 {n} bits",
  "Auto-lock set to {n} min": "自動鎖定已設為 {n} 分鐘",
  "Sent {txid}…": "已發送 {txid}…",
  "{count} owned": "持有 {count} 項",
  "Confirmed activity on {network} will appear here.": "已確認的 {network} 活動將顯示在這裡。",
  "Wallet · {network} · {count} account(s)": "錢包 · {network} · {count} 個賬戶",
  "To {address}": "至 {address}",
  "From {address}": "來自 {address}",
  "Sent {label}": "已發送 {label}",
  "Received {label}": "已接收 {label}",
  "Activity HTTP {status}": "活動請求失敗：HTTP {status}",
  "current wallet": "當前錢包",

  // Settings
  "Settings": "設置",
  "General": "通用",
  "Theme": "主題",
  "Dark": "深色",
  "Light": "淺色",
  "Security": "安全",
  "Advanced": "高級",
  "Auto-Lock Timer": "自動鎖定時間",
  "Lock wallet after inactivity": "無操作後鎖定錢包",
  "RPC": "RPC",
  "Gateways": "網關",
  "IPFS Gateway": "IPFS 網關",
  "Arweave Gateway": "Arweave 網關",
  "Gateways saved": "網關已保存",
  "Unable to save gateways": "無法保存網關",
  "IPFS gateway must be a valid HTTPS URL": "IPFS 網關必須是有效的 HTTPS URL",
  "Arweave gateway must be a valid HTTPS URL": "Arweave 網關必須是有效的 HTTPS URL",
  "Contract cache": "合約緩存",
  "Clear contract cache": "清空合約緩存",
  "Clear": "清空",
  "Manage": "管理",
  "Connected sites": "已連接網站",
  "RPC saved": "RPC 已保存",
  "Contract cache cleared": "合約緩存已清空",
  "Metadata cache": "元數據緩存",
  "Clear metadata cache": "清空元數據緩存",
  "Metadata cache cleared": "元數據緩存已清空",
  "Unable to clear metadata cache": "無法清空元數據緩存",
  "Image cache": "圖片緩存",
  "Clear image cache": "清空圖片緩存",
  "Size:": "大小：",
  "Image cache cleared": "圖片緩存已清空",
  "Unable to clear image cache": "無法清空圖片緩存",
  "Site disconnected": "網站已斷開連接",
  "Disconnect": "斷開連接",
  "5 min": "5 分鐘",
  "15 min": "15 分鐘",
  "30 min": "30 分鐘",

  // Approval / preview labels
  "Approve request": "批准請求",
  "Connect site": "連接網站",
  "Site": "網站",
  "Wallet": "錢包",
  "Network": "網絡",
  "Account": "賬戶",
  "Method": "方法",
  "Contract": "合約",
  "Function": "函數",
  "Arguments": "參數",
  "Post-conditions": "後置條件",
  "Execution cost": "執行成本",
  "Result": "結果",
  "Events": "事件",
  "Type": "類型",
  "Nonce": "Nonce",
  "Nonce must be a non-negative integer": "Nonce 必須是非負整數",
  "Recipient": "接收地址",
  "Asset": "資產",
  "Collectible": "數字藏品",
  "Contract Name": "合約名稱",
  "Code Size": "代碼大小",
  "Contract code": "合約代碼",
  "Clarity version": "Clarity 版本",
  "Domain": "域",
  "Message": "消息",
  "Hash": "哈希",
  "STX after": "交易後 STX",
  "None": "無",
  "No accounts are available in this wallet.": "此錢包中沒有可用賬戶。",
  "Approve": "批准",
  "Reject": "拒絕",
  "Connect": "連接",
  "Unlock": "解鎖",
  "Close": "關閉",
  "Raw request": "原始請求",
  "Unable to load request": "無法加載請求",
  "Approval request not found or expired": "批准請求不存在或已過期",
  "Approval timed out": "批准超時",
  "Preview is not available for this request": "此請求無法預覽",
  "Structured message and domain are required": "需要結構化消息和域",
  "Unknown message": "未知消息",
  "User rejected the request": "用戶已拒絕請求",
  "Password is required": "需要密碼",
  "Post-condition check failure": "後置條件檢查失敗",
  "Missing approval id": "缺少批准請求 ID",
  "Missing approval preview": "缺少批准預覽",
  "Preview is required before approval.": "批准前需要預覽。",
  "Preview expired. Refresh the request and try again.": "預覽已過期，請刷新請求後再試。",
  "Network fee is unavailable. Refresh the preview and try again.": "無法取得網絡費，請刷新預覽後再試。",
  "Custom fee (STX)": "自定義費用（STX）",
  "Execution simulation timed out.": "執行模擬超時。",
  "Transaction would revert.": "交易將回滾。",
  "Execution simulation failed: {error}": "執行模擬失敗：{error}",
  "Execution simulation unavailable: {error}": "無法執行模擬：{error}",
  "worker error": "Worker 錯誤",
  "Mode: Allow": "模式：允許",
  "Mode: Deny": "模式：拒絕",
  "Allow": "允許",
  "Deny": "拒絕",
  "Transfer STX": "轉賬 STX",
  "Transfer token": "轉賬代幣",
  "Transfer collectible": "轉移數字藏品",
  "Call contract": "調用合約",
  "Deploy contract": "部署合約",
  "Sign message": "簽名消息",
  "Sign structured message": "簽名結構化消息",
  "Sign transaction": "簽名交易",
  "Sign hash": "簽名哈希",
  "Blind signing: this signature can authorize transactions or messages you have not reviewed.": "盲簽：此簽名可能授權你尚未檢查的交易或消息。",
  "STX transfer": "STX 轉賬",
  "Post-condition mode allows the contract to move any of your assets.": "後置條件模式允許合約轉走你的任何資產。",
  "Post-condition mode allows asset transfers between principals other than the originator.": "後置條件模式允許資產在 originator 以外的參與者之間轉移。",
  "Post-condition mode must be allow, deny, or originator": "後置條件模式必須是 allow、deny 或 originator",
  "Unsupported transaction type. Review the raw request before signing.": "不支持的事務類型。簽名前請檢查原始請求。",
  "Contract execution is not simulated.": "未模擬合約執行。",
  "Requested network does not match the active account": "請求的網絡與當前賬戶不匹配",
  "Transaction network does not match the active account": "交易網絡與當前賬戶不匹配",
  "Invalid SIP-010 asset identifier": "無效的 SIP-010 資產標識",
  "Invalid SIP-009 asset identifier": "無效的 SIP-009 資產標識",
  "Invalid request parameters": "無效的請求參數",
  "Invalid network": "無效的網絡",
  "Invalid amount": "無效的金額",
  "Invalid memo": "無效的備註",
  "Invalid fee priority": "無效的費用優先級",
  "Invalid function name": "無效的函數名稱",
  "Invalid function arguments": "無效的函數參數",
  "Invalid message": "無效的消息",
  "Invalid contract identifier": "無效的合約標識",
  "Contract name and code are required": "合約名稱和代碼為必填項",
  "Hash must be 32 bytes of hexadecimal": "哈希必須是 32 字節的十六進制",
  "Missing transaction": "缺少交易",
  "Unsupported simulation request": "不支持的模擬請求",
  "Unsupported transaction simulation method: {method}": "不支持的事務模擬方法：{method}",
  "Unsupported method: {method}": "不支持的方法：{method}",
  "Add or import": "添加或導入",
  "Add token": "添加代幣",
  "Add collection": "添加藏品系列",
  "Add": "添加",
  "Token metadata": "代幣元數據",
  "Token details": "代幣詳情",
  "Metadata": "元數據",
  "Identifiers": "標識",
  "Address book": "地址簿",
  "Recipient address": "接收地址",
  "Copy address": "複製地址",
  "Contract identifier": "合約標識",
  "Refresh metadata": "刷新元數據",
  "Remove token": "移除代幣",
  "Collectible asset": "數字藏品資產",
  "Owned collectibles": "持有的數字藏品",
  "Refresh collection": "刷新藏品系列",
  "Remove collection": "移除藏品系列",
  "Collectible details": "數字藏品詳情",
  "Send collectible": "發送數字藏品",
  "Confirm and send": "確認並發送",
  "Wallets and accounts": "錢包與賬戶",
  "Private key accounts": "私鑰賬戶",
  "Add wallet": "添加錢包",
  "Import account": "導入賬戶",
  "Unlock wallet": "解鎖錢包",
  "Derive account": "派生賬戶",
  "Recovery phrase": "助記詞",
  "Private key": "私鑰",
  "Wallet name": "錢包名稱",
  "Wallet network": "錢包網絡",
  "Confirm password": "確認密碼",
  "Account index": "賬戶索引",
  "Change index": "找零索引",
  "Address index": "地址索引",
  "Account name": "賬戶名稱",
  "Saved addresses": "已保存的地址",
  "Add address": "添加地址",
  "Auto-lock timer": "自動鎖定時間",
  "IPFS gateway": "IPFS 網關",
  "Arweave gateway": "Arweave 網關",
  "Reveal wallet recovery phrase": "顯示錢包助記詞",
  "Derivation path": "派生路徑",
  "Reveal account private key": "顯示賬戶私鑰",
  "Change password": "修改密碼",
  "Update password": "更新密碼",
  "STX balance": "STX 餘額",
  "Create wallet and unlock": "創建錢包並解鎖",
  "Import account and unlock": "導入賬戶並解鎖",
  "Confirm remove": "確認移除",
  "Add selected asset": "添加所選資產",
  "Add selected collection": "添加所選藏品系列",
  "Set up wallet": "設置錢包",
  "Set up account": "設置賬戶",
  "Sent collectible": "已發送數字藏品",
  "Received collectible": "已接收數字藏品",
  "Collection details": "藏品系列詳情",
  "Recipient address or BNS name": "收款地址或 BNS 名稱",
  "Address or BNS name": "地址或 BNS 名稱",
  "SIP-018 signer": "SIP-018 簽名器",
  "Open": "打開",
  "Domain name": "域名稱",
  "Domain version": "域版本",
  "Extra fields": "額外字段",
  "Signature": "簽名",
  "Public key": "公鑰",
  "Copy signature": "複製簽名",
  "Copy public key": "複製公鑰",
  "Sign": "簽署",
  "Resolving BNS name…": "正在解析 BNS 名稱…",
  "{name} resolves to {address}": "{name} 解析為 {address}",
  "Unable to resolve BNS name": "無法解析 BNS 名稱",
  "Signature copied": "已複製簽名",
  "Public key copied": "已複製公鑰",
  "Unable to sign": "無法簽署",
  "Invalid Stacks recipient address or BNS name": "無效的 Stacks 收款地址或 BNS 名稱",
  "BNS: {names}": "BNS：{names}",
  "Chain ID: {chainId}": "鏈 ID：{chainId}",
  // Backup & restore
  "Backup & restore": "備份與還原",
  "Export": "匯出",
  "Import": "導入",
  "Export backup": "匯出備份",
  "Choose backup file": "選擇備份檔案",
  "Restore from backup": "從備份還原",
  "Restore from backup?": "要從備份還原嗎？",
  "Encrypted vault backup": "加密錢包備份",
  "Downloads an encrypted copy of all wallets and accounts. The vault password is not included and is required to restore it.": "下載包含所有錢包與賬戶的加密副本。備份不包含密碼，還原時需要輸入密碼。",
  "Also include": "同時包含",
  "Tokens and collectibles": "代幣與數字藏品",
  "Included app data is stored as plain text in the backup file. Connected sites, caches, and pending requests are not included.": "所選的應用資料會以明文存入備份檔案。已連接網站、緩存與待處理請求不會包含在內。",
  "Choose an Adicity backup file, then enter the vault password that encrypted it.": "選擇 Adicity 備份檔案，然後輸入加密該備份的密碼。",
  "Backup password": "備份密碼",
  "Restore vault": "還原錢包",
  "Replace vault": "取代目前錢包",
  "This will replace your current vault.": "這會取代目前的錢包資料。",
  "Encrypted vault": "加密錢包資料",
  "Backup created {date}. Includes: {items}.": "備份建立於 {date}。包含：{items}。",
  "Backup exported": "備份已匯出",
  "Backup restored": "備份已還原",
  "Unable to export backup": "無法匯出備份",
  "Unable to import backup": "無法導入備份",
  "Invalid backup file": "無效的備份檔案",
  "Backup file is too large": "備份檔案過大",
  "Not an Adicity backup file": "這不是 Adicity 備份檔案",
  "Unsupported backup format version": "不支援的備份格式版本",
  "Unsupported vault version in backup": "備份中的錢包資料版本不受支援",
  "Invalid backup metadata": "備份資訊無效",
  "Backup file is corrupted or was modified": "備份檔案已損壞或被修改",
  "Invalid app data in backup": "備份中的應用資料無效",
  "Unsupported app data in backup": "備份包含不支援的應用資料",
  "Invalid settings in backup": "備份中的設置無效",
  "Invalid address book in backup": "備份中的地址簿無效",
  "Invalid assets in backup": "備份中的資產清單無效",
  "Invalid vault data in backup": "備份中的錢包資料無效",
  "Invalid vault backup": "備份中的錢包資料無效",
  "A vault already exists": "已有錢包資料存在",
  "Unsupported vault format": "不支援的錢包資料格式",
  "Vault data is corrupted": "錢包資料已損壞",
};

const ZH_PATTERNS: Array<[RegExp, string]> = [
  [/^Account (\d+\/\d+\/\d+)$/, "賬戶 $1"],
  [/^Wallet (\d+)$/, "錢包 $1"],
  [/^Imported (\d+)$/, "導入賬戶 $1"],
  [/^Password must be at least (\d+) bits when encoded as UTF-8$/, "密碼以 UTF-8 編碼至少需要 $1 bits"],
  [/^Name must be (\d+) characters or fewer$/, "名稱不得超過 $1 個字符"],
  [/^Runtime ([\d,]+) · Read ([\d,]+) B · Write ([\d,]+) B$/, "運行時 $1 · 讀取 $2 B · 寫入 $3 B"],
  [/^(\d+) bytes$/, "$1 字節"],
  [/^(\d+) \(raw units\)$/, "$1（原始單位）"],
  [/^(.*) sends exactly (.*)$/, "$1 恰好發送 $2"],
  [/^(.*) sends at most (.*)$/, "$1 最多發送 $2"],
  [/^(.*) sends less than (.*)$/, "$1 發送少於 $2"],
  [/^(.*) does not send (.*)$/, "$1 不發送 $2"],
  [/^(.*) sends (.*)$/, "$1 發送 $2"],
];

const SKIP_SELECTOR = ["script", "style", "noscript", "textarea", "pre", "code", ".lang", ".mnemonic-reveal", ".address-full", ".token-name", ".token-amt", ".connected-site-origin", ".detail-token-name", ".detail-token-symbol", ".detail-token-contract", ".detail-token-asset", ".detail-token-uri", ".nft-detail-name", ".nft-detail-description", ".nft-detail-owner", ".nft-detail-contract", ".nft-detail-asset", ".nft-detail-uri", ".nft-collection-name", ".nft-collection-contract", ".nft-send-preview-name", ".nft-send-preview-collection", "#dash-account-name", "#dash-wallet-name", "#receive-account-name", "#receive-wallet-name", "#add-account-path", ".account-name", ".suggestion-row"].join(",");

function readStoredLanguage(): Language | null {
  try {
    const value = localStorage.getItem(LANGUAGE_KEY);
    return value === "zh" || value === "en" ? value : null;
  } catch {
    return null;
  }
}

function browserLanguage(): Language {
  try {
    return (navigator.language || "").toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {
    return "en";
  }
}

let language: Language = readStoredLanguage() ?? browserLanguage();

export function getStoredLanguage(): Language | null {
  return readStoredLanguage();
}

export function currentLanguage(): Language {
  return language;
}

export function setLanguage(value: Language): void {
  language = value;
  try {
    localStorage.setItem(LANGUAGE_KEY, value);
  } catch {
    // The extension UI still switches for this page even if storage is unavailable.
  }
}

function interpolate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ""));
}

export function tr(key: string, vars: Record<string, unknown> = {}): string {
  const template = language === "zh" ? (ZH[key] ?? key) : key;
  return interpolate(template, vars);
}

export function displayName(name: string): string {
  if (language !== "zh") return name;
  return name
    .replace(/^Account (\d+\/\d+\/\d+)$/, "賬戶 $1")
    .replace(/^Wallet (\d+)$/, "錢包 $1")
    .replace(/^Imported (\d+)$/, "導入賬戶 $1");
}

function translateText(value: string): string {
  if (language !== "zh" || !value.trim()) return value;
  const trimmed = value.trim();
  let translated = ZH[trimmed];
  if (!translated) {
    for (const [pattern, replacement] of ZH_PATTERNS) {
      if (!pattern.test(trimmed)) continue;
      translated = trimmed.replace(pattern, replacement);
      break;
    }
  }
  if (!translated || translated === trimmed) return value;
  const start = value.indexOf(trimmed);
  return value.slice(0, start) + translated + value.slice(start + trimmed.length);
}

function translateAttribute(element: Element, name: string): void {
  const value = element.getAttribute(name);
  if (!value) return;
  const translated = translateText(value);
  if (translated !== value) element.setAttribute(name, translated);
}

function translateAttributes(element: Element): void {
  for (const name of ["title", "placeholder", "aria-label", "alt"]) translateAttribute(element, name);
}

function translateElement(element: Element): void {
  if (!element.closest(SKIP_SELECTOR)) translateAttributes(element);
  for (const child of element.querySelectorAll("*")) {
    if (!child.closest(SKIP_SELECTOR)) translateAttributes(child);
  }
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) translateTextNode(node as Text);
}

function translateTextNode(node: Text): void {
  if (language !== "zh" || !node.nodeValue || node.nodeValue.length > 2000) return;
  const parent = node.parentElement;
  if (parent?.closest(SKIP_SELECTOR)) return;
  const next = translateText(node.nodeValue);
  if (next !== node.nodeValue) node.nodeValue = next;
}

let translating = false;
function translateTree(root: Node): void {
  if (language !== "zh" || translating) return;
  translating = true;
  try {
    if (root.nodeType === Node.TEXT_NODE) {
      translateTextNode(root as Text);
    } else if (root.nodeType === Node.ELEMENT_NODE) {
      const element = root as Element;
      translateElement(element);
    }
  } finally {
    translating = false;
  }
}

let observer: MutationObserver | null = null;

export function startDomTranslations(): void {
  document.documentElement.lang = language === "zh" ? "zh-Hant" : "en";
  window.addEventListener("storage", (event) => {
    if (event.key === LANGUAGE_KEY) location.reload();
  });
  if (language !== "zh") return;
  document.title = translateText(document.title);
  translateTree(document.body);
  if (observer) return;
  observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "childList") {
        for (const node of record.addedNodes) translateTree(node);
      } else if (record.type === "characterData") {
        translateTextNode(record.target as Text);
      } else if (record.type === "attributes" && record.attributeName) {
        if (!(record.target as Element).closest(SKIP_SELECTOR)) translateAttribute(record.target as Element, record.attributeName);
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["title", "placeholder", "aria-label", "alt"],
  });
}

export function markLanguageButtons(selected: Language | null = getStoredLanguage()): void {
  document.querySelectorAll<HTMLButtonElement>("[data-set-lang]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.setLang === selected));
  });
}

let languageClicksBound = false;
export function bindLanguageSwitch(): void {
  if (languageClicksBound) return;
  languageClicksBound = true;
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-set-lang]") : null;
    if (!target) return;
    const value = target.dataset.setLang;
    if (value !== "zh" && value !== "en") return;
    setLanguage(value);
    if (document.getElementById("view-settings")?.classList.contains("active")) {
      history.replaceState(null, "", `${location.pathname}${location.search}#settings`);
    }
    location.reload();
  });
}
