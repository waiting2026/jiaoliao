/**
 * LINE 工程助理（Google Apps Script 版，全部免費）
 *
 * 功能：
 *  1. 照片自動存檔：群組/私訊中傳的照片 → Google 雲端「照片/群組名稱/日期」
 *  2. DWG 檔存檔：傳 .dwg 檔 → Google 雲端「DWG檔/群組名稱」（其他檔案存「其他檔案」）
 *  3. 叫料單辨識：先輸入「叫料單」，再傳照片 → 用 Google 免費文字辨識讀出內容，寫入試算表並回覆
 *
 * 需要在「專案設定 → 指令碼屬性」新增：
 *  LINE_TOKEN  = LINE Channel access token（長期）
 *  GEMINI_KEY  = Google AI Studio 免費金鑰（選填，有填叫料單辨識會準很多）
 *
 * 第一次使用請先執行 setup()，會自動建立雲端資料夾與試算表。
 */

// ===== 可調整的設定 =====
var CONFIG = {
  ROOT_FOLDER_NAME: 'LINE助理',
  SHEET_NAME: 'LINE助理_叫料單紀錄',
  ORDER_MODE_MINUTES: 10,          // 輸入「叫料單」後，幾分鐘內傳的照片都會辨識
  AUTO_ORDER: true,                // true = 每張照片自動判斷是不是叫料單（需要 GEMINI_KEY）
  TIMEZONE: 'Asia/Taipei',
  REPLY_ON_PHOTO: false            // true = 每張照片存檔後都回覆（群組內會很吵）
};

// ===== LINE Webhook 入口 =====
function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    (body.events || []).forEach(function (ev) {
      try {
        handleEvent_(ev);
      } catch (err) {
        console.error('處理事件失敗：' + err + '\n' + (err.stack || ''));
        safeReply_(ev, '⚠️ 處理時發生錯誤：' + err.message);
      }
    });
    // 順便把之前 Gemini 沒回應的叫料單重新辨識（每 3 分鐘最多一張）
    try { retryPending_(false); } catch (err) { console.error('重新辨識失敗：' + err); }
    // 每天一次：檢討被人修改過的叫料單，學到的規則下次辨識會用上
    try { learnDaily_(); } catch (err) { console.error('自我學習失敗：' + err); }
  } catch (err) {
    console.error('Webhook 解析失敗：' + err);
  }
  return ContentService.createTextOutput('OK');
}

function doGet() {
  return ContentService.createTextOutput('LINE 助理運作中');
}

function handleEvent_(ev) {
  // 被邀請進群組：立刻把群組名稱寫進對照表
  if (ev.type === 'join') { getSourceName_(ev); return; }
  if (ev.type !== 'message') return;
  if (isDuplicate_(ev.webhookEventId)) return;
  try { getSourceName_(ev); } catch (err) { /* 只是為了寫入對照表 */ }

  var msg = ev.message;
  if (msg.type === 'text') return handleText_(ev, msg.text.trim());
  if (msg.type === 'image') return handleImage_(ev);
  if (msg.type === 'file') return handleFile_(ev);
}

// ===== 文字指令 =====
function handleText_(ev, text) {
  var key = sourceKey_(ev);
  var cache = CacheService.getScriptCache();

  if (handleEditCommand_(ev, text)) return;

  // 回覆（引用）某張照片並打「叫料單」→ 重新把那張照片當叫料單辨識
  var quoted = ev.message && ev.message.quotedMessageId;
  if (quoted && /^(這是|這張是)?叫料單$/.test(text)) return orderFromQuoted_(ev, quoted);

  if (text === '不是叫料單') return undoLastOrder_(ev);

  if (text === '叫料單') {
    cache.put('mode_' + key, 'order', CONFIG.ORDER_MODE_MINUTES * 60);
    return reply_(ev.replyToken, '📋 請傳叫料單照片（可一次多張）。\n' +
      CONFIG.ORDER_MODE_MINUTES + ' 分鐘內傳的照片都會辨識，輸入「結束」可提早結束。');
  }
  if (text === '結束' || text === '取消') {
    if (cache.get('mode_' + key)) {
      cache.remove('mode_' + key);
      return reply_(ev.replyToken, '已結束叫料單模式，之後的照片會存到相簿資料夾。');
    }
    return;
  }
  if (text === '今日照片') {
    var folder = getDailyPhotoFolder_(ev);
    var count = 0, it = folder.getFiles();
    while (it.hasNext()) { it.next(); count++; }
    return reply_(ev.replyToken, '📷 今天已存 ' + count + ' 個檔案：\n' + folder.getUrl());
  }
  if (text === '雲端') {
    return reply_(ev.replyToken, '📁 雲端資料夾：\n' + getRootFolder_().getUrl() +
      '\n\n📊 叫料單試算表：\n' + getSheet_().getParent().getUrl());
  }
  if (text === '說明' || text === '助理') {
    return reply_(ev.replyToken,
      '🤖 LINE 工程助理\n\n' +
      '📷 直接傳照片 → 自動存到雲端（依群組、日期分類）\n' +
      '📋 叫料單照片會自動辨識並產生 Excel\n' +
      '　・沒認出來：長按那張照片「回覆」，打「叫料單」\n' +
      '　・認錯了：打「不是叫料單」取消最近一張\n' +
      '📐 傳 DWG 檔 → 自動存到雲端 DWG 資料夾\n\n' +
      '修改最近一張叫料單：\n' + EDIT_HELP + '\n\n' +
      '其他指令：\n「今日照片」查看今天存了幾張\n「雲端」取得資料夾與試算表連結\n「結束」結束叫料單模式');
  }
  // 其他一般聊天文字不回應，避免在群組干擾
}

// ===== 照片 =====
function handleImage_(ev) {
  var msg = ev.message;
  if (msg.contentProvider && msg.contentProvider.type === 'external') return;

  var blob = getLineContent_(msg.id);
  var time = Utilities.formatDate(new Date(ev.timestamp), CONFIG.TIMEZONE, 'HHmmss');
  var sender = getSenderName_(ev);
  var ext = guessExt_(blob.getContentType(), 'jpg');
  blob.setName(time + '_' + msg.id + '.' + ext);

  var mode = CacheService.getScriptCache().get('mode_' + sourceKey_(ev));
  if (mode === 'order') {
    return processOrderImage_(ev, blob, sender);
  }

  // 自動判斷：是叫料單就辨識，不是就當一般照片存檔
  if (CONFIG.AUTO_ORDER) {
    var rec = recognizeOrder_(blob, { auto: true });
    if (rec.isOrder && rec.items.length) {
      rec.auto = true;
      return processOrderImage_(ev, blob, sender, rec);
    }
  }

  getDailyPhotoFolder_(ev).createFile(blob);
  if (CONFIG.REPLY_ON_PHOTO) reply_(ev.replyToken, '📷 照片已存檔');
}

/** 回覆某張照片打「叫料單」：重新抓那張照片，當叫料單辨識 */
function orderFromQuoted_(ev, quotedId) {
  var blob;
  try {
    blob = getLineContent_(quotedId);
  } catch (err) {
    return reply_(ev.replyToken, '⚠️ 抓不到你回覆的那則訊息（只能回覆照片，而且太久以前的照片 LINE 可能已經刪除）。請重新傳一次照片。');
  }
  if (!/^image\//.test(blob.getContentType() || '')) {
    return reply_(ev.replyToken, '⚠️ 你回覆的不是照片。請長按「叫料單照片」→ 回覆 → 打「叫料單」。');
  }
  var time = Utilities.formatDate(new Date(ev.timestamp), CONFIG.TIMEZONE, 'HHmmss');
  blob.setName(time + '_' + quotedId + '.' + guessExt_(blob.getContentType(), 'jpg'));
  return processOrderImage_(ev, blob, getSenderName_(ev));
}

/** 「不是叫料單」：取消最近一張叫料單（刪總表的列、Excel 移到垃圾桶、照片移回照片資料夾） */
function undoLastOrder_(ev) {
  var st = loadOrderState_(ev);
  if (!st) return reply_(ev.replyToken, '目前沒有可以取消的叫料單。');
  var sheet = getSheet_();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var last = sheet.getLastRow();
    if (last > 1) {
      var urls = sheet.getRange(2, 8, last - 1, 1).getValues();
      for (var r = urls.length - 1; r >= 0; r--) if (urls[r][0] === st.photoUrl) sheet.deleteRow(r + 2);
    }
  } finally { lock.releaseLock(); }
  try { if (st.xlsxId) DriveApp.getFileById(st.xlsxId).setTrashed(true); } catch (err) { console.error(err); }
  try {
    var id = (st.photoUrl.match(/\/d\/([\w-]+)/) || [])[1];
    if (id) DriveApp.getFileById(id).moveTo(getDailyPhotoFolder_({ timestamp: st.ts, source: ev.source }));
  } catch (err) { console.error(err); }
  unqueueRetry_(st.photoUrl);
  syncJiaoliao_(ev, st, true); // 叫料小幫手電腦版：刪掉這張
  PropertiesService.getScriptProperties().deleteProperty('order_' + sourceKey_(ev));
  reply_(ev.replyToken, '↩️ 已取消最近一張叫料單：Excel 已移到垃圾桶，照片改存到一般照片資料夾。');
}

// ===== 檔案（DWG 等） =====
function handleFile_(ev) {
  var msg = ev.message;
  var name = msg.fileName || (msg.id + '.bin');
  var blob = getLineContent_(msg.id);
  var date = Utilities.formatDate(new Date(ev.timestamp), CONFIG.TIMEZONE, 'yyyyMMdd');
  blob.setName(date + '_' + name);

  var isDwg = /\.dwg$/i.test(name);
  var top = isDwg ? 'DWG檔' : '其他檔案';
  var folder = getFolderPath_([top, getSourceName_(ev)]);
  var file = folder.createFile(blob);
  reply_(ev.replyToken, (isDwg ? '📐 DWG 已存檔：' : '📎 檔案已存檔：') + name + '\n' + folder.getUrl());
  return file;
}

// ===== 叫料單辨識（Google 免費文字辨識） =====
function processOrderImage_(ev, blob, sender, rec) {
  var day = Utilities.formatDate(new Date(ev.timestamp), CONFIG.TIMEZONE, 'yyyy-MM-dd');
  var file = getFolderPath_(['叫料單', getSourceName_(ev), day]).createFile(blob);

  rec = rec || recognizeOrder_(blob);
  var items = rec.items;

  var state = { ts: ev.timestamp || Date.now(), sender: sender, photoUrl: file.getUrl(), xlsxId: '', items: items,
    engine: rec.model || rec.engine };
  // Gemini 沒回應、改用一般辨識：先標成「待重新辨識」，之後自動用 Gemini 重跑（一般辨識的結果不送電腦版）
  if (rec.engine === 'drive' && rec.error) state.pending = true;
  writeTotalRows_(ev, state);

  // 依叫料單格式產生一個 Excel 檔，存到「叫料單Excel/日期」
  var xlsx = null, xlsxErr = '';
  try {
    xlsx = createOrderExcel_(ev, items);
    state.xlsxId = xlsx.getId();
  } catch (err) {
    console.error('產生 Excel 失敗：' + err + '\n' + (err.stack || ''));
    xlsxErr = err.message;
  }
  saveOrderState_(ev, state);
  if (state.pending) queueRetry_(ev, state);
  syncJiaoliao_(ev, state); // 叫料小幫手電腦版：自動建立叫料單

  var out = ['✅ 叫料單辨識完成（共 ' + items.length + ' 項）', ''];
  items.forEach(function (it, i) { out.push((i + 1) + '. ' + itemText_(it)); });
  if (!items.length) out.push('（沒有辨識到文字，請確認照片是否清楚、正面拍攝）');
  if (rec.engine === 'gemini') out.push('\n⚠️ 看不清楚的字會以「？」標示，請核對。');
  else if (rec.error) out.push('\n⚠️ 精準辨識暫時失敗（' + rec.error.substring(0, 80) + '），這次改用一般辨識，可能有誤。稍後會自動用精準辨識重跑，結果會更新到試算表、Excel 和電腦版。');
  else out.push('\n⚠️ 目前是一般辨識，手寫字誤差大。設定 GEMINI_KEY 可改用精準辨識。');
  if (xlsx) out.push('\n📄 Excel 叫料單：' + xlsx.getName() + '\n' + xlsx.getUrl());
  else out.push('\n⚠️ Excel 產生失敗：' + xlsxErr);
  out.push('\n✏️ 要修改可直接打：\n' + EDIT_HELP);
  if (rec.auto) out.push('\n🤖 這張是自動判斷為叫料單；如果不是，打「不是叫料單」即可取消。');

  var msg = out.join('\n');
  if (msg.length > 4900) msg = msg.substring(0, 4900) + '\n…（內容過長，完整資料請看試算表）';
  safeReply_(ev, msg);
}

