# piweb

[English](./README.md) | [简体中文](./README.zh-CN.md) | 繁體中文 | [日本語](./README.ja.md) | [Русский](./README.ru.md)

[![npm version](https://img.shields.io/npm/v/@xintrace/piweb.svg)](https://www.npmjs.com/package/@xintrace/piweb)
[![npm downloads](https://img.shields.io/npm/dm/@xintrace/piweb.svg)](https://www.npmjs.com/package/@xintrace/piweb)
[![license](https://img.shields.io/npm/l/@xintrace/piweb.svg)](https://github.com/xintrace/piweb/blob/main/LICENSE)

一個輕量、淺色主題的本地 Web 用戶端，用於 [pi coding agent](https://github.com/badlogic/pi-mono)。piweb 直接讀取 `~/.pi/agent/sessions` 下的工作階段 JSONL 檔案，並透過 `pi --mode rpc` 與 pi 通訊，支援傳送提示詞、引導或中止回合、切換模型與思考等級，以及管理工作階段與設定——除 React 外不依賴任何 UI 框架。

## 截圖

> 這裡展示的所有工作階段、檔案路徑、diff、provider 與設定值皆為**模擬資料**，僅用於示意。

![piweb 主介面，包含 edit diff 卡片與 Git diff 面板](https://xintrace.github.io/piweb/screenshots/chat-workspace.png)

三欄式版面：左側依專案分組的工作階段列表，中間為豐富訊息歷史（thinking 區塊、行級 `edit` diff 卡片、`bash` 工具卡片、Markdown 表格與語法高亮程式碼區塊），支援分支／書籤導覽與本回合編輯檔案摘要，主視窗頂部標籤列可並排開啟多個以目前工作階段 fork 的臨時對話，右側情境面板包含工作區 Git diff、檔案與終端機。

## 快速開始

需要 Node.js >= 20.11，並已安裝 `pi` CLI 且可在 `PATH` 中找到。

從 npm 安裝（[`@xintrace/piweb`](https://www.npmjs.com/package/@xintrace/piweb)）：

```bash
npx @xintrace/piweb               # 免安裝直接執行，開啟 http://127.0.0.1:30142
# 或
npm install -g @xintrace/piweb
piweb
```

從本地原始碼執行：

```bash
npm install
npm run build && npm start   # 開啟 http://127.0.0.1:30142
```

開發模式（兩個終端機）：

```bash
npm run dev:api   # API + RPC 橋接，連接埠 30142
npm run dev       # Vite 開發伺服器，連接埠 30143，將 /api 代理到 30142
```

### 桌面 App（macOS / Windows）

從 [GitHub Releases](https://github.com/xintrace/piweb/releases/latest) 下載：

| 平台 | 下載 | 需求 |
| --- | --- | --- |
| macOS（Apple silicon） | [piweb-macos-arm64.zip](https://github.com/xintrace/piweb/releases/latest/download/piweb-macos-arm64.zip) | macOS 13.5 或更新 |
| macOS（Intel） | [piweb-macos-x64.zip](https://github.com/xintrace/piweb/releases/latest/download/piweb-macos-x64.zip) | macOS 13.5 或更新 |
| Windows x64 | [piweb-windows-x64.zip](https://github.com/xintrace/piweb/releases/latest/download/piweb-windows-x64.zip) | Windows 10 / 11 |

桌面 App 內建 Node.js，在原生視窗（macOS 使用 WKWebView，Windows 使用 WebView2）中開啟 piweb，目標機器無須安裝 Node.js，只需要 `PATH` 中有 `pi` CLI。

**macOS 安裝**

1. 下載對應架構的 zip 並解壓縮，取得 `Pi Web.app`，拖進「應用程式」。
2. 首次開啟會被 Gatekeeper 攔截（App 未公證）：到「系統設定 → 隱私權與安全性」點「仍要開啟」，或右鍵 App 選「開啟」。
3. 之後從「應用程式」或 Dock 開啟即可。服務日誌在 `~/Library/Logs/PiWeb/server.log`。

**Windows 安裝**

1. 下載 `piweb-windows-x64.zip`，解壓縮到固定資料夾（不要在壓縮檔內直接執行）。
2. 雙擊 `PiWeb.exe`。首次啟動若出現 SmartScreen 提示，點「更多資訊 → 仍要執行」。
3. 需要 Windows 10 / 11 x64、.NET Framework 4.8（系統內建）、WebView2 Runtime（Windows 11 內建，缺少時會退回預設瀏覽器開啟）以及 `PATH` 中的 `pi` CLI。

桌面 App 支援偵測更新與線上更新：有新版本時輸入框下方的版本狀態會給出提示，選單 **Pi Web → Check for Updates…**（Windows 為 **Help → Check for Updates…**）可開啟更新面板，自動下載對應平台的安裝包、校驗 SHA-256，重新啟動後取代舊版本。發佈新版本只需推送 `v*` tag，`.github/workflows/release.yml` 會建置各平台 zip 並產生 `latest.json` 上傳到 GitHub Release。更新彈窗與 Release 內文中的說明來自 `CHANGELOG.md` 中對應的 `## vX.Y.Z` 段落（缺少時退回為篩選後的 `feat`/`fix`/`perf` commit 條目）。

從原始碼本地建置：

```bash
npm run app:mac   # -> packaging/macos/out/piweb-macos-<arch>.zip
npm run app:win   # -> packaging/windows/out/piweb-windows-x64.zip（可在 macOS/Linux 交叉建置）
```

細節見 [`packaging/macos/README.md`](packaging/macos/README.md) 和 [`packaging/windows/README.md`](packaging/windows/README.md)。

### 命令列

全域安裝後，直接使用 `piweb` 指令：

```bash
piweb                    # 啟動，預設 http://127.0.0.1:30142
piweb --open             # 啟動並開啟瀏覽器
piweb --port 30150       # 使用其他連接埠啟動
piweb status             # 查看執行中的實例
piweb open               # 在瀏覽器中開啟執行中的實例
piweb stop --port 30142  # 停止指定連接埠的實例（--all 停止全部實例）
piweb update             # 更新全域安裝（--check 僅檢查版本）
piweb --version          # 查看已安裝版本
piweb --help             # 查看完整說明
```

| 指令 | 說明 |
| --- | --- |
| `piweb [start]` | 啟動服務（預設行為） |
| `piweb status` | 查看執行中的實例 |
| `piweb stop [--port N] [--all]` | 停止執行中的實例 |
| `piweb open [--port N]` | 在瀏覽器中開啟執行中的實例 |
| `piweb update [--check]` | 更新全域安裝，或僅檢查版本 |
| `piweb version` | 查看已安裝版本（`-v`、`--version`） |
| `piweb help` | 查看說明（`-h`、`--help`） |

啟動選項：`-p, --port <port>`、`-H, --host <host>`、`--sessions <dir>`、`--open` / `--no-open`。

### 環境變數

| 變數 | 預設值 | 說明 |
| --- | --- | --- |
| `PIWEB_PORT` | `30142` | HTTP 監聽連接埠 |
| `PIWEB_HOST` | `127.0.0.1` | HTTP 監聽位址 |
| `PIWEB_SESSIONS` | `~/.pi/agent/sessions` | 工作階段 JSONL 檔案根目錄 |
| `PIWEB_PI_BIN` | `pi` | 用於啟動 RPC 宿主的 `pi` 執行檔路徑 |
| `PI_CODING_AGENT_DIR` | `~/.pi/agent` | Pi agent 目錄（settings、models、MCP、agents、skills） |
| `PIWEB_TERMINAL_IDLE_MS` | `1800000`（30 分鐘） | 最後一個終端機視窗中斷後，後端 PTY 的空閒保活時長 |

## 功能特色

### 工作階段與側邊欄

- **三欄式版面**：左側工作階段側邊欄（依專案分組，支援拖曳排序專案、折疊群組，寬度可在 180–560px 間調整，`⌘B` 切換顯示）／中間訊息流（最大 1040px）／可折疊的右側情境面板。右上角提供重新命名、匯出與檔案面板按鈕。
- **SSE 即時更新**：工作階段列表即時重新整理，並跟隨每個工作階段 JSONL 的目前活躍分支（沿 `parentId` 鏈回溯）。
- **分支瀏覽與書籤**：解析 pi 完整的工作階段樹（折疊 `label` 條目）。存在多個分支時，主工作階段標題旁會顯示分支切換下拉（帶唯讀歷史徽章、回到目前分支和重新命名入口）；非活躍分支以唯讀歷史檢視開啟，但仍可透過 `fork` **編輯並重送**。支援 pi 的 `/label` 書籤以及本地依工作階段書籤（儲存在 `localStorage`），點擊可捲動並高亮對應訊息。
- **工作階段導覽線與完整大綱選單**：對話右側常駐一條極簡直向導覽線，只標記使用者訊息（藍點）與助手文字回覆（灰點），忽略工具呼叫和思考過程。節點依已渲染訊息的位置分佈（距離過近的節點會合併為一個叢集），捲動時自動高亮目前節點；懸停或鍵盤聚焦時向左展開大綱列表（角色、時間與內容預覽）。列表涵蓋**完整工作階段大綱**（尚未載入視窗的早期訊息也會列出並標註未載入，頂部還有「載入更早的訊息」入口），點擊任意條目會自動擴充視窗／載入並平滑捲動、短暫高亮對應訊息。
- **右鍵選單**：右鍵或懸停 `⋯` 可重新命名、匯出 HTML / Markdown / JSON、複製為新工作階段或封存／還原。封存不會刪除工作階段檔案。
- **命令面板**：`⌘K` / `Ctrl+K` 搜尋工作階段或執行快捷操作（新增工作階段、開啟設定、切換側欄／檔案面板、切換程式碼區塊換行）。側邊欄收起狀態會跨重新整理保留。
- **多工作階段狀態與通知**：側邊欄圓點指示執行中（藍色）、等待擴充功能輸入（琥珀色）以及已完成但未讀（綠色）的工作階段；擴充功能請求未回應時前綴顯示 `●`。背景完成和待處理的擴充功能請求會觸發應用內 toast 和瀏覽器通知（首次傳送時請求權限；頁面未聚焦時的完成也會通知）。

### 訊息與工具

- **樂觀傳送與串流輸出**：提示詞立即渲染在討論串底部（失敗時自動回復並還原輸入框內容）。助手文字／thinking 增量和工具執行狀態即時串流更新，重新整理時保留既有訊息以避免閃爍。
- **智慧捲動**：輸出期間自動固定底部；向上捲動查看歷史時暫停固定底部並出現「回到最新」按鈕。傳送訊息一律捲動到底部。
- **佇列與中斷**：`Enter` 傳送（`Shift+Enter` 換行），`Esc` 或停止按鈕中止，可切換佇列模式（`steer` / `follow-up`），並查看或清空佇列訊息。回合執行中時輸入框佔位提示會明確反映目前模式（`steer`：Enter 打斷並引導；`follow-up`：Enter 佇列傳送）。
- **模型、思考與目錄控制**：模型和思考等級選單從輸入框左下方朝上彈出。新工作階段草稿在輸入框上方提供目錄與 Git 分支選擇器（下拉篩選、手動輸入路徑並收藏到 `localStorage`，可選本地分支或新建分支——分支 checkout 在首則訊息前執行，衝突時安全中止）。
- **豐富工具卡片**：`edit` 渲染行級 diff（新增、刪除、上下文），`write` 渲染檔案預覽，卡片標頭顯示 `+added −removed` 彙總。執行中的工具即時更新（`bash` 自動展開並跟隨輸出）。點擊任意卡片查看完整輸出。
- **Markdown 與程式碼**：支援標題、列表、表格、引用以及高亮程式碼區塊（highlight.js 淺色主題，按需載入），帶語言標籤和一鍵複製。可在設定中切換程式碼區塊自動換行。懸停訊息可複製、引用到輸入框（`>` 前綴）或加入書籤。
- **完整 pi 歷史渲染**：渲染助手 `thinking` 區塊、`compaction` 分隔線（可展開摘要）、`branch_summary`、`context_edit` 標記、`custom_message` 擴充功能訊息，以及使用者／工具條目中的內嵌圖片。

### Fork、附件與命令

- **編輯重送／fork**：懸停使用者訊息可**編輯並重送**（或從工作階段選單複製）：點擊編輯只把原文回填輸入框，目前訊息流保持原樣；傳送後才會透過 `fork` 建立新分支工作階段、從該則訊息處重新開始，不修改原工作階段。如果編輯的是工作階段首則使用者訊息（fork 點之前沒有內容），傳送後原工作階段會被自動刪除，側邊欄不會留下重複工作階段（刪除失敗時退回升封存，仍可從「已封存」還原）。
- **附件與多模態輸入**：貼上或拖曳圖片到輸入框（縮圖預覽、可移除），或點擊迴紋針／拖曳任意檔案。待傳送附件依工作階段分別保留，切換工作階段不會遺失。文字檔以內嵌 `<file>` 區塊傳送，圖片作為圖片附件傳送，其他檔案儲存到 `~/.pi/agent/pi-station-uploads/` 並附帶路徑供 agent 讀取。
- **`@` 檔案參照**：輸入 `@` 開啟專案檔案補全（優先 `git ls-files`，遵守 `.gitignore`，非 Git 倉庫時退回為目錄遍歷），支援方向鍵 / Tab / Enter 選擇。命中的文字檔以 `<file name="...">` 區塊附加（單檔 100 KB，總計 300 KB 上限；二進位或超大檔案保留字面 `@path`），傳送後折疊為可展開卡片。
- **斜線命令與 shell**：`/` 選單包含 `/compact`、`/clone`、`/export`、`/new`（對應到 pi RPC），以及 pi 回傳的 RPC 命令。輸入 `!command` 直接透過 pi 的 `bash` RPC 執行（`Enter` 執行，`Esc` 中止），輸出會記錄在工作階段中。
- **語音輸入**：點擊輸入框的麥克風按鈕開始錄音，**邊說邊顯示辨識文字**，再點一次停止並做最終確認寫入游標處。優先使用本機伺服器端 `whisper-cli` / 常駐 `whisper-server`（whisper.cpp，離線辨識，不依賴外網）：`brew install whisper-cpp` 並下載 `ggml-*.bin` 模型到 `~/.cache/piweb/whisper/`（可用 `PIWEB_WHISPER_MODEL` / `PIWEB_WHISPER_CLI` / `PIWEB_WHISPER_SERVER` 指定路徑）；伺服器端不可用時自動退回瀏覽器 Web Speech API。需要 HTTPS 或 localhost 才能使用麥克風。

### 情境與工作階段執行階段

- **情境彈層**：點擊輸入框下方的 **Context XX%**（由 JSONL 本地即時計算）查看 token 輸入／輸出／快取／費用統計，可帶可選聚焦指令執行 **Compact**，並切換自動壓縮／自動重試。壓縮進度與結果透過 `compaction_start` / `compaction_end` 串流顯示。剛壓縮完、下一次 assistant 回應之前（pi RPC 回傳 `tokens: null` 時），會退回為依目前有效情境估算（最新壓縮摘要 + `firstKeptEntryId` 起的保留條目 + 壓縮後新訊息），不會顯示空白或歸零。
- **依工作階段執行階段選單**：**Runtime**（或設定中的「目前工作階段」分頁）透過 RPC 調整目前活躍工作階段的 steer/follow-up 投遞模式、自動壓縮和自動重試，不寫入 `settings.json`（新工作階段恢復預設）。自動重試會在訊息流中顯示，並提供停止重試的控制。
- **閒置宿主回收**：RPC 宿主閒置 10 分鐘後自動清理。

- **臨時對話標籤**（主視窗頂部標籤列「+」，或 `⌘K` 中的「新增側邊聊天」）：以目前工作階段為基準 fork 出的唯讀臨時分支（繼承目前工作階段歷史並附加邊界說明），存放在獨立目錄，不寫入主工作階段、不出現在左側工作階段列表，也不影響主工作階段情境；目前工作階段尚未落盤或沒有歷史時退回空白臨時工作階段；支援同時開啟多個臨時對話標籤（每個獨立臨時分支，在主工作階段與臨時對話標籤之間切換時回答不中斷）、串流回答、思考折疊、工具標籤與停止；關閉標籤或切換主工作階段後自動清理對應臨時工作階段。

### 情境面板（右側欄）

- 讀取真實專案目錄樹、Git 狀態和 Git diff，檔案檢視器支援在檔案內容與單檔 diff 間切換，並提供「本回合編輯過的檔案」快捷入口。
- 內嵌**終端機**（xterm.js + node-pty）在工作階段工作目錄中延遲啟動：互動式登入 shell，支援尺寸調整、重新啟動與清空。
- **PTY 保活與自動重連**：關閉瀏覽器、切換工作階段／面板標籤、重新整理頁面、網路或隧道中斷都**不會**終止 shell。中斷的 PTY 預設保活 30 分鐘（`PIWEB_TERMINAL_IDLE_MS` 可調）；重連時依終端機 ID 重新掛載並在 `ready` 後重播畫面快照（`snapshot`），採用 1s–15s 指數退避重連，終端機輸出原樣恢復。
- **明確的生命週期**：`kill` 才會銷毀 PTY；**重新啟動（Restart）**在同一個終端機記錄上重新啟動 shell（不會多重開啟 shell）；尺寸調整同步給其他已連線用戶端；已結束的終端機 10 分鐘後清理；閒置／總量上限保護（32 閒置 / 64 總量）避免長期佔滿資源。機主本人可透過 Radius 隧道使用終端機，唯讀圍觀身分一律禁止連線終端機。

### 設定與管理

透過側邊欄**設定**按鈕或 `⌘,` / `Ctrl+,` 開啟。支援 `/settings/<tab>` 直達連結，手機端以全螢幕獨立頁面呈現。頂部分頁為 **一般 / 模型 / 子代理 / MCP / 技能 / 外掛 / 遠端**（窄螢幕下可橫向捲動）。

- **一般分頁**：
  - **介面群組**：設定搜尋框、側邊欄寬度、新工作階段預設目錄、收藏目錄、程式碼區塊自動換行以及快速鍵一覽（儲存在 `localStorage`）。
  - **pi `settings.json` 編輯**：支援使用者層級 `~/.pi/agent/settings.json` 與專案層級 `<cwd>/.pi/settings.json` 範圍，依據 `trust.json` 顯示信任狀態並對僅限使用者的鍵限制專案範圍；下設工作階段、工具、進階設定群組。
  - 每個欄位展示說明、即時來源／生效值以及修改指示點；已設定欄位提供**清除**以恢復繼承／預設值。預設工具使用 `+/-` chip 語意；下拉框統一使用浮動 `SettingSelect`。
  - **Diff 確認與備份**：儲存前預覽逐欄位 diff（舊 → 新）。寫入是原子性的，保留未知鍵與 `$schema`，保留 `.bak` 備份，並透過 `mtime` 偵測外部修改；**還原備份**會先預覽差異再覆寫。
  - **重新啟動提示**：儲存後提示為所選範圍重新啟動 RPC 宿主（執行中的工作階段需二次確認；草稿工作階段宿主不受影響）。
- **管理面板**採用一致的工具列 + 列表 + 詳情版面（窄螢幕下縱向堆疊）：
  - **模型**：管理 provider 與模型——同時列出 `models.json` 中的自訂 provider 和 pi 的 `models-store.json` 目錄快取中的內建 provider（唯讀），展示情境視窗、最大輸出、thinking／圖片支援、價格和 API key 狀態，支援帶驗證的 JSON 編輯、`.bak` 與 `mtime` 衝突偵測。每個模型有獨立開關，支援全域和依 provider 批次**全部啟用 / 全部停用**；被停用模型會從模型選擇器隱藏，不修改 `models.json`（狀態儲存在 `pi-station-disabled-models.json`）。新工作階段的模型與思考等級由 pi 自身規則決定，可在輸入框下方隨時切換。
  - **子代理**：彙整使用者（`~/.pi/agent/agents`）、專案（`.pi/agents`）和套件中的代理；支援建立、編輯、刪除 Markdown 定義並校驗 frontmatter 的 `name` / `description`。
  - **MCP**：讀寫使用者 `~/.pi/agent/mcp.json` 與專案 `.pi/mcp.json`；支援新增（stdio/http）、啟停、設定工具暴露、刪除或編輯完整 JSON。
  - **技能**：彙整使用者（`~/.pi/agent/skills`、`~/.agents/skills`）、專案（`.pi/skills`）和套件中的技能，支援關鍵字與來源篩選、預覽 `SKILL.md` 以及增刪改。
  - **外掛**：管理 `settings.json` 中的 `packages`（npm / git / 本地套件，展示版本、安裝狀態和資源數，支援增刪）以及 `~/.pi/agent/extensions` 下的本地擴充功能。
  - 面板底部提供**重新整理**和**重新啟動所有 RPC 宿主**（略過草稿工作階段）。

### 遠端存取與 Radius 帳號（選用）

![piweb 遠端設定面板：登入 QR Code 與唯讀圍觀分享](https://xintrace.github.io/piweb/screenshots/remote-panel.webp)

piweb 預設處於**純本地模式**：只監聽 `127.0.0.1:30142`，不彈登入提示、不連線任何雲端；只有你主動登入並開啟後才會建立遠端通道。

- **左下角帳戶選單**：
  - 未登入：顯示「設定 + `未登入`」徽章，選單內可點「登入 Radius 開啟遠端」或一般「設定」。
  - 已登入：顯示頭像、暱稱和遠端狀態（`遠端存取已開啟` / `遠端連線中…` / `遠端存取未開啟`）；選單包含「設定（⌘,）」「遠端與裝置」（帶即時狀態）、「複製遠端開啟連結」（線上時顯示，產生一次性授權連結並複製）、「複製我的分享名片」（複製含暱稱與 `usr_…` ID 的名片文字，方便別人把你加入允許清單）和「登出 Radius」（退回純本地模式，不影響本地工作階段與 pi 設定）。
- **登入 Radius**（**設定 → 遠端**，路徑 `/settings/remote`）：支援瀏覽器 OAuth（PKCE 本地回呼 `127.0.0.1:1456`，連接埠被佔用時自動換隨機連接埠；回呼成功頁顯示「Pi Web 登入成功」）和裝置碼登入（顯示使用者碼與驗證連結）。權杖儲存在本機 `<agentDir>/piweb-radius.json`（權限 `0600`），自動更新且不下發給瀏覽器；暱稱從組織成員記錄解析（失敗退回為 `usr_…` ID）。
- **開啟本機遠端存取**：打開「本機遠端存取」開關，piweb 主動向 Radius relay 建立對外 `wss://` 加密隧道（`pi-server.host.v6` 協定、HTTP credit 流量控制、20s 心跳 / 60s 活性逾時、退避重連與 `replace=1` 處理），無須公網 IP 或連接埠轉送。狀態變為「線上」後顯示公網位址 `https://<id>.rdtun.com`（附複製／開啟按鈕）。隧道請求轉發到本機時會把 `Host` / `Origin` 改寫為 loopback（保留 piweb 原有的 Origin 安全校驗）、剝離外部 Cookie（僅放行嚴格校驗格式的 `piweb_watch`），並透過每次程序啟動隨機產生的 secret 請求標頭標識隧道來源。

#### 三種「進門」方式與各自權限邊界

1. **你自己的手機／另一台電腦（完整控制權，含終端機）**：
   - 在 **設定 → 遠端 → 我的裝置掃碼登入** 點「顯示登入 QR Code／連結」。QR Code 內容是由 Radius `/open` 產生的一次性授權連結，**每 40 秒自動更新**（官方票據約 60 秒過期，自動換新確保掃到的始終有效）。
   - 請用手機**內建相機**掃碼（不要用微信內建瀏覽器，容易對 `Partitioned` Cookie 處理異常）。開啟授權連結後，瀏覽器會寫入 Radius 12 小時有效的 `__Host-pi_cortex` Cookie（`HttpOnly; Secure; SameSite=None; Partitioned`）。
   - **安全提醒**：以這種方式登入的裝置會成為**你本人（機主）**，擁有包括終端機在內的完整權限——**只給自己的裝置掃**。未持有有效 Radius 登入態的瀏覽器直接開啟 `https://…rdtun.com` 裸位址會被閘道攔截（401）。
2. **唯讀圍觀連結——「分享給別人（唯讀圍觀）」（給朋友看）**：
   - 選擇工作階段、有效期（**1 小時 / 24 小時 / 3 天 / 7 天**）和連結位址類型（**Radius 公網位址**或**本機／區域網路位址**），點擊「產生並複製唯讀連結」。對方開啟 `/watch/<token>` 進入一個獨立的極簡頁面（**不會掛載主應用 `App`**，帶 `Referrer-Policy: no-referrer`）：只能即時觀看這段對話的文字、thinking 與工具過程，**不能發言、打斷、改設定、看其他工作階段或開終端機**。
   - **伺服器端硬沙箱**：攜帶圍觀憑證的請求（`piweb_watch` Cookie——已收窄為 `Path=/api/watch`，不會影響主人在同一瀏覽器裡的主介面——或 `x-piweb-watch` 請求標頭、或 `?ticket=` 參數）只能存取 `/api/watch/*`；存取其他任何 `/api/*` 一律回傳 `403 WATCH_ONLY`，終端機 WebSocket 也拒絕連線。即使用戶手動在請求裡帶上圍觀 Cookie 越界請求同樣被拒絕。工作階段檔案路徑完全取自伺服器端連結記錄，用戶端參數無法指定。
   - **雜湊儲存與雙通道驗證**：磁碟 `<agentDir>/piweb-watch-links.json` 只儲存 token 的 SHA-256 雜湊（原子寫入、`0600` 權限），服務重新啟動後連結依然有效。兌換連結後前端以顯式 ticket（請求標頭 + SSE 的 `ticket` 參數）通訊，即使隧道剝離 Cookie 也能穩定串流。
   - **即時人數與立即撤銷**：分享卡片每 2 秒重新整理一次 `● N 人正在看`（依目前有效 SSE 連線統計）。點「撤銷」立即作廢該連結的全部工作階段，正在觀看的頁面馬上顯示「這次分享已被撤銷」。
   - **Radius 邀請連結（預設，免對方帳號）**：登入 Radius 且遠端線上時，分享面板優先使用 Radius 握手回傳的邀請位址（`https://radius.earendil.com/j/<handle>/<token>`）產生連結。朋友開啟後可以選「Sign in with Radius」用自己的 Radius 帳號進入，或點「Continue without an account」**無須 Radius 帳號**直接觀看；兩種方式都不需要事先把對方加入允許清單。免帳號訪客經 Radius 的 admission（guest 身分）進入：伺服器把 admission 綁定在對應圍觀連結上並隨 `PUT /v1/servers/:id/access` 上報，撤銷連結或連結過期時自動移除並中斷其連線。伺服器仍對非機主身分強制唯讀沙箱。
   - **Radius 公網直連（舊版閘道回退）**：如果握手沒有回傳邀請位址，則退回 `https://<id>.rdtun.com/watch/<token>` 直連，此時受 Radius 閘道允許清單保護：需在卡片底部折疊面板 **「允許透過公網閘道存取的人（允許清單）」** 裡加入對方的 Radius 使用者 ID（`usr_…`）或從**組織成員**裡選擇新增（否則對方開啟會被閘道攔截頁擋住）。允許清單會上報給 Radius，也會在本機隧道 channel 上二次校驗；移除成員會立即中斷其活躍連線。
   - **本機／區域網路位址**：不需要朋友註冊 Radius。前提是對方的裝置網路能連到你——若要開放給同一區域網路（手機、平板）存取，請啟動時加 `-H 0.0.0.0`（或 `PIWEB_HOST=0.0.0.0`），並把連結裡的主機換成你的區域網路 IP（如 `http://192.168.1.x:30142/watch/...`）。
3. **控制別人的電腦——「共享給我的裝置（我去控制別人）」**：
   - 列出透過 Radius 共享給你的機器（`GET /v1/pi/servers?kind=pi`），區分「我的裝置」與「共享給我」。點「連線並控制」會向 Radius 申請 `/open` 授權連結並在新分頁開啟（嚴格校驗目標：`https:` 或 loopback `http:`，且網域屬於目前來源、`*.rdtun.com` 或 `radius.earendil.com`）。工作階段、檔案和終端機全部在**對方機器**上執行，你自己的 Remote 開關無須開啟。

- Radius 與終端機相關環境變數：`PIWEB_RADIUS_GATEWAY`（預設 `https://radius.pi.dev`）、`PIWEB_RADIUS_SHELL`（官方 shell 入口）、`PIWEB_RADIUS_BRIDGE`（預設 `pi-host`，設為空字串則不傳 `bridge` 參數）、`PIWEB_RADIUS_PRODUCT`（預設 `pi-roam`）、`PIWEB_TERMINAL_IDLE_MS`（預設 `1800000`）。注意 Radius Roaming 處於 alpha 階段，host 協定後續可能調整。

### 效能與執行階段強化

- 設定、終端機、檔案檢視器、語法高亮等重型 UI 按需拆包載入。
- 用戶端支援時，JSON 與靜態資源回應啟用 gzip 壓縮；工作階段詳情回應帶 `ETag` 並支援 `304 Not Modified`；工作階段圖片使用長期快取。
- 工作階段解析快取按總位元組數限制上限；工作階段列表並行計算。
- 所有 `/api/*` 請求與終端機 WebSocket 校驗 `Origin`/`Host`（僅允許本機 loopback 或同源），JSON 介面要求 `application/json`；非法 URL 編碼回傳 `400` 而不是讓程序崩潰；渲染異常由 ErrorBoundary 隔離。

### 擴充功能 UI 橋接

內聯處理 pi 擴充功能的即發即棄 UI 方法：`notify` → toast，`setStatus` → 狀態列，`setWidget` → 文字區塊，`setTitle` → 標題，`set_editor_text` → 預填輸入框。互動式 `confirm` / `select` / `input` / `editor` 請求渲染在輸入框上方，依工作階段跨重新整理持久化（由伺服器端重播），並在側邊欄顯示琥珀色等待圓點。

## 專案結構

```text
server.mjs               純 Node HTTP 服務：路由、安全校驗、RPC 宿主管理、SSE 與靜態資源
server/
  session-shapes.mjs     工作階段 JSONL → 列表摘要 / 詳情 / 情境 token 估算
  terminal.mjs           PTY 管理中樞：建立、重掛與快照重播、空閒保活 TTL、重新啟動與銷毀
  watch-share.mjs        唯讀圍觀連結（雜湊落盤、兌換、ticket 校驗、SSE 人數統計）
  radius-oauth.mjs       Radius OAuth PKCE + 裝置碼登入與權杖更新
  radius-remote.mjs      Radius 登入態、存取允許清單、HostLink 生命週期與遠端管理 API
  relay/                 官方 v6 隧道協定 Node 實作：幀協定、HostLink、HTTP 與 WS channel、請求標頭過濾
src/
  App.tsx                版面與應用狀態
  main.tsx               路由分流：/settings/<tab> / 獨立 /watch/<token> / 主應用
  api.ts                 fetch / SSE hooks 與 RPC 封裝
  messages.ts            工作階段條目 → UI 訊息模型
  outline.ts             工作階段大綱與導覽線節點合併
  types.ts               資料型別
  i18n.ts, i18n-core.ts   語言狀態 + 純 i18n 核心（語言標籤、查表、伺服器端錯誤）
  i18n-en.ts, i18n-zh-tw.ts, i18n-ja.ts, i18n-ru.ts  多語言詞典（繁體中文 / 英文 / 日文 / 俄文）
  styles.css             全部樣式（無 CSS/UI 框架）
  hooks/
    useRemote.ts         共享 Radius 遠端狀態 store（useSyncExternalStore + 單一 SSE）
  components/
    Sidebar.tsx          依專案分組的工作階段側邊欄
    AccountFooter.tsx    左下角帳戶 / Radius 選單
    ChatThread.tsx       訊息流、工具卡片、書籤列、工作階段大綱導覽線
    SessionBranchMenu.tsx 掛在主工作階段標題旁的分支切換下拉
    Composer.tsx         提示詞編輯器、附件、@ 參照、/ 與 ! 命令
    ContextMeter.tsx     情境用量彈層與壓縮控制
    ContextPanel.tsx     右側檔案 / Diff / 終端機面板
    SideTabSessions.tsx  主視窗標籤列內的臨時對話標籤容器
    SideChat.tsx         單一臨時對話標籤（以目前工作階段為基準的臨時分支）
    TerminalPane.tsx     內嵌 xterm.js + node-pty 終端機（自動重連 + 快照還原）
    FileViewer.tsx       檔案內容與單檔 diff 檢視器
    SettingsDialog.tsx   統一設定與管理對話框
    RemoteSettings.tsx   設定 → 遠端卡片頁（帳號、隧道與 QR Code、圍觀分享、裝置列表）
    WatchPage.tsx        獨立唯讀圍觀頁（/watch/<token>）
    ManagePanels.tsx     模型 / 子代理 / MCP / 技能 / 外掛面板
    SessionRuntimeMenu.tsx 依工作階段的 RPC 執行階段控制
    CommandPalette.tsx   ⌘K 命令面板
    ErrorBoundary.tsx    渲染異常隔離
  export.ts              Markdown / JSON 工作階段匯出輔助函式
test/                    Node 測試（訊息轉換、安全/ETag、終端機保活、圍觀沙箱、隧道/OAuth）
```

## 開發

```bash
npm run dev        # Vite 開發服務（/api 代理到 30142）
npm run dev:api    # Node API 服務
npm run typecheck  # tsc --noEmit
npm run lint       # Biome 檢查
npm run test       # Node 測試執行器（需要 Node 22.6+ 以剝離 TS 型別）
npm run build      # 正式版建置
```

## 已知限制

- **共享工作階段檔案**：不要向同時被其他 pi 程序（例如本地 TUI 或 pi-web 實例）使用的工作階段傳送訊息。每個 piweb RPC 宿主都是獨立的 `pi` 程序，會寫入同一個工作階段 JSONL 檔案。
- **終端機存取**：內嵌終端機在執行 piweb 的機器上使用本地 PTY，預設以 `$SHELL`（macOS 上為 `/bin/zsh`）作為登入 shell。本地存取限制 loopback；透過 Radius 公網隧道存取時，只有機主本人（或用手機掃碼以機主身分登入的裝置）能連線終端機——非機主隧道身分和唯讀圍觀連結都會被伺服器端拒絕。中斷後空閒的 PTY 超過 `PIWEB_TERMINAL_IDLE_MS` 會自動清理。
- **多視窗檢視**：在其他分頁或視窗開啟同一活躍工作階段時，切回時會從伺服器端的 `liveTurn` 快取還原串流文字和 thinking 快照。
- **語言**：UI 文案以簡體中文為鍵，附帶繁體中文、英文、日文、俄文四套詞典。預設跟隨瀏覽器語言（zh-CN / zh-TW / en / ja / ru，其餘退回簡體中文），可在設定中切換，選擇儲存在目前瀏覽器。
