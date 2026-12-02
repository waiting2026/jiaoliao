# 工程叫料小幫手：交接說明（給 Claude Code）

這份說明跟著每次打包的成品資料夾一起出去。打包當下的版本號（commit）寫在同資料夾的「版本資訊.txt」。

- 正式網址：https://waiting2026.github.io/jiaoliao/
- GitHub repo：waiting2026/jiaoliao（原本叫 aaww850525-beep/jiaoliao，帳號改名後同一個 repo），分支 main。推上 main 約 1～3 分鐘 GitHub Pages 自動上線。
- 後台：Google 試算表＋Apps Script 專案「羿萱叫料小幫手」（script.google.com/home → 我的專案），程式碼就是 repo 的 `google-apps-script/Code.gs`。
- 維護者：周小珍（非工程背景），用繁體中文、口語、短句溝通。使用者多半是年紀較大的同事，介面要大字、簡單。

## 本資料夾內容

- `網站原始碼/`：repo 的完整內容（不含 .git）。要接著修改上線，請改用 `git clone https://github.com/waiting2026/jiaoliao.git`，不要拿這份副本重建。
- `後台_Code.gs`：Apps Script 後台程式（和 `網站原始碼/google-apps-script/Code.gs` 相同）。
- `說明_請先看我.md`：給人看的白話說明。
- `tools/rehash_js.py`：部署前一定要跑的快取檔名腳本。
- `版本資訊.txt`：打包日期、commit、最近的修改紀錄。
- `技能/jiaoliao-helper/SKILL.md`＋`技能/jiaoliao-helper.zip`：Claude 技能（修改、測試、上線、打包的規則），zip 可直接上傳到 claude.ai 技能。

## 架構

手機網頁（PWA，可加到主畫面、可離線），登入後才能用；叫料單存在手機 localStorage，有網路時同步到 Google 試算表。

- `index.html`：頁面、CSS、對話框骨架；底部註冊 service worker，`controllerchange` 時自動重新整理。
- `js/1-<hash>.js`：資料。`const CATALOG=[...]`（分類 → 品項 → 規格）、`const IMG={IC,ITEM,CAT,GROUP}`（照片對照）。
- `js/2`：ExcelJS、`js/3`：html2pdf（函式庫，不要改）。
- `js/4`：主程式（`let S=load()`，localStorage key `jiaoliao_v1`；`window.jiaoliaoAppReload` 重新讀資料）。
- `js/5`：加入主畫面提示。
- `js/6`：雲端同步（上傳叫料單、pull 拿回管理員／試算表修改、`jiaoliaoSyncDelete`、工地資料同步）。`SYNC_URL` 是 Apps Script 網頁應用程式網址。
- `js/7`：登入（使用人＋密碼、5 分鐘閒置自動登出、使用者管理）。
- `js/8`：管理員「全部叫料單」（查看、修改、刪除所有人的叫料單）。
- `sw.js`：service worker，cache-first，`FILES` 列出所有要預先快取的檔案（含每張照片）。
- `img/`：約 1300 張商品照片，檔名是內容雜湊。新照片要同時加進 `sw.js` 的 `FILES`。
- `xinban/`：已取消的新版工具，只會轉址回首頁，不要再開發。
- 管理員：`ADMINS=["李羿萱"]`（Code.gs、js/8 都有）。

## 試算表分頁

- `使用者`：姓名（帳號）、密碼、停用、管理員。
- `工地資料`：工地名稱、公司抬頭、交貨地址、停用（打勾＝刪除，取消＝恢復）、工地ID、最後修改。
- `收貨人`：工地、收貨人、電話、刪除（打勾）、最後修改。一個工地可多位收貨人。
- `訂單`：一張叫料單一列，最右「刪除（打勾）」刪整張。
- `明細`：一個品項一列，打勾刪一項；改數量／日期／備註會同步回手機；最下面填 單號＋品名＋數量 會新增品項。
- `統計`：QUERY 公式自動統計（各工地、每月、各材料、各叫料人）。
- `已刪除`：刪除紀錄。
- 每個工地一個分頁（如「竹北緯創」）：QUERY 公式，不能直接改。
- 編輯器可執行的函式：`setup`、`setupSites`、`installEditTrigger`、`clearAllOrders`。

## 一定要遵守的規則

1. **永遠以線上 repo 最新版為基礎修改**，先 git fetch；不要用舊本機副本、舊交接包或這個成品資料夾重建。
2. **沒有周小珍明確說「可以上線」之前，不要推到 main。** 先在分支做、本機測試、截圖給她看。
3. **不要重排或刪除 CATALOG 陣列元素**，新的一律附加在尾端（手機裡舊叫料單靠索引對品項）。「刪除」品項只在 js/4 的 `const H=new Set([...])` 做顯示層隱藏；改名、搬分類、排序也都在顯示層做（搬分類要帶 `src` 原始分類名）。
4. 索引 90 之後的分類（`PVC_NEW_START=90`）預設不顯示，要加 `gg19` 或 `xadd` 旗標。
5. **每次部署前跑 `tools/rehash_js.py`**，否則手機會一直吃舊快取。新增 js 檔要同時加進 index.html 的 script 和 sw.js 的 FILES。
6. PVC另件永遠不要放「90° 異徑彎頭」；「目前工地」選單不要自動跳出；工地名稱字色黑色。
7. 改 CATALOG 時用 `json.JSONDecoder().raw_decode` 讀出、`json.dumps(..., ensure_ascii=False)` 寫回，先確認讀出再寫回和原文完全一致。

## 更新 Google 後台（Code.gs 有改時）

1. 開 script.google.com/home →「羿萱叫料小幫手」。
2. 換成新的 Code.gs，但**保留線上那份的 `SEED_USERS`、`SHEET_ID` 兩行和 `cleanupTest` 函式**，存檔。
3. 「部署」→「管理部署作業」→ 鉛筆「編輯」→ 版本選「建立新版本」→「部署」。**絕對不要按「新增部署作業」**（網址會變，網站會連不到）。
4. 需要新權限時（例如觸發條件），Google 授權畫面要周小珍本人同意。
5. 看「執行項目」確認沒有錯誤。

## 修改與部署流程

```bash
git clone https://github.com/waiting2026/jiaoliao.git && cd jiaoliao
# 1. 改 js（建議用 Python 腳本）
python tools/rehash_js.py        # 2. 更新快取檔名（把腳本放到 repo 根目錄或改 ROOT）
python -m http.server 8791       # 3. 本機測試 http://localhost:8791/（Playwright 390 寬）
git push origin HEAD:main        # 4. 使用者說可以上線後才推
```

測試重點：登入畫面填 `#lgWho`、`#lgPw` 按 `.lg-go`（用 route 攔 script.google.com）；選工地改 `#proj` 並觸發 change；點 `#vMenu .tile` 進分類；`dialog[open] .vrow input` 填數量；`.tab[data-v=order]` 檢查 `#vOrder .line`；確認 console 沒有 pageerror。

## 重新打包成品

`D:\SynologyDrive\周小珍\00.小珍的成品\_打包工具\雙擊打包.bat`：自動抓 repo 最新版，產生 `00.小珍的成品\<YYYYMMDD>_聖和工程工程叫料小幫手(萱)V<版本>\` 資料夾和同名 zip。版本號每打包一次加 1（V1、V2、V3…，換日期也繼續累加）。說明文件的範本在 `_打包工具\文件\`，規則有變要改那裡。