// ===== 精準辨識：Google Gemini（AI Studio 免費金鑰，指令碼屬性 GEMINI_KEY） =====
// 沒有設定金鑰、或 Gemini 失敗（例如超過免費額度）時，自動改用雲端硬碟一般辨識
// [模型, 思考程度]：3.5-flash 不忙時約 1~2 秒且最準（lite 會把「外牙壁虎」讀成「對手壓虎」）；
// 忙線時改用 lite（約 2 秒）。3.1-flash-lite 實測會讀錯數字，不用
var GEMINI_MODELS = [
  ['gemini-3.5-flash', 'minimal'],
  ['gemini-3.5-flash-lite', 'low'],      // minimal 會把 1/2" 讀成 3/8"，low 才準
  ['gemini-flash-lite-latest', 'low'],
  ['gemini-3.7-flash', 'low'],
  ['gemini-3.8-flash', 'low']
];
var LAST_GEMINI_MODEL = '';      // 這次實際用到的模型（寫進修改紀錄，方便比對哪個模型容易錯）
var LAST_GEMINI_IS_ORDER = false; // 自動判斷模式：這張是不是叫料單
var GEMINI_BUSY_SECONDS = 1800;  // 忙線的模型 30 分鐘內先跳過（忙線回應要等約 20 秒，不要一直去試）
var GEMINI_PROMPT = [
  '這是一張台灣水電、管線工程的「叫料單」照片，可能是手寫或印刷。',
  '請只抄寫表格裡的「品項」列，每一列輸出一筆：',
  '- item：品名及規格。照原文完整抄寫，包含尺寸（例如 1/2"、4"、DN50）、壓力等級（例如 10K）、材質等。不要翻譯、不要改寫、不要自己補字。',
  '  item 裡「不要」放數量和單位，也不要放數量前面的 x、×、*。例如照片寫「4" x 60只」：item 是 4"，qty 是 60，unit 是 只。',
  '- qty：數量，只寫數字；沒寫就留空。',
  '- unit：單位（例如 支、個、M、組、片），沒寫就留空。',
  '規則：',
  '1. 只寫照片上真的看得到的字，絕對不要猜測或編造內容。',
  '2. 看不清楚的單一個字用「？」代替；整列都看不清楚就略過那一列。',
  '3. 不要輸出表頭、工程名稱、地址、電話、日期、簽名、頁碼等非品項內容。',
  '4. 依照片由上到下的順序輸出，空白列不要輸出。只有「整列從頭到尾被畫線刪掉」才略過；',
  '   如果只是其中一兩個字寫錯、塗黑或改寫（例如「存水彎」的「水」塗改過），那一列仍然要輸出，塗改的字照改正後的抄，看不出來就用「？」。',
  '5. 同一品項寫成兩行時，合併成一筆。',
  '6. 管材尺寸常是分數英吋：1/2"、3/4"、1-1/4"、1-1/2"、2-1/2"。手寫時常把分數寫成斜線或上下疊的小字（像 ½、¾，看起來可能像 Y2、X2、Y4、%），',
  '   這種要讀成 1/2"、3/4"，不要讀成 1"、2"。分數的分子分母都要抄出來。',
  '7. 常見品名（字跡潦草時可參考，但照片寫什麼就抄什麼）：外牙壁虎、內牙壁虎、套管式壁虎、華司、彈簧華司、螺帽、螺絲、全牙螺桿、',
  '   吊架、C型鋼、角鐵、H型鋼、管束、U型管束、彎頭、三通、異徑接頭、由任、凡而、球閥、止回閥、法蘭、鍍鋅管、不鏽鋼管、PVC管、套管、',
  '   存水彎、P型存水彎（P存）、V型存水彎（V存）、斜T、順T、大小頭、單口、雙口、焊接件。英文字母（V、P、L、T、S、Y、O）要看清楚，不要互相混淆。'
].join('\n');

/**
 * 辨識叫料單，回傳 { engine, items, error, isOrder }
 * opts.auto = true：一般照片自動判斷模式。不是叫料單 isOrder=false；Gemini 失敗時不改用一般辨識（避免每張照片都誤判）
 */
function recognizeOrder_(blob, opts) {
  opts = opts || {};
  if (!blob.getContentType()) blob.setContentType('image/jpeg');
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (opts.auto) {
    if (!key) return { engine: 'none', items: [], isOrder: false };
    try {
      var ai = geminiRetry_(blob, key.trim(), true);
      console.log('自動判斷：' + (LAST_GEMINI_IS_ORDER ? '是叫料單（' + ai.length + ' 項）' : '不是叫料單'));
      return { engine: 'gemini', model: LAST_GEMINI_MODEL, items: ai, isOrder: LAST_GEMINI_IS_ORDER };
    } catch (err) {
      console.error('自動判斷失敗，當一般照片存檔：' + err);
      return { engine: 'none', items: [], isOrder: false, error: String(err.message || err) };
    }
  }
  if (key) {
    try {
      var gi = geminiRetry_(blob, key.trim());
      return { engine: 'gemini', model: LAST_GEMINI_MODEL, items: gi, isOrder: true };
    } catch (err) {
      console.error('Gemini 辨識失敗，改用一般辨識：' + err);
      return { engine: 'drive', items: ocrLines_(blob), error: String(err.message || err) };
    }
  }
  return { engine: 'drive', items: ocrLines_(blob) };
}

/** 一般辨識：每一行一個品項；行尾若有數量（例如「彎頭 1/2" 20支」）就拆出數量與單位 */
function ocrLines_(blob) {
  return ocrImage_(blob).split(/\r?\n/).map(function (s) { return s.trim(); })
    .filter(function (s) { return s.length > 0; })
    .map(parseQty_);
}

var GEMINI_AUTO_PROMPT = [
  '先判斷這張照片是不是「叫料單」：手寫或印刷的材料清單，一行一行列出品名／規格／數量（例如「4" x 60只」）。',
  '工地現場照、施工中照片、管線或設備照片、設計圖、平面圖、聊天截圖、報價單、發票收據、送貨單、型錄頁面，都「不是」叫料單。',
  'is_order 填 true 或 false。不是叫料單時，items 給空陣列，不要抄任何字。',
  '是叫料單時，依照下面規則抄寫：',
  ''
].join('\n');

function geminiBody_(blob, auto) {
  var schemaProps = {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { item: { type: 'STRING' }, qty: { type: 'STRING' }, unit: { type: 'STRING' } },
        required: ['item']
      }
    }
  };
  if (auto) schemaProps.is_order = { type: 'BOOLEAN' };
  return {
    contents: [{ parts: [
      { text: (auto ? GEMINI_AUTO_PROMPT : '') + geminiPrompt_() },
      { inline_data: { mime_type: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) } }
    ] }],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 16000,                // 避免輸出無限重複拖太久
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: schemaProps,
        required: auto ? ['is_order', 'items'] : ['items']
      }
    }
  };
}

function geminiOrder_(blob, key, auto) {
  var body = geminiBody_(blob, auto);
  var cache = CacheService.getScriptCache();
  var lastErr = '';
  // 最近忙線的模型排到最後
  var order = GEMINI_MODELS.filter(function (m) { return !cache.get('gbusy_' + m[0]); })
    .concat(GEMINI_MODELS.filter(function (m) { return cache.get('gbusy_' + m[0]); }));
  for (var i = 0; i < order.length; i++) {
    var model = order[i][0];
    body.generationConfig.thinkingConfig = { thinkingLevel: order[i][1] };
    var t0 = Date.now();
    var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' +
      model + ':generateContent', {
        method: 'post', contentType: 'application/json',
        headers: { 'x-goog-api-key': key },
        payload: JSON.stringify(body), muteHttpExceptions: true
      });
    var code = res.getResponseCode();
    console.log('Gemini ' + model + ' ' + code + '，' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒');
    if (code !== 200) {   // 忙線、額度用完或不支援，就換下一個模型
      console.log(res.getContentText().substring(0, 200));
      if (code === 429 || code >= 500) cache.put('gbusy_' + model, '1', GEMINI_BUSY_SECONDS);
      lastErr += model + (code === 429 ? ' 額度用完' : code >= 500 ? ' 忙線中' : ' 無法使用（' + code + '）') + '；';
      continue;
    }
    var data = JSON.parse(res.getContentText());
    var cand = (data.candidates || [])[0];
    var parts = (cand && cand.content && cand.content.parts) || [];
    var txt = parts.filter(function (p) { return !p.thought; }).map(function (p) { return p.text || ''; }).join('');
    if (cand && cand.finishReason === 'MAX_TOKENS') throw new Error('Gemini 輸出過長被截斷');
    if (!txt) throw new Error('Gemini 沒有回傳內容' + (cand && cand.finishReason ? '（' + cand.finishReason + '）' : ''));
    var json = JSON.parse(txt.replace(/^\s*```(?:json)?\s*/, '').replace(/\s*```\s*$/, ''));
    LAST_GEMINI_MODEL = model;
    LAST_GEMINI_IS_ORDER = auto ? json.is_order === true : true;
    return (json.items || []).map(normItem_).filter(function (it) { return it.item; });
  }
  throw new Error('Gemini 暫時都無法使用：' + lastErr);
}

function normItem_(o) {
  var q = String(o.qty || '').replace(/[，,\s]/g, '');
  var unit = String(o.unit || '').trim();
  var item = String(o.item || '').replace(/\s+/g, ' ').trim();
  // 品名尾巴如果又重複寫了數量（例如「4" x 60」「4" 60只」），拿掉，避免變成「4" x 60 60只」
  if (/^\d+(\.\d+)?$/.test(q)) {
    var num = q.replace('.', '\\.');
    var u = unit ? '|' + unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    var tail = new RegExp('\\s*(?:[xX×*＊]\\s*' + num + '\\s*(?:' + UNIT_RE.slice(1, -1) + u + ')?|\\s' + num + '\\s*(?:' + UNIT_RE.slice(1, -1) + u + '))\\s*$');
    var cut = item.replace(tail, '').trim();
    if (cut) item = cut;
  }
  return { item: item, qty: /^\d+(\.\d+)?$/.test(q) ? Number(q) : q, unit: unit };
}

/** 手動測試：GEMINI_KEY 能不能用 */
function testGemini() {
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!key) { console.log('尚未設定 GEMINI_KEY ❌'); return; }
  var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
    { headers: { 'x-goog-api-key': key.trim() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) { console.log('GEMINI_KEY 有問題 ❌ ' + res.getContentText().substring(0, 300)); return; }
  var names = (JSON.parse(res.getContentText()).models || []).map(function (m) { return m.name.replace('models/', ''); });
  console.log('GEMINI_KEY 可以使用 ✅  可用模型：' + GEMINI_MODELS.map(function (m) { return m[0]; })
    .filter(function (m) { return names.indexOf(m) >= 0; }).join('、'));
  console.log('所有 flash 模型：' + names.filter(function (m) { return /flash/.test(m); }).join('、'));
}

/** 手動測試：每個模型各跑一次，看誰最快最準 */
function testModelSpeed() {
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY').trim();
  var blob = lastOrderPhoto_().getBlob();
  var list = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash', 'gemini-flash-latest'];
  list.forEach(function (m) {
    ['minimal', 'low'].forEach(function (lv) {
      var body = JSON.parse(JSON.stringify(geminiBody_(blob)));
      body.generationConfig.thinkingConfig = { thinkingLevel: lv };
      var t0 = Date.now();
      var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent', {
        method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
        payload: JSON.stringify(body), muteHttpExceptions: true });
      var sec = ((Date.now() - t0) / 1000).toFixed(1);
      var out = res.getResponseCode() + ' ';
      try {
        var d = JSON.parse(res.getContentText());
        var txt = d.candidates[0].content.parts.filter(function (p) { return !p.thought; }).map(function (p) { return p.text; }).join('');
        out += JSON.parse(txt).items.map(normItem_).map(itemText_).join(' / ');
      } catch (e) { out += res.getContentText().substring(0, 120); }
      console.log(m + ' [' + lv + '] ' + sec + ' 秒：' + out);
    });
  });
}

