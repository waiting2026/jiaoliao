---
name: "jiaoliao-helper"
description: "修改、測試、上線「工程叫料小幫手」網站(waiting2026/jiaoliao)與其 Google 試算表後台(Apps Script)時使用；也用於打包成品（產生帶日期的成品資料夾與 zip 到 00.小珍的成品）。"
---

# 工程叫料小幫手：修改 → 測試 → 上線 → 更新後台

使用者是 周小珍，回覆一律用繁體中文、口語、短句；使用者是長輩同事在用，介面要大字、簡單。

## 基本資料
- 網站 repo：https://github.com/waiting2026/jiaoliao（GitHub Pages：https://waiting2026.github.io/jiaoliao/），推 main 約 1 分鐘自動部署（用 GitHub actions 列表看 pages build 狀態；雲端環境連不到 github.io）。
- 離線 PWA：index.html + js/1~8 + sw.js（快取所有檔案）。
  - js/1：CATALOG 型錄資料；js/4：主程式（let S=load()，localStorage key jiaoliao_v1；window.jiaoliaoAppReload 重新讀資料）
  - js/6：雲端同步（上傳叫料單、pull 拿回管理員／試算表修改、jiaoliaoSyncDelete）
  - js/7：登入（使用人＋密碼、5 分鐘閒置自動登出、使用者管理）；js/8：管理員「全部叫料單」
- 後台：使用者 Google 帳號裡的 Apps Script 專案「羿萱叫料小幫手」（script.google.com/home → 我的專案），對應 repo 的 google-apps-script/Code.gs。管理員 ADMINS=["李羿萱"]。

## 一定要遵守
1. 永遠以線上 repo 最新版為基礎修改，先 git fetch，不要用舊的本機副本或交接包重建。
2. **沒有使用者明確說「可以上線」之前，不要推到 waiting2026/jiaoliao main**（那是朋友的網站）。先在分支做、本機測試、截圖給她看。
3. CATALOG 陣列元素不可重排或刪除，只能附加在尾端；「刪除」品項只在 js/4 顯示層隱藏。
4. PVC另件永遠不要放「90° 異徑彎頭」；「目前工地」選單不要自動跳出，工地名稱字色黑色。
5. 每次部署前跑 rehash（見下），否則手機吃舊快取。

## 修改流程
1. 改 js 檔時先把要改的檔改回固定名（例如 git mv js/6-xxxx.js js/6-sync.js，並同步改 index.html、sw.js 裡的引用），改完再 rehash。
2. rehash 腳本（存成 rehash_js.py，root 改成 repo 路徑）：
```python
import glob, hashlib, os, re
root = '/home/user/jiaoliao/'
idx = open(root + 'index.html').read(); sw = open(root + 'sw.js').read()
for f in sorted(glob.glob(root + 'js/*.js')):
    base = os.path.basename(f); n = base.split('-')[0]
    new = f"{n}-{hashlib.md5(open(f,'rb').read()).hexdigest()[:12]}.js"
    if new != base:
        os.rename(f, root + 'js/' + new)
        idx = idx.replace('js/' + base, 'js/' + new); sw = sw.replace('js/' + base, 'js/' + new)
open(root + 'index.html', 'w').write(idx)
sw = re.sub(r'jiaoliao-offline-[0-9a-z-]+"', 'jiaoliao-offline-' + hashlib.md5(idx.encode()).hexdigest()[:10] + '"', sw, count=1)
open(root + 'sw.js', 'w').write(sw)
```
3. 新增 js 檔要同時加進 index.html 的 script 和 sw.js 的 FILES。

## 測試
- `python3 -m http.server 8791` 後用 Playwright 開 390 寬手機畫面。
- 登入畫面：填 #lgWho、#lgPw，按 .lg-go；用 ctx.route 攔 script.google.com。
- 選工地：改 #proj 的值並觸發 change，否則點「紀錄」等分頁會被擋。
- 後台測試：在 node 裡用假的 SpreadsheetApp／LockService／CacheService／ScriptApp 執行真的 Code.gs（doPost、onSheetEdit），模擬兩支手機（管理員＋同事）驗證修改、刪除、同步。
- 雲端環境的代理會擋 script.google.com 和 github.io，所以不能直接打正式後台。

## 上線
1. 使用者說可以上線後：git fetch，有新提交就 rebase，再 `git push origin HEAD:main`。
2. 用 GitHub actions 列表確認 pages build 成功。
3. 告訴使用者：手機把 App 完全關掉再開就會更新。

## 更新 Google 後台（Code.gs 有改時）
用使用者電腦的 Claude in Chrome（先問她要不要用）：
1. 開 script.google.com/home →「羿萱叫料小幫手」。
2. 在頁面用 javascript：fetch raw.githubusercontent.com/waiting2026/jiaoliao/<commit>/google-apps-script/Code.gs，**保留舊程式裡的 SEED_USERS、SHEET_ID 兩行和 cleanupTest 函式**，替換後 monaco.editor.getModels()[0].setValue(...)，再按 Ctrl+S 儲存。
3. 「部署」→「管理部署作業」→ 鉛筆「編輯」→ 版本選「建立新版本」→「部署」。**絕對不要按「新增部署作業」**（網址會變，網站會連不到）。
4. 若新增了需要新權限的功能（例如觸發條件），在編輯器執行對應函式；Google 授權畫面要使用者本人同意，必須她在對話中明說「幫我按」才能替她按「繼續」。
5. 看「執行項目」確認沒有錯誤。

## 試算表直接修改（已開啟）
- 「訂單」最右「刪除（打勾）」刪整張；「明細」打勾刪一項；改數量／日期／備註會同步回手機；「明細」最下面填 單號＋品名＋數量 會新增品項。
- 工地分頁（如「竹北緯創」）是 QUERY 公式，不能直接改。
## 打包成品（每次上線後、或使用者說「打包」「做成品」時）
- 位置：`D:\SynologyDrive\周小珍\00.小珍的成品\`。
- 一鍵執行：`00.小珍的成品\_打包工具\雙擊打包.bat`（或 PowerShell 跑 `_打包工具\打包工程叫料小幫手.ps1`）。它會從 GitHub main 抓最新版（不用本機副本），產生：
  - `<YYYYMMDD>_聖和工程工程叫料小幫手(萱)V<版本>\`：`網站原始碼\`（repo 全部，不含 .git）、`後台_Code.gs`、`CLAUDE.md`、`說明_請先看我.md`、`tools\rehash_js.py`、`版本資訊.txt`（commit＋最近 30 筆修改）。
  - 同名 `.zip`（UTF-8 中文檔名、/ 分隔）。
- 日期規則：資料夾名用打包當天日期＋版本號 `YYYYMMDD_聖和工程工程叫料小幫手(萱)V<版本>`，版本號接著現有最大的加 1（V1、V2…，跨日期也累加），絕不覆蓋舊的。
- 說明文件範本在 `_打包工具\文件\`：規則、架構、試算表分頁有變時，先改那裡的 `CLAUDE.md`／`說明_請先看我.md` 再打包。
- 打包前確認變更已推上 main（打包只抓線上版）；後台 Code.gs 若有改，也要先在 Apps Script 建新版本部署。
- 不要動 `工程叫料工具箱\20261115 Claude-工程叫料小幫手` 資料夾。
