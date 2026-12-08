# LINE 助理：要改東西去哪裡改

> ⚠️ LINE 助理實際執行的是 **Google Apps Script** 上的程式。
> GitHub 上的 `程式碼.gs` 只是備份，在這邊改**不會**影響 LINE 助理的運作。

依照想改的東西，修改的地方不一樣：

## 1. 一般設定：直接改 Google 試算表

改完馬上生效，不需要動程式，也不需要重新部署。

| 想改的東西 | 要去哪裡改 |
| --- | --- |
| 各工地的抬頭、工程名稱、聯絡人等叫料單上方資料 | 雲端「LINE助理_群組對照表」 |
| 師傅簡稱和型錄品名的對照 | 雲端「LINE助理_品名對照表」 |

## 2. 程式本身：到 Apps Script 修改

網址：<https://script.google.com/home/projects/1NvctOYWMMv3cUf_JhEqBPQ2T3u_kv6mK9LHNWQ3AEMT-ocsERQZSczPK/edit>

適用的情況：

- 調整辨識規則
- 新增功能
- 修改程式最上方的 `CONFIG` 開關，例如「收到照片自動判讀」（`AUTO_ORDER`）

⚠️ 改完後，除了按存檔，還需要：
**部署 → 管理部署作業 → 編輯（鉛筆）→ 建立新版本 → 部署**，LINE 上才會換成新的程式。

改完之後，建議把新的程式碼也貼回這裡的 `程式碼.gs`，讓備份保持最新。

## 3. 金鑰：在 Apps Script 的專案設定裡

位置：Apps Script 左側齒輪「專案設定」→ 最下面的「指令碼屬性」。

| 屬性 | 用途 |
| --- | --- |
| `LINE_TOKEN` | LINE Channel access token |
| `GEMINI_KEY` | Google AI Studio 金鑰（叫料單辨識用） |
| `JIAOLIAO_KEY` | 連動叫料小幫手後台用（見 `google-apps-script/LINE助理串接說明.md`） |

平常不需要動。