/** 手動測試：自動判斷模式，用最近的叫料單照片和最近幾張一般照片各試一次 */
function testAutoDetect() {
  var photos = [];
  (function walk(folder) {
    var fs = folder.getFiles();
    while (fs.hasNext()) { var f = fs.next(); if (/^image\//.test(f.getMimeType())) photos.push(f); }
    var sub = folder.getFolders();
    while (sub.hasNext()) walk(sub.next());
  })(getFolderPath_(['照片']));
  photos.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  var sample = photos.length > 8 ? photos.slice(0, 3).concat(photos.slice(-5)) : photos;
  var list = [['叫料單', lastOrderPhoto_()]].concat(sample.map(function (f) { return ['照片資料夾', f]; }));
  list.forEach(function (p) {
    if (!p[1]) return;
    var t0 = Date.now();
    var r = recognizeOrder_(p[1].getBlob(), { auto: true });
    console.log(p[0] + ' ' + p[1].getName() + ' → ' + (r.isOrder ? '判斷為叫料單（' + r.items.length + ' 項）' : '判斷為一般照片') +
      '，' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒' + (r.error ? '，錯誤：' + r.error : ''));
  });
}

/** 手動測試：明顯不是叫料單的圖片（隨機風景照、長條圖），應該都判斷為一般照片 */
function testAutoDetectNegative() {
  var blobs = [1, 2, 3].map(function (i) {
    return UrlFetchApp.fetch('https://picsum.photos/seed/linebot' + i + '/800/600').getBlob().setContentType('image/jpeg').setName('風景照' + i);
  });
  var data = Charts.newDataTable().addColumn(Charts.ColumnType.STRING, '月').addColumn(Charts.ColumnType.NUMBER, '數量')
    .addRow(['1月', 10]).addRow(['2月', 25]).addRow(['3月', 18]).build();
  blobs.push(Charts.newColumnChart().setDataTable(data).setTitle('每月叫料張數').build().getAs('image/png').setName('長條圖'));
  blobs.forEach(function (b) {
    var r = recognizeOrder_(b, { auto: true });
    console.log(b.getName() + ' → ' + (r.isOrder ? '判斷為叫料單（' + r.items.length + ' 項）❌' : '判斷為一般照片 ✅') + (r.error ? '，錯誤：' + r.error : ''));
  });
}

function lastOrderPhoto_() {
  var newest = null;
  (function walk(folder) {
    var fs = folder.getFiles();
    while (fs.hasNext()) {
      var f = fs.next();
      if (/^image\//.test(f.getMimeType()) && (!newest || f.getDateCreated() > newest.getDateCreated())) newest = f;
    }
    var sub = folder.getFolders();
    while (sub.hasNext()) walk(sub.next());
  })(getFolderPath_(['叫料單']));
  return newest;
}

/** 手動測試：用最近一張叫料單照片重新辨識，比較兩種辨識結果 */
function testLastOrderPhoto() {
  var newest = null;
  (function walk(folder) {
    var fs = folder.getFiles();
    while (fs.hasNext()) {
      var f = fs.next();
      if (/^image\//.test(f.getMimeType()) && (!newest || f.getDateCreated() > newest.getDateCreated())) newest = f;
    }
    var sub = folder.getFolders();
    while (sub.hasNext()) walk(sub.next());
  })(getFolderPath_(['叫料單']));
  if (!newest) { console.log('叫料單資料夾裡沒有照片'); return; }
  console.log('照片：' + newest.getName());
  var t0 = Date.now();
  var r = recognizeOrder_(newest.getBlob());
  console.log('花了 ' + Math.round((Date.now() - t0) / 1000) + ' 秒，辨識方式：' + r.engine + (r.error ? '（Gemini 失敗：' + r.error + '）' : ''));
  r.items.forEach(function (it, i) { console.log((i + 1) + '. ' + itemText_(it)); });
}

/** 上傳檔案並轉成 Google 格式（文件或試算表），回傳新檔案 ID */
function uploadConvert_(blob, targetMime, name) {
  var token = ScriptApp.getOAuthToken();
  var boundary = 'xxLINEUPxx' + Date.now();
  var meta = JSON.stringify({ name: name, mimeType: targetMime });
  var payload = Utilities.newBlob(
    '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta + '\r\n' +
    '--' + boundary + '\r\nContent-Type: ' + (blob.getContentType() || 'application/octet-stream') + '\r\n\r\n'
  ).getBytes()
    .concat(blob.getBytes())
    .concat(Utilities.newBlob('\r\n--' + boundary + '--').getBytes());

  var res = UrlFetchApp.fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'post',
      contentType: 'multipart/related; boundary=' + boundary,
      headers: { Authorization: 'Bearer ' + token },
      payload: payload,
      muteHttpExceptions: true
    });
  if (res.getResponseCode() !== 200) throw new Error('上傳轉換失敗：' + res.getContentText());
  return JSON.parse(res.getContentText()).id;
}

/** 把圖片上傳成 Google 文件（自動文字辨識），讀出文字後刪除暫存文件 */
function ocrImage_(blob) {
  var token = ScriptApp.getOAuthToken();
  if (!blob.getContentType()) blob.setContentType('image/jpeg');
  var docId = uploadConvert_(blob, 'application/vnd.google-apps.document', 'OCR暫存_' + Date.now());

  try {
    var exp = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + docId +
      '/export?mimeType=text/plain', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    if (exp.getResponseCode() !== 200) throw new Error('讀取辨識結果失敗：' + exp.getContentText());
    return exp.getContentText('UTF-8').replace(/^﻿/, '');
  } finally {
    try { DriveApp.getFileById(docId).setTrashed(true); } catch (err) { /* 忽略 */ }
  }
}

/** 從一行文字拆出「品項、數量、單位」，拆不出來就整行當品項 */
function parseQty_(line) {
  var m = line.match(/^(.*?)[\s　:：xX×*＊]*(\d+(?:\.\d+)?)\s*(支|個|只|M|m|米|公尺|組|套|片|顆|條|箱|包|台|式|尺|捲|卷|桶|罐|KG|kg|公斤|pcs|PCS)?\s*$/);
  if (m && m[1]) return { item: m[1].trim(), qty: Number(m[2]), unit: m[3] || '' };
  return { item: line, qty: '', unit: '' };
}

/** 顯示用：品項 數量單位 */
function itemText_(it) {
  return it.item + (it.qty !== '' && it.qty !== undefined ? ' ' + it.qty + (it.unit || '') : '');
}

// ===== 在 LINE 修改叫料單品項（新增 / 修改 / 刪除） =====
var EDIT_HELP =
  '「清單」看目前品項\n' +
  '「改 3 鍍鋅彎頭 1/2\" 20個」修改第3項\n' +
  '「改 3 30」只改第3項數量\n' +
  '「加 鍍鋅三通 3/4\" 10個」新增一項\n' +
  '「刪 2」刪除第2項（可多項：刪 2 5）';
var UNIT_RE = '(支|個|只|M|m|米|公尺|組|套|片|顆|條|箱|包|台|式|尺|捲|卷|桶|罐|KG|kg|公斤|pcs|PCS)';
var ORDER_STATE_DAYS = 14;   // 幾天內的叫料單可以修改

function saveOrderState_(ev, state) {
  PropertiesService.getScriptProperties().setProperty('order_' + sourceKey_(ev), JSON.stringify(state));
}

function loadOrderState_(ev) {
  var s = PropertiesService.getScriptProperties().getProperty('order_' + sourceKey_(ev));
  if (!s) return null;
  var st = JSON.parse(s);
  if (Date.now() - st.ts > ORDER_STATE_DAYS * 86400000) return null;
  return st;
}

/** 處理修改指令；是修改指令就回傳 true */
function handleEditCommand_(ev, text) {
  var t = text.replace(/\s+/g, ' ').trim(), m, op = null;
  if (t === '清單' || t === '叫料清單') op = { type: 'list' };
  else if ((m = t.match(/^(?:修改|改)\s*(\d+)\s*[:：.、]?\s*(.+)$/))) op = { type: 'edit', n: Number(m[1]), text: m[2] };
  else if ((m = t.match(/^(?:新增|加)\s*[:：]?\s*(.+)$/)) && (/^新增/.test(t) || /\d/.test(m[1]))) op = { type: 'add', text: m[1] };
  else if ((m = t.match(/^(?:刪除|刪)\s*([\d\s,，、]+)$/))) op = { type: 'del', nums: m[1].split(/[\s,，、]+/).filter(String).map(Number) };
  if (!op) return false;

  var st = loadOrderState_(ev);
  if (!st) {
    reply_(ev.replyToken, '目前沒有可以修改的叫料單（' + ORDER_STATE_DAYS + ' 天內）。請先輸入「叫料單」再傳照片。');
    return true;
  }
  if (st.pending && op.type !== 'list') { st.pending = false; unqueueRetry_(st.photoUrl); } // 自己改了就不再自動重跑
  var items = st.items, n = items.length, msg = '';
  var logs = [];   // [動作, 項次, 原本內容, 修改後內容]

  if (op.type === 'list') {
    return replyOrder_(ev, st, '📋 目前叫料單（共 ' + n + ' 項）'), true;
  }
  if (op.type === 'edit') {
    if (op.n < 1 || op.n > n) { reply_(ev.replyToken, '沒有第 ' + op.n + ' 項，目前共 ' + n + ' 項。'); return true; }
    var it = items[op.n - 1], before = itemText_(it);
    var q = op.text.match(new RegExp('^(\\d+(?:\\.\\d+)?)\\s*' + UNIT_RE + '?$'));
    if (q) { it.qty = Number(q[1]); if (q[2]) it.unit = q[2]; }   // 只改數量（和單位）
    else items[op.n - 1] = parseQty_(op.text);
    logs.push([q ? '改數量' : '修改', op.n, before, itemText_(items[op.n - 1])]);
    msg = '✏️ 已修改第 ' + op.n + ' 項';
  } else if (op.type === 'add') {
    items.push(parseQty_(op.text));
    logs.push(['新增（漏抓）', items.length, '', itemText_(items[items.length - 1])]);
    msg = '➕ 已新增第 ' + items.length + ' 項';
  } else if (op.type === 'del') {
    var bad = op.nums.filter(function (k) { return k < 1 || k > n; });
    if (bad.length) { reply_(ev.replyToken, '沒有第 ' + bad.join('、') + ' 項，目前共 ' + n + ' 項。'); return true; }
    op.nums.sort(function (a, b) { return b - a; })
      .filter(function (k, i, arr) { return arr.indexOf(k) === i; })
      .forEach(function (k) {
        logs.push(['刪除（多抓）', k, itemText_(items[k - 1]), '']);
        items.splice(k - 1, 1);
      });
    msg = '🗑️ 已刪除第 ' + op.nums.join('、') + ' 項（後面的項次已重新編號）';
  }
  try { logEdits_(ev, st, logs); } catch (err) { console.error('寫入修改紀錄失敗：' + err); }

  // 更新 Excel（同一個檔案、連結不變）、總表、狀態
  var fakeEv = { timestamp: st.ts, source: ev.source };
  try {
    var f = createOrderExcel_(fakeEv, items, st.xlsxId);
    st.xlsxId = f.getId();
  } catch (err) {
    console.error('更新 Excel 失敗：' + err + '\n' + (err.stack || ''));
    msg += '\n⚠️ Excel 更新失敗：' + err.message;
  }
  try { writeTotalRows_(fakeEv, st); } catch (err) { console.error('更新總表失敗：' + err); }
  saveOrderState_(ev, st);
  syncJiaoliao_(ev, st); // 叫料小幫手電腦版：同一張單跟著更新
  replyOrder_(ev, st, msg + '（共 ' + items.length + ' 項）');
  return true;
}

function replyOrder_(ev, st, title) {
  var out = [title, ''];
  st.items.forEach(function (it, i) { out.push((i + 1) + '. ' + itemText_(it)); });
  if (!st.items.length) out.push('（沒有品項）');
  if (st.xlsxId) out.push('\n📄 Excel：' + DriveApp.getFileById(st.xlsxId).getUrl());
  var msg = out.join('\n');
  if (msg.length > 4900) msg = msg.substring(0, 4900) + '\n…（內容過長，請看 Excel）';
  safeReply_(ev, msg);
}

/** 總表：先刪掉這張叫料單原本的列，再寫入目前品項 */
function writeTotalRows_(ev, st) {
  var sheet = getSheet_();
  var src = getSourceName_(ev);   // 在上鎖前取得，避免重複上鎖
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var last = sheet.getLastRow();
    if (last > 1) {
      var urls = sheet.getRange(2, 8, last - 1, 1).getValues();
      for (var r = urls.length - 1; r >= 0; r--) {
        if (urls[r][0] === st.photoUrl) sheet.deleteRow(r + 2);
      }
    }
    var now = Utilities.formatDate(new Date(st.ts), CONFIG.TIMEZONE, 'yyyy/MM/dd HH:mm');
    var rows = st.items.map(function (it) {
      return [now, src, st.sender, it.item, it.qty, it.unit, itemText_(it), st.photoUrl];
    });
    if (rows.length) sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
  try { ensureSiteTab_(sheet.getParent(), src); } catch (err) { console.error('建立工地分頁失敗：' + err); }
}

// ===== 試算表分頁：每個工地一頁（自動統計）、工地總覽、修改紀錄 =====
var DETAIL_TAB = '叫料明細';
var OVERVIEW_TAB = '工地總覽';
var EDIT_LOG_TAB = '修改紀錄';

function siteTabName_(src) {
  return String(src).replace(/[\[\]*?\/\\:'"]/g, '_').substring(0, 90);
}

/** 工地分頁：左邊「品項統計」（同品項同單位加總），右邊「叫料明細」；都用公式從「叫料明細」自動帶出 */
function ensureSiteTab_(ss, src, force) {
  var name = siteTabName_(src);
  if (!name || name === DETAIL_TAB || name === OVERVIEW_TAB || name === EDIT_LOG_TAB || LEARN_TABS.indexOf(name) >= 0) return;
  var sh = ss.getSheetByName(name);
  if (sh && !force) return;
  ensureOverviewTab_(ss);
  if (!sh) sh = ss.insertSheet(name);
  var site = String(src).replace(/"/g, '');
  var D = "'" + DETAIL_TAB + "'!A:H";
  sh.getRange('A1').setValue('📊 品項統計（同品項、同單位加總）');
  sh.getRange('G1').setValue('📋 叫料明細（新的在上面）');
  sh.getRange('A2').setFormula('=IFERROR(QUERY(' + D + ',"select D, F, sum(E), count(D) where B = ""' + site +
    '"" and D is not null group by D, F order by D label D \'品項\', F \'單位\', sum(E) \'總數量\', count(D) \'叫料次數\'",1),"（還沒有資料）")');
  sh.getRange('G2').setFormula('=IFERROR(QUERY(' + D + ',"select A, C, D, E, F, H where B = ""' + site +
    '"" order by A desc label A \'時間\', C \'傳送者\', D \'品項\', E \'數量\', F \'單位\', H \'照片\' format A \'yyyy/mm/dd hh:mm\'",1),"（還沒有資料）")');
  sh.getRange('A1:L1').setFontWeight('bold');
  sh.getRange('A2:L2').setFontWeight('bold').setBackground('#d9ead3');
  sh.setFrozenRows(2);
  sh.setColumnWidth(1, 260); sh.setColumnWidth(9, 260);
  sh.getRange('G3:G').setNumberFormat('yyyy/mm/dd hh:mm'); sh.setColumnWidth(7, 130);
}

/** 工地總覽：每個工地的品項筆數、總數量、最近叫料時間 */
function ensureOverviewTab_(ss, force) {
  var sh = ss.getSheetByName(OVERVIEW_TAB);
  if (sh && !force) return;
  if (!sh) sh = ss.insertSheet(OVERVIEW_TAB, 1);
  sh.getRange('A1').setValue('🏗️ 各工地叫料總覽（點下方分頁看各工地明細與統計）');
  sh.getRange('A2').setFormula('=IFERROR(QUERY(\'' + DETAIL_TAB + '\'!A:H,"select B, count(D), max(A) where B is not null ' +
    'group by B order by max(A) desc label B \'工地\', count(D) \'品項筆數\', max(A) \'最近叫料\' format max(A) \'yyyy/mm/dd hh:mm\'",1),"（還沒有資料）")');
  sh.getRange('A1').setFontWeight('bold');
  sh.getRange('A2:C2').setFontWeight('bold').setBackground('#d9ead3');
  sh.setFrozenRows(2);
  sh.setColumnWidth(1, 260);
  sh.getRange('C3:C').setNumberFormat('yyyy/mm/dd hh:mm'); sh.setColumnWidth(3, 130);
}

function getEditLogSheet_(ss) {
  var sh = ss.getSheetByName(EDIT_LOG_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(EDIT_LOG_TAB);
  sh.appendRow(['修改時間', '工地', '修改者', '動作', '項次', '原本（辨識結果）', '修改後', '辨識模型', '叫料單時間', '原始照片']);
  sh.setFrozenRows(1);
  sh.getRange('1:1').setFontWeight('bold').setBackground('#fce5cd');
  sh.setColumnWidth(6, 260); sh.setColumnWidth(7, 260);
  return sh;
}

/** 把在 LINE 改過的品項記下來，之後用來比對哪些字容易辨識錯 */
function logEdits_(ev, st, logs) {
  if (!logs.length) return;
  var sh = getEditLogSheet_(getSheet_().getParent());
  var now = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy/MM/dd HH:mm');
  var orderTime = Utilities.formatDate(new Date(st.ts), CONFIG.TIMEZONE, 'yyyy/MM/dd HH:mm');
  var src = getSourceName_(ev), who = getSenderName_(ev);
  var rows = logs.map(function (l) {
    return [now, src, who, l[0], l[1], l[2], l[3], st.engine || '', orderTime, st.photoUrl];
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}

/** 手動執行一次：替現有資料建立（或重設公式）各工地分頁、工地總覽、修改紀錄 */
function buildSiteTabs() {
  var detail = getSheet_(), ss = detail.getParent();
  ensureOverviewTab_(ss, true);
  getEditLogSheet_(ss);
  var last = detail.getLastRow();
  var names = last > 1 ? detail.getRange(2, 2, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  names.filter(function (n, i) { return n && names.indexOf(n) === i; }).forEach(function (n) { ensureSiteTab_(ss, n, true); });
  console.log('完成：' + ss.getUrl());
  console.log('分頁：' + ss.getSheets().map(function (s) { return s.getName(); }).join('、'));
}

// ===== 叫料單 Excel（依「叫料單格式.xlsx」） =====
var XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
var ORDER_FIRST_ROW = 13;   // 品項第一列
var ORDER_LAST_ROW = 44;    // 品項最後一列（超過會自動插入列）
// 上方欄位：先清空，再依「群組對照表」填入
var ORDER_HEADER_CLEAR = ['B5', 'B7', 'G7', 'H7', 'G8', 'H8', 'B10', 'B11', 'G10', 'G11'];

// ===== 群組對照表（LINE群組名稱 → 叫料單上方資料） =====
var MAP_SHEET_NAME = 'LINE助理_群組對照表';
// [欄位名稱, 叫料單儲存格, 說明]
var MAP_COLUMNS = [
  ['LINE群組名稱', '', '助理看到新群組會自動加一列，請勿修改這一欄'],
  ['工程名稱', 'B5', ''],
  ['交貨方式', 'B6', '填 工務所、工地 或 自取（會自動打勾）'],
  ['交貨地點', 'B7', ''],
  ['收貨人1', 'G7', ''],
  ['收貨人1電話', 'G8', ''],
  ['收貨人2', 'H7', ''],
  ['收貨人2電話', 'H8', ''],
  ['廠商名稱', 'B10', ''],
  ['廠商名稱第二行', 'B11', '廠商名稱下面那一格，可不填'],
  ['公司電話', 'G10', ''],
  ['公司傳真', 'G11', ''],
  ['抬頭（公司名稱）', 'A1', '叫料單最上面的公司名稱。空白就用範本原本的「聖和工程有限公司」']
];

function getMappingSheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('MAP_SHEET_ID');
  if (id) {
    try { return SpreadsheetApp.openById(id).getSheets()[0]; } catch (err) { /* 被刪除就重建 */ }
  }
  var ss = SpreadsheetApp.create(MAP_SHEET_NAME);
  DriveApp.getFileById(ss.getId()).moveTo(getRootFolder_());
  props.setProperty('MAP_SHEET_ID', ss.getId());

  var sh = ss.getSheets()[0];
  sh.setName('對照表');
  sh.getRange(1, 1, 1, MAP_COLUMNS.length).setValues([MAP_COLUMNS.map(function (c) { return c[0]; })])
    .setFontWeight('bold').setBackground('#d9ead3');
  sh.getRange(1, 1).setBackground('#fce5cd');
  sh.setFrozenRows(1);
  sh.setFrozenColumns(1);
  sh.setColumnWidth(1, 220);
  for (var i = 2; i <= MAP_COLUMNS.length; i++) sh.setColumnWidth(i, 130);
  sh.getRange('C2:C500').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['工務所', '工地', '自取'], true).setAllowInvalid(false).build());
  sh.getRange('A:M').setNumberFormat('@');   // 電話保留開頭的 0

  var help = ss.insertSheet('說明');
  help.getRange(1, 1, 1, 3).setValues([['欄位', '填到叫料單哪一格', '說明']]).setFontWeight('bold');
  help.getRange(2, 1, MAP_COLUMNS.length, 3).setValues(MAP_COLUMNS);
  help.autoResizeColumns(1, 3);
  return sh;
}

/** 手動執行：對照表補上新增的欄位（例如「抬頭」），並更新「說明」分頁；不會動到已填的資料 */
function upgradeMappingSheet() {
  var sh = getMappingSheet_(), ss = sh.getParent();
  if (sh.getMaxColumns() < MAP_COLUMNS.length) sh.insertColumnsAfter(sh.getMaxColumns(), MAP_COLUMNS.length - sh.getMaxColumns());
  var head = sh.getRange(1, 1, 1, MAP_COLUMNS.length).getValues()[0];
  MAP_COLUMNS.forEach(function (c, i) {
    var cur = String(head[i]).trim();
    if (cur === c[0]) return;
    if (cur) throw new Error('第 ' + (i + 1) + ' 欄表頭是「' + cur + '」，和程式預期的「' + c[0] + '」不同，請先確認');
    sh.getRange(1, i + 1).setValue(c[0]).setFontWeight('bold').setBackground('#d9ead3');
    sh.setColumnWidth(i + 1, 200);
    sh.getRange(2, i + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
    console.log('新增欄位：' + c[0] + '（第 ' + (i + 1) + ' 欄）');
  });
  var help = ss.getSheetByName('說明') || ss.insertSheet('說明');
  help.clear();
  help.getRange(1, 1, 1, 3).setValues([['欄位', '填到叫料單哪一格', '說明']]).setFontWeight('bold');
  help.getRange(2, 1, MAP_COLUMNS.length, 3).setValues(MAP_COLUMNS);
  help.autoResizeColumns(1, 3);
  console.log('對照表：' + ss.getUrl());
}

/** 新的群組/私訊名稱自動加到對照表第一欄 */
function ensureInMapping_(name) {
  var sh = getMappingSheet_();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var last = sh.getLastRow();
    var names = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    if (names.indexOf(name) < 0) sh.appendRow([name]);
  } finally {
    lock.releaseLock();
  }
}

/** 依名稱找對照表那一列，找不到回傳 null */
function lookupMapping_(name) {
  var sh = getMappingSheet_();
  var last = sh.getLastRow();
  if (last < 2) return null;
  var rows = sh.getRange(2, 1, last - 1, MAP_COLUMNS.length).getDisplayValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === name) return rows[i];
  }
  return null;
}

/** 把對照表資料填到叫料單上方 */
function fillOrderHeader_(sh, row) {
  MAP_COLUMNS.forEach(function (col, i) {
    var cell = col[1], v = String(row[i] || '').trim();
    if (!cell || !v) return;
    if (cell === 'B6') {
      v = ['工務所', '工地', '自取'].map(function (o) { return (o === v ? '█' : '□') + o; }).join('  ');
    }
    sh.getRange(cell).setValue(v);
  });
}

/** 範本：雲端「LINE助理/範本/叫料單格式.xlsx」（要換格式，直接換掉這個檔案即可） */
function getTemplateBlob_() {
  var it = getFolderPath_(['範本']).getFilesByName('叫料單格式.xlsx');
  if (!it.hasNext()) throw new Error('找不到範本，請把「叫料單格式.xlsx」上傳到雲端「LINE助理/範本」資料夾');
  return it.next().getBlob();
}

/** 民國日期，例如 115-11-26 */
function rocDate_(d) {
  var p = Utilities.formatDate(d, CONFIG.TIMEZONE, 'yyyy-MM-dd').split('-');
  return (Number(p[0]) - 1911) + '-' + p[1] + '-' + p[2];
}

/** 把品項填進叫料單格式，存成 Excel 到「叫料單Excel/日期」；有 existingId 就覆蓋該檔（連結不變） */
function createOrderExcel_(ev, items, existingId) {
  var when = new Date(ev.timestamp || Date.now());
  var ymd = Utilities.formatDate(when, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  var p = ymd.split('-');
  var token = ScriptApp.getOAuthToken();

  var tpl = getTemplateBlob_().setContentType(XLSX_MIME);
  var id = uploadConvert_(tpl, 'application/vnd.google-apps.spreadsheet', '叫料單暫存_' + Date.now());
  try {
    var sh = SpreadsheetApp.openById(id).getSheets()[0];
    sh.setName(rocDate_(when));
    ORDER_HEADER_CLEAR.forEach(function (a) { sh.getRange(a).clearContent(); });
    var srcName = getSourceName_(ev);
    var mapRow = lookupMapping_(srcName);
    if (mapRow) fillOrderHeader_(sh, mapRow);
    else ensureInMapping_(srcName);
    // 訂貨日期：直接寫 Excel 日期序號，避免時區差一天
    var serial = (Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])) - Date.UTC(1899, 11, 30)) / 86400000;
    sh.getRange('G5').setValue(serial);

    var cap = ORDER_LAST_ROW - ORDER_FIRST_ROW + 1;
    if (items.length > cap) sh.insertRowsAfter(ORDER_LAST_ROW, items.length - cap);
    sh.getRange(ORDER_FIRST_ROW, 1, Math.max(cap, items.length), 9).clearContent();

    // A 項次、B 品名及規格、C 單位、D 數量
    var vals = items.map(function (q, i) {
      return [i + 1, q.item, q.unit, q.qty];
    });
    if (vals.length) sh.getRange(ORDER_FIRST_ROW, 1, vals.length, 4).setValues(vals);
    SpreadsheetApp.flush();

    var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id +
      '/export?mimeType=' + encodeURIComponent(XLSX_MIME),
      { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error('Excel 匯出失敗：' + res.getContentText());

    if (existingId) {
      var up = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files/' + existingId + '?uploadType=media', {
        method: 'patch', contentType: XLSX_MIME, payload: res.getBlob().getBytes(),
        headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
      });
      if (up.getResponseCode() !== 200) throw new Error('Excel 覆蓋失敗：' + up.getContentText());
      return DriveApp.getFileById(existingId);
    }

    var name = '叫料單_' + Utilities.formatDate(when, CONFIG.TIMEZONE, 'yyyyMMdd_HHmmss') + '.xlsx';
    return getFolderPath_(['叫料單Excel', ymd]).createFile(res.getBlob().setName(name));
  } finally {
    try { DriveApp.getFileById(id).setTrashed(true); } catch (err) { /* 忽略 */ }
  }
}

/** 手動測試：用假資料產生一個 Excel，確認格式正確 */
function testExcel() {
  var fakeEv = { timestamp: Date.now(), source: { type: 'user', userId: 'test' } };
  CacheService.getScriptCache().put('src_test', '測試', 600);
  var f = createOrderExcel_(fakeEv, ['法蘭墊片EPDM JIS 10K 4" 18片', '鍍鋅彎頭 1/2" 20個', '看不清楚的一行'].map(parseQty_));
  console.log('測試 Excel：' + f.getUrl());
}

// ===== LINE API =====
function lineToken_() {
  var t = PropertiesService.getScriptProperties().getProperty('LINE_TOKEN');
  if (!t) throw new Error('尚未設定 LINE_TOKEN（指令碼屬性）');
  return t;
}

function lineGet_(url) {
  var res = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + lineToken_() }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('LINE API ' + res.getResponseCode() + '：' + res.getContentText());
  return res;
}

function getLineContent_(messageId) {
  return lineGet_('https://api-data.line.me/v2/bot/message/' + messageId + '/content').getBlob();
}

function reply_(replyToken, text) {
  var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + lineToken_() },
    payload: JSON.stringify({ replyToken: replyToken, messages: [{ type: 'text', text: text }] }),
    muteHttpExceptions: true
  });
  return res.getResponseCode() === 200;
}

