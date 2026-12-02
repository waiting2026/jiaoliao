# LINE 助理 → 電腦版叫料單 串接說明

LINE 助理判讀完叫料單後，把結果送到「叫料小幫手後台」（同一個 Apps Script 網址），
後台會自動建立一張叫料單。電腦版「叫料紀錄」會出現這張單（單號 `LN…`、綠色 **LINE** 標籤、叫料人「LINE助理」），
右上角鈴鐺也會跳通知。管理員打開核對、按「對照小幫手品名」、再按「儲存修改」就完成；之後可以直接拿去「比價下單」。

## 一、後台設定（只要做一次）

1. 打開試算表 →「擴充功能 → Apps Script」，把 `Code.gs` 換成這個資料夾裡最新的版本，存檔。
2. 上方函式選 `setupLineKey` → 執行 → 下方「執行記錄」會出現 `LINE_KEY = xxxxxxxx`，複製起來（這就是 LINE 助理的通行碼，不要外流）。
3. 「部署 → 管理部署作業 → ✎ 編輯 → 版本：新版本 → 部署」。網址不變。
4. （選做）執行 `testLineOrder` 會建立一張測試單，到電腦版看得到就代表成功，看完刪掉即可。

金鑰外流時執行 `resetLineKey` 換一組新的，再更新到 LINE 助理。

## 二、LINE 助理要送的資料

`POST` 到後台網址（就是 `desktop.html` 裡的 `SYNC_URL`），內容是 JSON：

```json
{
  "action": "lineOrder",
  "key": "貼上 LINE_KEY",
  "from": "傳訊息的師傅名字（選填）",
  "msgId": "LINE 訊息 ID（選填，同一則重送不會重複建單）",
  "order": {
    "site": "工地名稱（寫一部分也可以，會自動對工地名單）",
    "dueDate": "2026-12-05",
    "contact": "收貨人（選填，沒填會帶工地的第一位收貨人）",
    "contactTel": "電話（選填）",
    "note": "備註（選填）",
    "lines": [
      { "name": "牙條", "size": "3分", "spec": "", "unit": "支", "qty": 20, "remark": "" },
      { "name": "球塞閥", "size": "6分", "unit": "個", "qty": 3 }
    ]
  },
  "text": "判讀出來的原文（選填，電腦版可以點開對照）"
}
```

- `order.lines` 有東西就用它；沒有的話，後台會從 `text` 一行一行讀「品名＋數量＋單位」（和電腦版「匯入叫料單 → 貼上文字」同一套讀法），
  所以最簡單的做法是**只送 `text`**，例如：
  ```
  叫料單（信義A7）
  交貨日：12/5
  1. 牙條 3分 20 支
  2. 球塞閥 6分 3 個
  ```
- 數量是 0 或讀不到的品項會略過。
- 回傳 `{"ok":true,"id":"…","no":"LN20261205-103000","site":"信義A7案","n":2}`；
  `unknownSite:true` 代表工地沒對到名單，LINE 助理可以回覆師傅「工地名稱請再確認」。
  失敗時回傳 `{"ok":false,"error":"原因"}`，可以直接回覆給師傅看。

## 三、各種 LINE 助理的寫法

**Google Apps Script（LINE Bot webhook 也寫在 Apps Script）**
```js
function sendToJiaoliao(text, from, msgId) {
  var res = UrlFetchApp.fetch("後台網址", {
    method: "post",
    contentType: "text/plain;charset=utf-8",
    payload: JSON.stringify({ action: "lineOrder", key: "LINE_KEY", text: text, from: from, msgId: msgId }),
    muteHttpExceptions: true
  });
  return JSON.parse(res.getContentText()); // {ok, no, site, n}
}
```

**Make / n8n / Zapier**：加一個「HTTP 請求」模組，Method `POST`、URL 填後台網址、Body 選 Raw / JSON，內容照上面的格式；
要勾「跟隨轉址（Follow redirects）」，Apps Script 會先回 302 轉址。

**Node.js / Python 伺服器**：同樣 POST JSON，記得允許跟隨轉址（`fetch` 預設會跟；Python `requests.post(..., allow_redirects=True)`）。