/** 先用免費的 reply；若處理太久導致 reply token 過期，改用 push（會占用每月訊息額度） */
function safeReply_(ev, text) {
  if (ev.replyToken && reply_(ev.replyToken, text)) return;
  var to = ev.source.groupId || ev.source.roomId || ev.source.userId;
  UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + lineToken_() },
    payload: JSON.stringify({ to: to, messages: [{ type: 'text', text: text }] }),
    muteHttpExceptions: true
  });
}

/** 傳送者名稱（快取 6 小時） */
function getSenderName_(ev) {
  var s = ev.source, uid = s.userId;
  if (!uid) return '未知';
  var cache = CacheService.getScriptCache();
  var ck = 'name_' + (s.groupId || s.roomId || '') + '_' + uid;
  var name = cache.get(ck);
  if (name) return name;
  try {
    var url = s.groupId ? 'https://api.line.me/v2/bot/group/' + s.groupId + '/member/' + uid
      : s.roomId ? 'https://api.line.me/v2/bot/room/' + s.roomId + '/member/' + uid
      : 'https://api.line.me/v2/bot/profile/' + uid;
    name = JSON.parse(lineGet_(url).getContentText()).displayName || '未知';
  } catch (err) {
    name = '未知';
  }
  cache.put(ck, name, 21600);
  return name;
}

/** 來源名稱：群組名稱，或「個人_名字」（快取 6 小時） */
function getSourceName_(ev) {
  var s = ev.source;
  var cache = CacheService.getScriptCache();
  var ck = 'src_' + sourceKey_(ev);
  var name = cache.get(ck);
  if (name) return name;
  if (s.type === 'group') {
    try {
      name = JSON.parse(lineGet_('https://api.line.me/v2/bot/group/' + s.groupId + '/summary').getContentText()).groupName;
    } catch (err) { name = '群組_' + s.groupId.slice(-6); }
  } else if (s.type === 'room') {
    name = '聊天室_' + s.roomId.slice(-6);
  } else {
    name = '個人_' + getSenderName_(ev);
  }
  name = sanitize_(name);
  try { ensureInMapping_(name); } catch (err) { console.error('寫入對照表失敗：' + err); }
  cache.put(ck, name, 21600);
  return name;
}

function sourceKey_(ev) {
  var s = ev.source;
  return s.groupId || s.roomId || s.userId;
}

// ===== Google 雲端 =====
function getRootFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('ROOT_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* 被刪除就重建 */ }
  }
  var folder = DriveApp.createFolder(CONFIG.ROOT_FOLDER_NAME);
  props.setProperty('ROOT_FOLDER_ID', folder.getId());
  return folder;
}

/** 依路徑取得（或建立）子資料夾，例如 ['照片', '湖口N1群組', '2026-11-26'] */
function getFolderPath_(parts) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var folder = getRootFolder_();
    parts.forEach(function (p) {
      var it = folder.getFoldersByName(p);
      folder = it.hasNext() ? it.next() : folder.createFolder(p);
    });
    return folder;
  } finally {
    lock.releaseLock();
  }
}

function getDailyPhotoFolder_(ev) {
  var day = Utilities.formatDate(new Date(ev.timestamp || Date.now()), CONFIG.TIMEZONE, 'yyyy-MM-dd');
  return getFolderPath_(['照片', getSourceName_(ev), day]);
}

function getSheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SHEET_ID');
  var ss = null;
  if (id) {
    try { ss = SpreadsheetApp.openById(id); } catch (err) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create(CONFIG.SHEET_NAME);
    DriveApp.getFileById(ss.getId()).moveTo(getRootFolder_());
    props.setProperty('SHEET_ID', ss.getId());
    var sh = ss.getSheets()[0];
    sh.setName('叫料明細');
    sh.appendRow(['紀錄時間', '來源群組', '傳送者', '品項', '數量', '單位', '辨識原文', '原始照片']);
    sh.setFrozenRows(1);
    sh.getRange('1:1').setFontWeight('bold').setBackground('#d9ead3');
  }
  return ss.getSheetByName(DETAIL_TAB) || ss.getSheets()[0];
}

// ===== 小工具 =====
function isDuplicate_(eventId) {
  if (!eventId) return false;
  var cache = CacheService.getScriptCache();
  if (cache.get('ev_' + eventId)) return true;
  cache.put('ev_' + eventId, '1', 3600);
  return false;
}

function sanitize_(s) {
  return String(s || '').replace(/[\\\/:*?"<>|\r\n]/g, '_').substring(0, 60);
}

function guessExt_(contentType, def) {
  var map = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };
  return map[contentType] || def;
}

// ===== 手動執行用 =====

/** 第一次使用：建立資料夾與試算表，並在「執行紀錄」顯示連結 */
function setup() {
  var root = getRootFolder_();
  var sheet = getSheet_();
  ['照片', 'DWG檔', '叫料單', '叫料單Excel', '範本', '其他檔案'].forEach(function (p) { getFolderPath_([p]); });
  console.log('雲端資料夾：' + root.getUrl());
  console.log('叫料單試算表：' + sheet.getParent().getUrl());
  console.log('群組對照表：' + getMappingSheet_().getParent().getUrl());
  var p = PropertiesService.getScriptProperties();
  console.log('LINE_TOKEN ' + (p.getProperty('LINE_TOKEN') ? '已設定 ✅' : '尚未設定 ❌'));
  console.log('GEMINI_KEY ' + (p.getProperty('GEMINI_KEY') ? '已設定 ✅（精準辨識）' : '尚未設定（使用一般辨識）'));
}

// ===== 品名對照表（師傅簡稱 → 型錄品名）=====
// 目前只建立表格；之後叫料單辨識完，會用「簡稱對照」裡狀態＝已確認的列把簡稱換成型錄品名
var NAMEMAP_SHEET_NAME = 'LINE助理_品名對照表';
var NAMEMAP_TABS = {
  '簡稱對照': ['師傅寫法（簡稱）', '對應型錄品名', '型錄', '頁碼', '判斷依據', '信心', '狀態', '正確品名（有誤時填）', '叫料單實例', '備註'],
  '規格寫法': ['師傅常見寫法', '標準寫法（英吋）', '公制標稱（A）', 'DN', '南亞標稱管徑(mm)', '備註', '狀態'],
  '型錄品項': ['型錄', '頁碼', '分類', '標準品名（型錄寫法）', '型錄內代號／簡寫', '英文名稱', '備註']
};

function getNameMapSheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('NAMEMAP_SHEET_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (err) { /* 被刪除就重建 */ } }
  return null;
}

/** 手動執行一次：建立「LINE助理_品名對照表」（說明、簡稱對照、規格寫法、型錄品項） */
function setupNameMap() {
  var ss = getNameMapSheet_();
  if (!ss) {
    ss = SpreadsheetApp.create(NAMEMAP_SHEET_NAME);
    DriveApp.getFileById(ss.getId()).moveTo(getRootFolder_());
    PropertiesService.getScriptProperties().setProperty('NAMEMAP_SHEET_ID', ss.getId());
  }
  // 說明
  var help = ss.getSheetByName('說明') || ss.getSheets()[0].setName('說明');
  help.clear();
  var lines = [
    ['📘 品名對照表使用說明'],
    [''],
    ['用途：把師傅在叫料單上的簡寫／代稱，對應到型錄上的正式品名。之後 LINE 助理辨識叫料單時，會用這張表自動換成型錄品名。'],
    [''],
    ['分頁', ''],
    ['簡稱對照', '最重要的一頁。一列＝一個簡稱。核對後把「狀態」改成：已確認／有誤。有誤時在「正確品名」填正確的。'],
    ['規格寫法', '尺寸的寫法對照，例如 4分＝1/2"、6分＝3/4"。'],
    ['型錄品項', '從型錄整理出的品名清單與頁碼，方便查。'],
    [''],
    ['狀態說明', ''],
    ['待確認', 'Claude 交叉比對出來的，還沒核對（黃色）。'],
    ['已確認', '核對過是對的，LINE 助理之後會使用（綠色）。'],
    ['有誤', '比對錯了，請在「正確品名」填正確寫法（紅色）。'],
    [''],
    ['新增簡稱', '直接在「簡稱對照」最下面加一列，狀態填「待確認」或「已確認」都可以。也可以把照片／型錄給 Claude 幫忙比對。'],
    ['資料來源', '南亞PVC送審型錄2022.12、萬蕙昇2025年8月牌價本、東和鋼鐵型鋼型錄（2019）、網路上的水電用語整理，以及 LINE 群組的叫料單紀錄。「判斷依據」寫「業界常見說法」的，是網路找不到可靠出處的，請特別核對。']
  ];
  lines.forEach(function (r, i) { help.getRange(i + 1, 1, 1, r.length).setValues([r]); });
  help.getRange('A1').setFontSize(14).setFontWeight('bold');
  help.getRange('A5:A15').setFontWeight('bold');
  help.setColumnWidth(1, 120); help.setColumnWidth(2, 640);
  help.getRange('B1:B20').setWrap(true);

  // 各資料分頁：表頭、凍結、下拉選單、顏色
  Object.keys(NAMEMAP_TABS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var head = NAMEMAP_TABS[name];
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#cfe2f3');
    sh.setFrozenRows(1);
    var statusCol = head.indexOf('狀態') + 1;
    if (statusCol > 0) {
      var rng = sh.getRange(2, statusCol, sh.getMaxRows() - 1, 1);
      rng.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['待確認', '已確認', '有誤'], true).build());
      var rules = [['待確認', '#fff2cc'], ['已確認', '#d9ead3'], ['有誤', '#f4cccc']].map(function (c) {
        return SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(c[0]).setBackground(c[1]).setRanges([rng]).build();
      });
      sh.setConditionalFormatRules(rules);
    }
    var confCol = head.indexOf('信心') + 1;
    if (confCol > 0) {
      sh.getRange(2, confCol, sh.getMaxRows() - 1, 1)
        .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['高', '中', '低'], true).build());
    }
  });
  if (ss.getSheetByName('工作表1')) ss.deleteSheet(ss.getSheetByName('工作表1'));
  var widths = {
    '簡稱對照': [150, 220, 90, 70, 320, 50, 70, 200, 220, 220],
    '規格寫法': [190, 130, 100, 70, 120, 300, 70],
    '型錄品項': [170, 50, 130, 380, 170, 280, 260]
  };
  Object.keys(widths).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    widths[name].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  });
  console.log('品名對照表：' + ss.getUrl());
}


// ===== 程式備份（程式本體在 Apps Script；這裡另存一份可閱讀的副本到雲端）=====
/** 手動執行：把目前的程式存一份到雲端「LINE助理/程式備份」（改完程式後可再執行一次） */
function backupSourceToDrive() {
  var url = 'https://www.googleapis.com/drive/v3/files/' + ScriptApp.getScriptId() +
    '/export?mimeType=' + encodeURIComponent('application/vnd.google-apps.script+json');
  var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('匯出程式失敗：' + res.getContentText().substring(0, 200));
  var folder = getFolderPath_(['程式備份']);
  var stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd_HHmm');
  JSON.parse(res.getContentText()).files.forEach(function (f) {
    var ext = f.type === 'server_js' ? '.gs' : f.type === 'html' ? '.html' : '.json';
    var name = f.name + '_' + stamp + ext;
    folder.createFile(name, f.source, MimeType.PLAIN_TEXT);
    var hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, f.source, Utilities.Charset.UTF_8)
      .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
    console.log('已備份 ' + name + '（' + f.source.length + ' 字，SHA-256 ' + hash + '）');
  });
  console.log('程式備份資料夾：' + folder.getUrl());
}


// ===== 連動叫料小幫手電腦版：辨識好的叫料單自動建成料單 =====
// 設定（只要做一次）：「專案設定 → 指令碼屬性」新增
//   JIAOLIAO_KEY = 叫料小幫手後台執行 setupLineKey 得到的金鑰
// （JIAOLIAO_URL 可不填，預設就是叫料小幫手後台網址）
// 辨識完 → 電腦版「叫料紀錄」多一張 LN 開頭的單；在 LINE 用「改／加／刪」修改 → 同一張單跟著更新；
// 打「不是叫料單」→ 電腦版那張也刪掉。管理員在電腦版改過的單，LINE 這邊就不會再蓋掉。
// 不會在 LINE 回覆任何訊息；送失敗只寫在「執行項目」記錄裡，不影響原本功能。
// 和叫料小幫手後台約定的金鑰（直接寫在這裡就不用設定指令碼屬性；公開的程式庫請留空）
var JIAOLIAO_KEY_FIXED = '';
var JIAOLIAO_DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbwf1DwO6ARo_ePfa3TT3ZPecLmNnqjksK3sPxcIN-5_Obn3mHSQerYo1rRzQRJyNtM/exec';

function syncJiaoliao_(ev, st, del) {
  try {
    var props = PropertiesService.getScriptProperties();
    var key = JIAOLIAO_KEY_FIXED || props.getProperty('JIAOLIAO_KEY');
    if (!key || !st) return null;
    if (st.pending && !del) { console.log('一般辨識的結果先不送電腦版，等 Gemini 重新辨識'); return null; }
    var url = props.getProperty('JIAOLIAO_URL') || JIAOLIAO_DEFAULT_URL;
    // 用叫料單照片的雲端檔案 ID 當這張單的編號：修改、取消都對得到同一張
    var pid = (String(st.photoUrl || '').match(/\/d\/([\w-]+)/) || [])[1] || String(st.ts);
    var body = { action: 'lineOrder', key: key, msgId: pid };
    if (del) {
      body.del = true;
    } else {
      var src = getSourceName_(ev);
      var row = null;
      try { row = lookupMapping_(src); } catch (err) { console.error('讀對照表失敗：' + err); }
      var col = function (name) {
        if (!row) return '';
        for (var i = 0; i < MAP_COLUMNS.length; i++) if (MAP_COLUMNS[i][0] === name) return String(row[i] || '').trim();
        return '';
      };
      var addr = col('交貨地點'), how = col('交貨方式');
      body.from = (st.sender || '') + (src ? '／' + src : '');
      body.photo = st.photoUrl || '';
      body.text = st.items.map(function (it, i) { return (i + 1) + '. ' + itemText_(it); }).join('\n');
      body.order = {
        site: col('工程名稱'),
        company: col('抬頭（公司名稱）'),
        orderDate: Utilities.formatDate(new Date(st.ts || Date.now()), CONFIG.TIMEZONE, 'yyyy-MM-dd'),
        contact: col('收貨人1'), contactTel: col('收貨人1電話'),
        contact2: col('收貨人2'), contactTel2: col('收貨人2電話'),
        note: [how ? '交貨：' + how : '', addr].filter(String).join(' '),
        lines: st.items.map(function (it) { return { name: it.item, qty: it.qty, unit: it.unit }; })
      };
    }
    var res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'text/plain;charset=utf-8',
      payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: true
    });
    var j = {};
    try { j = JSON.parse(res.getContentText()); } catch (err) { j = { ok: false, error: '後台回應看不懂：' + res.getContentText().substring(0, 200) }; }
    if (!j.ok) console.error('叫料小幫手連動失敗：' + j.error);
    else console.log('叫料小幫手連動：' + JSON.stringify(j));
    return j;
  } catch (err) {
    console.error('叫料小幫手連動失敗：' + err);
    return null;
  }
}

/** 手動測試：把最近一張叫料單送到叫料小幫手電腦版（執行後看「執行記錄」） */
function testJiaoliao() {
  if (!JIAOLIAO_KEY_FIXED && !PropertiesService.getScriptProperties().getProperty('JIAOLIAO_KEY')) throw new Error('請先在指令碼屬性新增 JIAOLIAO_KEY');
  var props = PropertiesService.getScriptProperties().getProperties(), last = null, lastKey = '';
  Object.keys(props).forEach(function (k) {
    if (!/^order_/.test(k)) return;
    try { var st = JSON.parse(props[k]); if (!last || st.ts > last.ts) { last = st; lastKey = k.slice(6); } } catch (err) {}
  });
  if (!last) throw new Error('還沒有叫料單可以測試，請先在 LINE 傳一張叫料單照片');
  var id = lastKey, ev = { timestamp: last.ts, source: /^C/.test(id) ? { type: 'group', groupId: id } : /^R/.test(id) ? { type: 'room', roomId: id } : { type: 'user', userId: id } };
  console.log(JSON.stringify(syncJiaoliao_(ev, last)));
}


// ===== Gemini 沒回應時：自動再試、之後重新辨識 =====
// 1) 辨識時 Gemini 全部失敗 → 等 20 秒再試一次。
// 2) 還是失敗 → LINE 照舊先回一般辨識結果，但標成「待重新辨識」，不送電腦版；
//    之後每次有人在群組傳訊息時，助理會順便用 Gemini 重跑（每 3 分鐘最多一次），
//    成功就更新總表、Excel 和電腦版那張單（不會在 LINE 回覆）。
// 3) 要馬上重跑：在 Apps Script 執行 retryPendingNow；要重跑最近一張叫料單：執行 redoLastOrder。
var RETRY_KEY = 'RETRY_Q';
var RETRY_GAP_MS = 3 * 60 * 1000;
var RETRY_MAX_MS = 2 * 86400000;

function geminiRetry_(blob, key, auto) {
  try {
    return geminiOrder_(blob, key, auto);
  } catch (err) {
    console.error('Gemini 第一次失敗，20 秒後再試：' + err);
    Utilities.sleep(20000);
    CacheService.getScriptCache().removeAll(GEMINI_MODELS.map(function (m) { return 'gbusy_' + m[0]; }));
    return geminiOrder_(blob, key, auto);
  }
}

function photoId_(url) { return (String(url || '').match(/\/d\/([\w-]+)/) || [])[1] || ''; }
function loadRetryQ_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(RETRY_KEY) || '[]'); } catch (e) { return []; } }
function saveRetryQ_(q) { PropertiesService.getScriptProperties().setProperty(RETRY_KEY, JSON.stringify(q)); }

function queueRetry_(ev, st) {
  var q = loadRetryQ_(), pid = photoId_(st.photoUrl);
  if (!pid) return;
  q = q.filter(function (x) { return x.pid !== pid; });
  q.push({ pid: pid, key: sourceKey_(ev), source: ev.source, ts: st.ts, sender: st.sender, photoUrl: st.photoUrl, xlsxId: st.xlsxId, added: Date.now(), last: Date.now() });
  saveRetryQ_(q);
}
function unqueueRetry_(photoUrl) {
  var pid = photoId_(photoUrl), q = loadRetryQ_();
  var q2 = q.filter(function (x) { return x.pid !== pid; });
  if (q2.length !== q.length) saveRetryQ_(q2);
}

/** 用 Gemini 重新辨識一張叫料單照片，成功就更新總表、Excel、狀態和電腦版 */
function redoOrder_(job) {
  var key = (PropertiesService.getScriptProperties().getProperty('GEMINI_KEY') || '').trim();
  if (!key) throw new Error('沒有設定 GEMINI_KEY');
  var blob = DriveApp.getFileById(job.pid).getBlob();
  if (!blob.getContentType()) blob.setContentType('image/jpeg');
  var items = geminiOrder_(blob, key);
  var ev = { timestamp: job.ts, source: job.source };
  var cur = null;
  try { cur = loadOrderState_(ev); } catch (e) {}
  var same = cur && photoId_(cur.photoUrl) === job.pid;
  var st = same ? cur : { ts: job.ts, sender: job.sender, photoUrl: job.photoUrl, xlsxId: job.xlsxId || '', items: [] };
  st.items = items;
  st.engine = LAST_GEMINI_MODEL;
  st.pending = false;
  try { st.xlsxId = createOrderExcel_(ev, items, st.xlsxId || null).getId(); } catch (err) { console.error('更新 Excel 失敗：' + err); }
  writeTotalRows_(ev, st);
  if (same) saveOrderState_(ev, st);
  syncJiaoliao_(ev, st);
  console.log('重新辨識成功（' + LAST_GEMINI_MODEL + '，' + items.length + ' 項）：\n' +
    items.map(function (it, i) { return (i + 1) + '. ' + itemText_(it); }).join('\n'));
  return items;
}

function retryPending_(force) {
  var q = loadRetryQ_();
  if (!q.length) return;
  var cache = CacheService.getScriptCache();
  if (!force && cache.get('retry_running')) return;
  cache.put('retry_running', '1', 300);
  try {
    var now = Date.now(), changed = false, keep = [];
    q.forEach(function (job) {
      if (now - job.added > RETRY_MAX_MS) { changed = true; return; }        // 太久了就放棄
      if (!force && (now - job.last < RETRY_GAP_MS || changed)) { keep.push(job); return; } // 一次只重跑一張
      changed = true;
      try { redoOrder_(job); }
      catch (err) { console.error('重新辨識還是失敗，稍後再試：' + err); job.last = now; keep.push(job); }
    });
    if (changed) saveRetryQ_(keep);
  } finally {
    cache.remove('retry_running');
  }
}

/** 手動執行：馬上重跑所有「待重新辨識」的叫料單 */
function retryPendingNow() {
  var q = loadRetryQ_();
  console.log('待重新辨識：' + q.length + ' 張');
  retryPending_(true);
  console.log('剩下：' + loadRetryQ_().length + ' 張');
}

/** 手動執行：把最近一張叫料單用 Gemini 重新辨識，更新試算表、Excel 和電腦版（看「執行記錄」的結果） */
function redoLastOrder() {
  var props = PropertiesService.getScriptProperties().getProperties(), last = null, lastKey = '';
  Object.keys(props).forEach(function (k) {
    if (!/^order_/.test(k)) return;
    try { var st = JSON.parse(props[k]); if (!last || st.ts > last.ts) { last = st; lastKey = k.slice(6); } } catch (err) {}
  });
  if (!last) throw new Error('找不到叫料單');
  var src = /^C/.test(lastKey) ? { type: 'group', groupId: lastKey } : /^R/.test(lastKey) ? { type: 'room', roomId: lastKey } : { type: 'user', userId: lastKey };
  console.log('照片：' + last.photoUrl + '\n原本辨識（' + (last.engine || '') + '）：' + last.items.map(itemText_).join(' / '));
  redoOrder_({ pid: photoId_(last.photoUrl), key: lastKey, source: src, ts: last.ts, sender: last.sender, photoUrl: last.photoUrl, xlsxId: last.xlsxId, added: Date.now(), last: 0 });
  unqueueRetry_(last.photoUrl);
}


// ===== 自我學習：從大家的修改找出辨識哪裡錯，整理成規則，下次辨識自動用上 =====
// 資料來源：
//   1) LINE 上用「改／加／刪」修改的紀錄（試算表「修改紀錄」分頁）
//   2) 管理員在叫料小幫手電腦版按「儲存修改」的 LINE 單（原樣儲存＝辨識全對，也會算進準確度）
// 每天第一則訊息進來時自動跑一次（也可以手動執行 learnNow）：
//   Gemini 看照片、原本辨識、改好的結果 → 判斷每個差異是不是辨識錯、為什麼錯 → 寫進「辨識檢討」
//   → 通用的提醒寫進「辨識規則」（重複出現會累加次數）→ 之後辨識叫料單時，啟用中的規則會加進給 Gemini 的說明
//   → 「準確度」分頁記錄每張單辨識對了幾成，「複測」會拿改好的舊單重新辨識，看規則有沒有讓辨識變準
// 規則不對：到「辨識規則」分頁把那一列「啟用」取消打勾即可（之後也不會再學類似的規則）。
var LEARN_TABS = ['辨識規則', '辨識檢討', '準確度', '複測題庫'];
var LEARN_HEAD = {
  '辨識規則': ['規則（加進給 AI 的說明）', '類型', '次數', '啟用', '最近一次', '例子（原本 → 正確）', '照片'],
  '辨識檢討': ['檢討時間', '來源', '工地', '原本辨識', '正確', '錯誤類型', '原因', '學到的規則', '辨識模型', '照片'],
  '準確度': ['時間', '種類', '來源', '工地', '品項數', '辨識錯的項數', '正確率', '當時規則數', '照片'],
  '複測題庫': ['照片ID', '正確內容（照片上實際寫的，每行一項）', '加入時間', '最近複測', '最近正確率', '工地', '最近複測辨識結果（每行一項）', '比對明細（✗＝算錯的）']
};
var LEARN_MAX_RULES = 40;              // 給 AI 的規則最多幾條（次數多的優先）
var LEARN_CASES_PER_RUN = 4;           // 每次最多檢討幾張單（省 Gemini 免費額度）
var LEARN_SELFTEST_PER_RUN = 2;        // 每次最多複測幾張
var LEARN_TIME_LIMIT_MS = 150000;      // 每次最多跑 2.5 分鐘，剩下的下次繼續
var NOT_RECOG_TYPES = ['改成型錄名稱', '叫料內容調整'];  // 不算辨識錯

function learnSheet_(name) {
  var ss = getSheet_().getParent();
  var sh = ss.getSheetByName(name);
  if (sh) {
    var want = LEARN_HEAD[name], have = sh.getLastColumn();
    if (have < want.length) sh.getRange(1, have + 1, 1, want.length - have).setValues([want.slice(have)]).setFontWeight('bold').setBackground('#cfe2f3');
    return sh;
  }
  sh = ss.insertSheet(name);
  var head = LEARN_HEAD[name];
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#cfe2f3');
  sh.setFrozenRows(1);
  sh.setColumnWidth(1, name === '辨識規則' ? 420 : 140);
  if (name === '辨識檢討') { sh.setColumnWidth(4, 220); sh.setColumnWidth(5, 220); sh.setColumnWidth(7, 260); sh.setColumnWidth(8, 300); }
  if (name === '複測題庫') sh.setColumnWidth(2, 360);
  return sh;
}

/** 讀「辨識規則」：[{row, rule, type, count, on, ex}] */
function learnedRules_() {
  var sh = learnSheet_('辨識規則'), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 7).getValues().map(function (r, i) {
    return { row: i + 2, rule: String(r[0]).trim(), type: String(r[1]), count: Number(r[2]) || 0, on: r[3] === true || String(r[3]).toUpperCase() === 'TRUE', ex: String(r[5]) };
  }).filter(function (r) { return r.rule; });
}

/** 給 Gemini 的辨識說明＝原本的 GEMINI_PROMPT＋學到的規則＋品名對照表已確認的簡稱（快取 10 分鐘） */
function geminiPrompt_() {
  var cache = CacheService.getScriptCache();
  var extra = cache.get('learned_prompt');
  if (extra === null) {
    extra = '';
    try {
      var rules = learnedRules_().filter(function (r) { return r.on; })
        .sort(function (a, b) { return b.count - a.count || b.row - a.row; }).slice(0, LEARN_MAX_RULES);
      if (rules.length) extra += '\n8. 從過去辨識錯誤學到的提醒（這些地方以前讀錯過，請特別注意）：\n' +
        rules.map(function (r) { return '   - ' + r.rule; }).join('\n');
    } catch (err) { console.error('讀辨識規則失敗：' + err); }
    try {
      var ss = getNameMapSheet_(), sh = ss && ss.getSheetByName('簡稱對照');
      if (sh && sh.getLastRow() > 1) {
        var names = sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues()
          .filter(function (r) { return String(r[6]).trim() === '已確認' && String(r[0]).trim(); })
          .map(function (r) { return String(r[0]).trim(); });
        if (names.length) extra += '\n9. 這家公司師傅常用的簡寫（幫你認字用；照片寫什麼就抄什麼，不要換成全名）：' + names.slice(0, 80).join('、');
      }
    } catch (err) { console.error('讀品名對照表失敗：' + err); }
    cache.put('learned_prompt', extra, 600);
  }
  return GEMINI_PROMPT + extra;
}

/** 呼叫 Gemini（看照片＋文字，回傳 JSON）；分析用，模型思考多一點 */
function geminiAsk_(promptText, blob, schema) {
  var key = (PropertiesService.getScriptProperties().getProperty('GEMINI_KEY') || '').trim();
  if (!key) throw new Error('沒有設定 GEMINI_KEY');
  var parts = [{ text: promptText }];
  if (blob) parts.push({ inline_data: { mime_type: blob.getContentType() || 'image/jpeg', data: Utilities.base64Encode(blob.getBytes()) } });
  var models = [['gemini-3.5-flash', 'medium'], ['gemini-3.5-flash', 'low'], ['gemini-3.5-flash-lite', 'low'], ['gemini-flash-lite-latest', 'low']];
  var lastErr = '';
  for (var i = 0; i < models.length; i++) {
    var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + models[i][0] + ':generateContent', {
      method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, muteHttpExceptions: true,
      payload: JSON.stringify({ contents: [{ parts: parts }], generationConfig: {
        temperature: 0, maxOutputTokens: 16000, responseMimeType: 'application/json', responseSchema: schema,
        thinkingConfig: { thinkingLevel: models[i][1] } } })
    });
    if (res.getResponseCode() !== 200) { lastErr += models[i][0] + ' ' + res.getResponseCode() + '；'; continue; }
    var cand = (JSON.parse(res.getContentText()).candidates || [])[0];
    var txt = ((cand && cand.content && cand.content.parts) || []).filter(function (p) { return !p.thought; }).map(function (p) { return p.text || ''; }).join('');
    if (!txt) { lastErr += models[i][0] + ' 沒有內容；'; continue; }
    return { json: JSON.parse(txt.replace(/^\s*```(?:json)?\s*/, '').replace(/\s*```\s*$/, '')), model: models[i][0] };
  }
  throw new Error('Gemini 暫時無法使用：' + lastErr);
}

var LEARN_SCHEMA = {
  type: 'OBJECT',
  properties: {
    diffs: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      original: { type: 'STRING' }, correct: { type: 'STRING' }, type: { type: 'STRING' },
      reason: { type: 'STRING' }, rule: { type: 'STRING' } }, required: ['original', 'correct', 'type', 'reason', 'rule'] } },
    correct_items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      item: { type: 'STRING' }, qty: { type: 'STRING' }, unit: { type: 'STRING' } }, required: ['item'] } }
  },
  required: ['diffs', 'correct_items']
};

/** 請 Gemini 檢討一張單：看照片，比較「原本辨識」和「人改好的」 */
function analyzeCase_(c, rules) {
  var on = rules.filter(function (r) { return r.on; }).map(function (r) { return '- ' + r.rule; });
  var off = rules.filter(function (r) { return !r.on; }).map(function (r) { return '- ' + r.rule; });
  var prompt = [
    '你是叫料單辨識的品管。照片是一張台灣水電工程的手寫或印刷「叫料單」。',
    '下面是 AI 原本的辨識結果，以及採購人員修正後的內容。請對照照片，找出每一個差異，判斷原因。',
    '',
    '【AI 原本的辨識結果】', c.orig || '（沒有）', '',
    '【人工修正】', c.fixed || '（沒有）', '',
    '對每一個差異輸出一筆 diffs：',
    '- original：原本辨識的那一項（漏抓就留空）；correct：修正後的那一項（多抓就留空）。',
    '- type 只能是這幾種：看錯字、漏抓、多抓、數量錯、單位錯、合併或拆錯、改成型錄名稱、叫料內容調整。',
    '  「改成型錄名稱」＝照片上的字其實讀對了，只是採購把師傅寫法換成型錄正式品名；',
    '  「叫料內容調整」＝照片上本來就這樣寫，是採購自己決定改數量、刪掉不買或加買（不是辨識錯）。',
    '  請仔細看照片判斷，不要把採購的調整當成辨識錯。',
    '- reason：一句話說明為什麼會讀錯（例如字跡哪裡像別的字、版面哪裡容易漏看）。',
    '- rule：給辨識 AI 的一句「通用」提醒（30 字左右），要能幫助以後別張單也讀對，針對手寫字形、常見寫法或版面，',
    '  不要只寫這一張單的內容。type 是「改成型錄名稱」「叫料內容調整」時 rule 留空。',
    '  如果和下面「現有規則」意思一樣，rule 請直接照抄那條現有規則的原文。',
    '  不要提出和「被停用的規則」類似的規則（那些是人工判斷錯誤的規則）。',
    '另外輸出 correct_items：這張照片「辨識 AI 應該輸出的正確結果」，所有品項由上到下，每項 item / qty / unit。',
    '  ＝原本辨識結果，套用人工修正裡「屬於辨識錯」的部分（看錯字、漏抓、多抓、數量錯、單位錯、合併或拆錯，包含把標頭的材質等補進品項），',
    '  但「不要」套用「改成型錄名稱」「叫料內容調整」；照片上的寫法不要換成型錄正式品名。',
    '',
    '【現有規則】', on.length ? on.join('\n') : '（沒有）', '',
    '【被停用的規則】', off.length ? off.join('\n') : '（沒有）'
  ].join('\n');
  return geminiAsk_(prompt, c.blob, LEARN_SCHEMA);
}

var VARIANT_CHARS = { '双': '雙', '鉄': '鐵', '铁': '鐵', '锌': '鋅', '钢': '鋼', '銹': '鏽', '鈎': '鉤', '头': '頭', '只': '個', '号': '號', '吋': '"', '寸': '"' };
function normText_(s) {
  return String(s || '').replace(/[！-～]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 65248); })
    .replace(/[双鉄铁锌钢銹鈎头只号吋寸]/g, function (ch) { return VARIANT_CHARS[ch]; })
    .replace(/[\s　"”″'’()（）]/g, '').replace(/[xX×＊*]/g, 'x').replace(/度/g, '°').toLowerCase();
}
/** 兩段文字有多像（0～1，用相鄰兩字比對） */
function similar_(a, b) {
  a = normText_(a); b = normText_(b);
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  var grams = function (t) { var m = {}; for (var i = 0; i < t.length - 1; i++) { var g = t.substr(i, 2); m[g] = (m[g] || 0) + 1; } return m; };
  var ga = grams(a), gb = grams(b), hit = 0;
  Object.keys(ga).forEach(function (g) { if (gb[g]) hit += Math.min(ga[g], gb[g]); });
  return 2 * hit / (a.length - 1 + b.length - 1);
}
/** 比較辨識結果和正確答案：回傳 { total, wrong }（品名＋數量都對才算對） */
/** 從品名拆出「數字」（尺寸、壓力等級，例如 6、3/8、1-1/2、10k）和「其他字」，用來比對時不管順序 */
function itemParts_(s) {
  var t = normText_(s), nums = [];
  t = t.replace(/\d+(?:[.\-\/]\d+)*(?:k)?/g, function (m) { nums.push(m); return ' '; });
  var chars = {};
  t.replace(/[x°\-\/.,、，：:＋+#~～]/g, '').split('').forEach(function (ch) { if (ch.trim()) chars[ch] = 1; });
  return { nums: nums.sort().join('|'), chars: Object.keys(chars) };
}
/** 兩個品項算不算同一個：數字（尺寸）要完全一樣（不管順序）；其他字有七成重疊就算（多了「彎頭」、材質放前面或後面都不算錯） */
function sameItem_(a, b) {
  var pa = itemParts_(a), pb = itemParts_(b);
  if (pa.nums !== pb.nums) return 0;
  if (!pa.chars.length || !pb.chars.length) return pa.chars.length === pb.chars.length ? 1 : 0.5;
  var hit = pa.chars.filter(function (ch) { return pb.chars.indexOf(ch) >= 0; }).length;
  return hit / Math.min(pa.chars.length, pb.chars.length);
}
/** 比較辨識結果和正確答案（不管品項順序）：回傳 { total, wrong, detail:[文字] } */
function compareItems_(rec, truth) {
  var used = {}, ok = 0, detail = [];
  var num = function (q) { var m = String(q == null ? '' : q).match(/\d+(\.\d+)?/); return m ? Number(m[0]) : ''; };
  var show = function (it) { return it.item + ' ' + (it.qty === '' || it.qty == null ? '' : it.qty) + (it.unit || ''); };
  truth.forEach(function (t) {
    var best = -1, bestSim = 0;
    for (var i = 0; i < rec.length; i++) {
      if (used[i]) continue;
      var sim = sameItem_(rec[i].item, t.item);
      if (sim > bestSim) { bestSim = sim; best = i; }
    }
    if (best >= 0 && bestSim >= 0.7 && num(rec[best].qty) === num(t.qty)) {
      used[best] = 1; ok++;
      detail.push('✓ ' + show(t) + (normText_(rec[best].item) !== normText_(t.item) ? '（辨識：' + show(rec[best]) + '）' : ''));
    } else if (best >= 0 && bestSim >= 0.7) {
      used[best] = 1;
      detail.push('✗ 數量不同：' + show(t) + '（辨識：' + show(rec[best]) + '）');
    } else {
      detail.push('✗ 沒讀到或讀錯：' + show(t) + (best >= 0 && bestSim >= 0.4 ? '（最像的是：' + show(rec[best]) + '）' : ''));
    }
  });
  rec.forEach(function (it, i) { if (!used[i]) detail.push('✗ 多出來：' + show(it)); });
  var total = Math.max(truth.length, rec.length);
  return { total: total, wrong: total - ok, detail: detail };
}

/** 把一筆檢討結果寫進「辨識檢討」「辨識規則」「準確度」「複測題庫」 */
function saveLesson_(c, res, rules, bankOnly) {
  var now = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy/MM/dd HH:mm');
  var diffs = (res.json.diffs || []).filter(function (d) { return d.original || d.correct; });
  if (bankOnly) { saveBank_(c, res, now); return { diffs: diffs.length, wrong: 0 }; }
  var rev = learnSheet_('辨識檢討');
  if (diffs.length) {
    rev.getRange(rev.getLastRow() + 1, 1, diffs.length, 10).setValues(diffs.map(function (d) {
      return [now, c.source, c.site, d.original, d.correct, d.type, d.reason, d.rule, c.model || '', c.photo];
    }));
  }
  // 規則：一樣的就加次數，新的加一列（預設啟用）
  var sh = learnSheet_('辨識規則');
  diffs.forEach(function (d) {
    var rule = String(d.rule || '').trim();
    if (!rule || NOT_RECOG_TYPES.indexOf(d.type) >= 0) return;
    var ex = (d.original || '（漏抓）') + ' → ' + (d.correct || '（多抓）');
    var hit = rules.filter(function (r) { return normText_(r.rule) === normText_(rule); })[0];
    if (hit) {
      if (!hit.on) return;   // 被停用的不要再加
      hit.count++;
      sh.getRange(hit.row, 3).setValue(hit.count);
      sh.getRange(hit.row, 5).setValue(now);
      sh.getRange(hit.row, 6).setValue(String(ex + (hit.ex ? '；' + hit.ex : '')).slice(0, 300));
      hit.ex = ex;
    } else {
      var row = sh.getLastRow() + 1;
      sh.getRange(row, 1, 1, 7).setValues([[rule, d.type, 1, true, now, ex, c.photo]]);
      sh.getRange(row, 4).insertCheckboxes().setValue(true);
      rules.push({ row: row, rule: rule, type: d.type, count: 1, on: true, ex: ex });
    }
  });
  CacheService.getScriptCache().remove('learned_prompt');
  // 準確度
  var wrong = diffs.filter(function (d) { return NOT_RECOG_TYPES.indexOf(d.type) < 0; }).length;
  var total = Math.max(c.count || 0, (res.json.correct_items || []).length, wrong, 1);
  var acc = learnSheet_('準確度');
  acc.appendRow([now, '實際', c.source, c.site, total, wrong, Math.max(0, 1 - wrong / total), rules.filter(function (r) { return r.on; }).length, c.photo]);
  acc.getRange(acc.getLastRow(), 7).setNumberFormat('0%');
  saveBank_(c, res, now);
  return { diffs: diffs.length, wrong: wrong };
}

/** 複測題庫：這張照片的正確辨識結果 */
function saveBank_(c, res, now) {
  var items = (res.json.correct_items || []).filter(function (it) { return String(it.item || '').trim(); });
  if (items.length && c.pid) {
    var bank = learnSheet_('複測題庫'), n = bank.getLastRow() - 1;
    var ids = n > 0 ? bank.getRange(2, 1, n, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    var text = items.map(function (it) { return it.item + '｜' + (it.qty || '') + '｜' + (it.unit || ''); }).join('\n');
    var at = ids.indexOf(c.pid);
    if (at >= 0) bank.getRange(at + 2, 2).setValue(text);
    else bank.appendRow([c.pid, text, now, '', '', c.site]);
  }
}

/** 一次性：舊版題庫的正確答案沒把標頭材質補進品項，重建一次（不會重複加規則、檢討、準確度） */
function rebuildBankOnce_(t0) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('LEARN_BANK_VER') === '2') return [];
  var bank = learnSheet_('複測題庫'), out = [];
  if (bank.getLastRow() > 1) bank.deleteRows(2, bank.getLastRow() - 1);
  var upto = Number(props.getProperty('LEARN_EDIT_ROW') || 1);
  if (upto > 1) {
    var rules = learnedRules_();
    editCases_(1, upto, Date.now()).cases.forEach(function (c) {
      if (Date.now() - t0 > LEARN_TIME_LIMIT_MS) return;
      try {
        c.blob = DriveApp.getFileById(c.pid).getBlob();
        if (!c.blob.getContentType()) c.blob.setContentType('image/jpeg');
        saveLesson_(c, analyzeCase_(c, rules), rules, true);
        out.push('複測題庫重建：' + c.site);
      } catch (err) { out.push('複測題庫重建失敗：' + err); }
    });
  }
  props.setProperty('LEARN_BANK_VER', '2');
  return out;
}

/** 收集還沒檢討過的案例（LINE 修改紀錄＋電腦版修正），回傳 [{key, pid, photo, orig, fixed, source, site, count, model}] */
function collectCases_() {
  // 1) LINE 修改紀錄：同一張照片的修改合在一起；最後一次修改超過 30 分鐘才檢討（等人改完）
  var props = PropertiesService.getScriptProperties();
  var done = Number(props.getProperty('LEARN_EDIT_ROW') || 1);
  var ec = editCases_(done, 0, Date.now() - 30 * 60000);
  if (!ec.cases.length && ec.cut > done) props.setProperty('LEARN_EDIT_ROW', String(ec.cut));
  // 2) 電腦版修正
  return ec.cases.concat(fixCases_());
}

/** 「修改紀錄」第 done+1 列到 upto 列（0＝到最後）；同一張照片的修改合成一個案例；fresh 之後的修改先不算 */
function editCases_(done, upto, fresh) {
  var cases = [], log = getEditLogSheet_(getSheet_().getParent());
  var last = upto || log.getLastRow(), cut = done;
  if (last <= done) return { cases: cases, cut: cut };
  var rows = log.getRange(done + 1, 1, last - done, 10).getValues(), groups = {}, order = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i], t = r[0] instanceof Date ? r[0].getTime() : new Date(String(r[0]).replace(/\//g, '-').replace(' ', 'T') + ':00+08:00').getTime();
    if (t > fresh) break;
    cut = done + 1 + i;
    var photo = String(r[9]);
    if (!groups[photo]) { groups[photo] = { source: 'LINE 修改', site: String(r[1]), model: String(r[7]), photo: photo, lines: [], first: cut }; order.push(photo); }
    var act = String(r[3]);
    groups[photo].lines.push(act.indexOf('新增') === 0 ? '漏抓、補上：' + r[6] : act.indexOf('刪除') === 0 ? '多抓、刪掉：' + r[5] : '第 ' + r[4] + ' 項 原本「' + r[5] + '」改成「' + r[6] + '」');
  }
  order.forEach(function (ph, k) {
    var g = groups[ph], nxt = order[k + 1];
    // 檢討完這張，游標移到下一張照片第一筆修改的前一列（全部做完就移到最後）
    var cur = nxt ? groups[nxt].first - 1 : cut;
    cases.push({ key: 'edit:' + cur, cursor: { LEARN_EDIT_ROW: cur }, pid: photoId_(ph), photo: ph, source: g.source, site: g.site, model: g.model,
      orig: '（只列出被改的項目）', fixed: g.lines.join('\n'), count: countPhotoRows_(ph) });
  });
  return { cases: cases, cut: cut };
}

/** 管理員在電腦版修正過的 LINE 單 */
function fixCases_() {
  var props = PropertiesService.getScriptProperties(), cases = [];
  var key = JIAOLIAO_KEY_FIXED || props.getProperty('JIAOLIAO_KEY');
  if (!key) return cases;
  try {
    var url = props.getProperty('JIAOLIAO_URL') || JIAOLIAO_DEFAULT_URL;
    var since = Number(props.getProperty('LEARN_FIX_AT') || 0);
    var res = JSON.parse(UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain;charset=utf-8', muteHttpExceptions: true, followRedirects: true,
      payload: JSON.stringify({ action: 'lineFixes', key: key, since: since }) }).getContentText());
    if (!res.ok) { console.error('拿電腦版修正失敗：' + res.error); return cases; }
    (res.fixes || []).forEach(function (f) {
      var fixed = f.final.map(function (l) { return l.item + ' ' + (l.qty === '' || l.qty == null ? '' : l.qty) + (l.unit || '') + (l.catalog ? '（已換成型錄品名）' : ''); }).join('\n');
      cases.push({ key: 'fix:' + f.at, cursor: { LEARN_FIX_AT: f.at }, pid: f.pid, photo: f.photo || ('https://drive.google.com/file/d/' + f.pid + '/view'),
        source: '電腦版修正（' + (f.by || '管理員') + '）', site: f.site, orig: f.orig, fixed: fixed, count: f.final.length,
        same: normText_(f.orig.replace(/^\d+\.\s*/gm, '')) === normText_(f.final.map(function (l) { return l.item + ' ' + l.qty + l.unit; }).join('\n')) });
    });
  } catch (err) { console.error('拿電腦版修正失敗：' + err); }
  return cases;
}
function countPhotoRows_(photo) {
  var sh = getSheet_(), n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  return sh.getRange(2, 8, n, 1).getValues().filter(function (r) { return r[0] === photo; }).length;
}

/** 複測：拿題庫裡的舊單，用「目前的規則」重新辨識，看正確率 */
function selfTest_(limit, t0) {
  var bank = learnSheet_('複測題庫'), n = bank.getLastRow() - 1, out = [];
  if (n < 1) return out;
  var rows = bank.getRange(2, 1, n, 6).getValues().map(function (r, i) { return { row: i + 2, pid: String(r[0]), truth: String(r[1]), lastAt: r[3] instanceof Date ? r[3].getTime() : 0, site: String(r[5]) }; })
    .filter(function (r) { return r.pid && r.truth; })
    .sort(function (a, b) { return a.lastAt - b.lastAt; });   // 最久沒測的先測
  var key = (PropertiesService.getScriptProperties().getProperty('GEMINI_KEY') || '').trim();
  var ruleCount = learnedRules_().filter(function (r) { return r.on; }).length;
  var show = function (it) { return it.item + '｜' + (it.qty === '' || it.qty == null ? '' : it.qty) + '｜' + (it.unit || ''); };
  for (var i = 0; i < rows.length && out.length < limit && Date.now() - t0 < LEARN_TIME_LIMIT_MS; i++) {
    var r = rows[i], now = new Date(), photo = 'https://drive.google.com/file/d/' + r.pid + '/view';
    var acc = learnSheet_('準確度'), stamp = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy/MM/dd HH:mm');
    var rec;
    try {
      var blob = DriveApp.getFileById(r.pid).getBlob();
      if (!blob.getContentType()) blob.setContentType('image/jpeg');
      rec = geminiOrder_(blob, key);
    } catch (err) {
      // Gemini 沒回應：記成辨識失敗，不算正確率，也不再試別張（多半是額度或忙線）
      bank.getRange(r.row, 4, 1, 5).setValues([[now, '辨識失敗', r.site, '（辨識失敗：' + String(err.message || err).slice(0, 200) + '）', '']]);
      acc.appendRow([stamp, '複測（辨識失敗）', '', r.site, '', '', '', ruleCount, photo]);
      out.push(r.site + ' 複測：辨識失敗（' + String(err.message || err).slice(0, 120) + '）');
      break;
    }
    console.log('複測 ' + r.site + '（' + LAST_GEMINI_MODEL + '）辨識出 ' + rec.length + ' 項：\n' + rec.map(show).join('\n'));
    if (!rec.length) {
      bank.getRange(r.row, 4, 1, 5).setValues([[now, '辨識失敗', r.site, '（辨識結果是空的）', '']]);
      acc.appendRow([stamp, '複測（辨識失敗）', LAST_GEMINI_MODEL, r.site, '', '', '', ruleCount, photo]);
      out.push(r.site + ' 複測：辨識結果是空的，記成辨識失敗（不算正確率）');
      continue;
    }
    var truth = r.truth.split('\n').filter(function (l) { return l.trim(); }).map(function (l) { var p = l.split('｜'); return { item: p[0].trim(), qty: (p[1] || '').trim(), unit: (p[2] || '').trim() }; });
    var cmp = compareItems_(rec, truth), rate = Math.max(0, 1 - cmp.wrong / Math.max(cmp.total, 1));
    bank.getRange(r.row, 4, 1, 5).setValues([[now, rate, r.site, rec.map(show).join('\n'), cmp.detail.join('\n')]]);
    bank.getRange(r.row, 5).setNumberFormat('0%');
    acc.appendRow([stamp, '複測', LAST_GEMINI_MODEL, r.site, cmp.total, cmp.wrong, rate, ruleCount, photo]);
    acc.getRange(acc.getLastRow(), 7).setNumberFormat('0%');
    console.log('比對明細：\n' + cmp.detail.join('\n'));
    out.push(r.site + ' 複測正確率 ' + Math.round(rate * 100) + '%（' + cmp.total + ' 項錯 ' + cmp.wrong + ' 項）');
  }
  return out;
}

/** 跑一次自我學習（檢討新案例＋複測），回傳摘要文字 */
function learnRun_(force) {
  var cache = CacheService.getScriptCache();
  if (!force && cache.get('learn_running')) return '';
  cache.put('learn_running', '1', 400);
  var t0 = Date.now(), props = PropertiesService.getScriptProperties(), log = [];
  try {
    log = log.concat(rebuildBankOnce_(t0));
    var cases = collectCases_(), rules = learnedRules_(), n = 0;
    for (var i = 0; i < cases.length; i++) {
      var c = cases[i];
      if (n >= LEARN_CASES_PER_RUN || Date.now() - t0 > LEARN_TIME_LIMIT_MS) break;
      if (c.same) {   // 電腦版原樣儲存＝辨識全對
        var acc = learnSheet_('準確度');
        acc.appendRow([Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy/MM/dd HH:mm'), '實際', c.source, c.site, c.count, 0, 1, rules.filter(function (r) { return r.on; }).length, c.photo]);
        acc.getRange(acc.getLastRow(), 7).setNumberFormat('0%');
        log.push(c.site + '：管理員沒改，辨識全對');
      } else {
        try {
          c.blob = DriveApp.getFileById(c.pid).getBlob();
          if (!c.blob.getContentType()) c.blob.setContentType('image/jpeg');
        } catch (err) { log.push('找不到照片，略過：' + c.photo); c.blob = null; }
        if (c.blob) {
          var res;
          try { res = analyzeCase_(c, rules); } catch (err) { log.push('檢討失敗，下次再試：' + err); break; }
          n++;
          var r = saveLesson_(c, res, rules);
          log.push(c.site + '（' + c.source + '）：' + r.diffs + ' 個差異，其中 ' + r.wrong + ' 個是辨識錯');
        }
      }
      Object.keys(c.cursor).forEach(function (k) { props.setProperty(k, String(c.cursor[k])); });
    }
    if (!cases.length) log.push('沒有新的修改可以檢討');
    log = log.concat(selfTest_(LEARN_SELFTEST_PER_RUN, t0));
    props.setProperty('LEARN_LAST', String(Date.now()));
  } finally {
    cache.remove('learn_running');
  }
  return log.join('\n');
}

function learnDaily_() {
  var last = Number(PropertiesService.getScriptProperties().getProperty('LEARN_LAST') || 0);
  if (Date.now() - last < 20 * 3600000) return;
  console.log('自我學習：\n' + learnRun_(false));
}

/** 手動執行：馬上跑一次自我學習，結果看「執行記錄」和試算表的「辨識規則」「辨識檢討」「準確度」分頁 */
function learnNow() {
  ['辨識規則', '辨識檢討', '準確度', '複測題庫'].forEach(learnSheet_);
  console.log(learnRun_(true) || '（沒有東西可以做）');
  console.log('目前啟用的規則：\n' + learnedRules_().filter(function (r) { return r.on; }).map(function (r) { return r.count + ' 次｜' + r.rule; }).join('\n'));
}
