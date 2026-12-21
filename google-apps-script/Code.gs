/**
 * 工程叫料小幫手 — Google 試算表後台
 *
 * 用法：在要當後台的 Google 試算表選「擴充功能 → Apps Script」，貼上這份程式碼，
 * 1) 執行一次 setup（建立「訂單」「明細」「統計」「使用者」分頁），
 * 2) 到「使用者」分頁填入帳號：A 欄＝姓名（登入帳號）、B 欄＝密碼（可以是電話號碼或任何文字）、C 欄填「停用」可暫停某人、D 欄填「管理員」可管理使用人，
 *    （管理員也可以直接在網站齒輪 →「使用者管理」新增、刪除、改密碼）
 * 3) 「部署 → 新增部署作業 → 網頁應用程式」：執行身分選「我」，誰可以存取選「所有人」，
 * 4) 把部署後的網址貼到 js/6-sync.js 的 SYNC_URL。
 */
// 初次建立「使用者」分頁時帶入的名單，格式：[["姓名","電話"], ...]；之後直接在試算表裡改即可。
var SEED_USERS = [];
// 管理員名單（可在網站上新增、刪除使用人）；試算表 D 欄填「管理員」也算。
var ADMINS = ["李羿萱", "蔡鴻基"];
// 若程式是從試算表「擴充功能 → Apps Script」開啟，這行留空即可；
// 若是獨立的 Apps Script 專案，填入試算表網址中 /d/ 與 /edit 之間那一串 ID。
var SHEET_ID = "";

function book_() {
  return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActive();
}

var SH_ORDER = "訂單";
var SH_LINE = "明細";
var SH_STAT = "統計";
var SH_USER = "使用者";
var USER_HEAD = ["姓名（帳號）", "密碼", "停用", "管理員"];
var ORDER_HEAD = ["訂單ID", "單號", "工地", "公司", "訂貨日", "交貨日", "聯絡人", "電話", "品項數", "已匯出", "叫料人", "儲存時間", "備註", "月份", "管理員修改", "資料（程式用，請勿修改）", "刪除（打勾）"];
var SH_DEL = "已刪除";
var DEL_HEAD = ["訂單ID", "叫料人", "刪除時間", "刪除人", "單號", "工地"];
var COL_REV = 15, COL_DATA = 16;
var LINE_HEAD = ["訂單ID", "單號", "工地", "訂貨日", "分類", "品名", "尺寸", "規格說明", "單位", "數量", "備註", "叫料人", "月份", "刪除（打勾）", "明細ID（程式用）", "到貨狀況", "交貨廠商"];
var COL_ODEL = 17, LCOL_DEL = 14, LCOL_ID = 15;

function setup() {
  var ss = book_();
  ensureSheet_(ss, SH_ORDER, ORDER_HEAD);
  lineSheet_(ss);
  var us = ensureSheet_(ss, SH_USER, USER_HEAD);
  if (us.getLastRow() < 2 && SEED_USERS.length) {
    us.getRange(2, 1, SEED_USERS.length, 2).setValues(SEED_USERS);
  }
  us.setColumnWidths(1, 2, 150);
  var st = ss.getSheetByName(SH_STAT) || ss.insertSheet(SH_STAT);
  st.clear();
  st.getRange("A1").setValue("工程叫料統計（自動更新，請勿手動修改）").setFontWeight("bold").setFontSize(14);
  st.getRange("A3").setValue("各工地").setFontWeight("bold");
  st.getRange("A4").setFormula('=IFERROR(QUERY(' + SH_ORDER + '!A2:N,"select C, count(A), sum(I) where A is not null group by C order by count(A) desc label C \'工地\', count(A) \'叫料單數\', sum(I) \'品項數\'",0),"")');
  st.getRange("E3").setValue("每月叫料單數").setFontWeight("bold");
  st.getRange("E4").setFormula('=IFERROR(QUERY(' + SH_ORDER + '!A2:N,"select N, count(A) where A is not null group by N order by N desc label N \'月份\', count(A) \'叫料單數\'",0),"")');
  st.getRange("H3").setValue("各材料累計數量").setFontWeight("bold");
  st.getRange("H4").setFormula('=IFERROR(QUERY(' + SH_LINE + '!A2:M,"select E, F, G, I, sum(J) where A is not null group by E, F, G, I order by sum(J) desc label E \'分類\', F \'品名\', G \'尺寸\', I \'單位\', sum(J) \'總數量\'",0),"")');
  st.getRange("M3").setValue("各叫料人").setFontWeight("bold");
  st.getRange("M4").setFormula('=IFERROR(QUERY(' + SH_ORDER + '!A2:N,"select K, count(A) where A is not null group by K order by count(A) desc label K \'叫料人\', count(A) \'叫料單數\'",0),"")');
  st.setColumnWidths(1, 1, 120);
  st.setColumnWidths(8, 1, 100);
  st.setColumnWidths(9, 1, 220);
  var first = ss.getSheetByName("工作表1") || ss.getSheetByName("Sheet1");
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  syncSiteSheets_(ss);
  ss.setActiveSheet(st);
}

function ensureSheet_(ss, name, head) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight("bold").setBackground("#e8f0e4");
    sh.setFrozenRows(1);
    // 日期、電話、尺寸（如 1/2"）這幾欄設成純文字，避免被轉成日期或數字
    var textCols = name === SH_ORDER ? [5, 6, 8] : name === SH_USER ? [2] : [4, 7];
    textCols.forEach(function (c) { sh.getRange(2, c, sh.getMaxRows() - 1, 1).setNumberFormat("@"); });
  }
  return sh;
}

// ---------- 工地資料（工地、公司抬頭、地址、收貨人）----------
// 「工地資料」一列一個工地；「收貨人」一列一個人，同一工地可以很多人（手機上會變成下拉選單）。
// 不要整列刪除：在「停用／刪除」欄打勾就等於刪除，取消打勾就恢復。
var SH_SITE = "工地資料";
var SITE_HEAD = ["工地名稱", "公司抬頭", "交貨地址", "停用（打勾＝刪除，取消＝恢復）", "工地ID（程式用，請勿修改）", "最後修改"];
var SH_PPL = "收貨人";
var PPL_HEAD = ["工地", "收貨人", "電話", "刪除（打勾＝刪除，取消＝恢復）", "最後修改"];
var COMPANIES = ["聖和工程有限公司", "紘誠水電工程行", "澧育有限公司", "白鐵工程行"];
var SEED_SITES = [["公司", "", "新北市新莊區民安路398號", []], ["五股倉庫", "", "新北市五股區民義路一段312號-16B", [["陳清榮", "0383-969-599"]]], ["宜蘭山河", "澧育有限公司", "宜蘭縣五結鄉親河路一段228巷26號旁工地", [["林顯呈", "0937-162-938"], ["陳豐乙", "0961-151-005"], ["曾建智", "0930-891-963"], ["王耀德", "0979-890-000"]]], ["新店大廣", "紘誠水電工程行", "新北市新店區三民路94巷6號對面", [["楊志華", "0960-119-729"]]], ["敦北飯店", "紘誠水電工程行", "台北市敦化北路242號", [["高清華", "0933-066-337"]]], ["南山A21", "紘誠水電工程行", "台北市信義區松壽路6號（大門開在市府路上5號門-互助營造）", [["林志雄", "0981-575-553"]]], ["國賓飯店", "紘誠水電工程行", "台北市中山區中山北路二段65巷9號", [["李弘溢", "0926-283-762"], ["陳致豪", "0983-822-193"]]], ["南港冠德", "澧育有限公司", "台北市南港區合成里忠孝東路六段39號", [["陳致豪", "0983-822-193"], ["李弘溢", "0926-283-762"]]], ["南海段", "聖和工程有限公司", "台北市中正區泉州街9巷12號旁工地", [["溫祥淵", "0987-419-519"]]], ["內湖緯創", "聖和工程有限公司", "台北市內湖區新湖一路191號", [["李羿萱", "0960-905-782"]]], ["竹北緯創", "聖和工程有限公司", "竹北市智慧路1號", [["游伸鋒", "0955-895-658"]]], ["竹北聯發廠", "聖和工程有限公司", "竹北市十興路291號", [["毛亮友", "0903-579-317"]]], ["湖口緯創", "聖和工程有限公司", "新竹縣湖口鄉光復北路50號", [["蔡永元", "0925-763-735"]]], ["湖口緯創 N1F", "紘誠水電工程行", "新竹縣湖口鄉光復北路50號", [["蔡永元", "0925-763-735"]]], ["湖口緯創 N1J7冰機機房", "澧育有限公司", "新竹縣湖口鄉光復北路50號", [["蔡永元", "0925-763-735"]]], ["高雄緯創", "聖和工程有限公司", "高雄市前鎮區東七街2號（高雄前鎮科技產業園區）", [["游伸鋒", "0955-895-658"], ["蔡永元", "0925-763-735"], ["覃輝豐", "0936-757-907"]]], ["龜山微星", "聖和工程有限公司", "龜山區中興路2號", [["李重陽", "0978-723-297"], ["陳柏竹", "0970-522-793"]]], ["觀音聯華", "白鐵工程行", "桃園市觀音區工業一路16之1號", [["蔡永元", "0925-763-735"]]], ["三重捷六", "聖和工程有限公司", "三重區捷運路59號對面工地", []], ["五谷王(峰左岸)", "聖和工程有限公司", "新北市三重區(疏洪西路與興德路口)", [["老闆", "0913-515-179"]]], ["青埔B基地", "紘誠水電工程行", "中壢區領航北路三段青昇路交叉口", [["覃輝豐", "0936-757-907"]]]];

function siteSheets_(ss) {
  var sh = ss.getSheetByName(SH_SITE), ph = ss.getSheetByName(SH_PPL);
  if (sh && ph) return { site: sh, ppl: ph };
  sh = ensureSheet_(ss, SH_SITE, SITE_HEAD);
  ph = ensureSheet_(ss, SH_PPL, PPL_HEAD);
  sh.getRange(2, 3, sh.getMaxRows() - 1, 1).setNumberFormat("@");
  ph.getRange(2, 3, ph.getMaxRows() - 1, 1).setNumberFormat("@");
  if (sh.getLastRow() < 2) {
    var now = stamp_();
    var rows = SEED_SITES.map(function (x) { return [x[0], x[1], x[2], false, newId_(), now]; });
    sh.getRange(2, 1, rows.length, SITE_HEAD.length).setValues(rows);
    var pr = [];
    SEED_SITES.forEach(function (x) { x[3].forEach(function (q) { pr.push([x[0], q[0], q[1], false, now]); }); });
    if (pr.length) ph.getRange(2, 1, pr.length, PPL_HEAD.length).setValues(pr);
  }
  siteRules_(ss);
  sh.setColumnWidth(1, 170); sh.setColumnWidth(2, 150); sh.setColumnWidth(3, 320); sh.setColumnWidth(4, 120); sh.setColumnWidth(5, 110);
  ph.setColumnWidth(1, 170); ph.setColumnWidth(2, 110); ph.setColumnWidth(3, 130); ph.setColumnWidth(4, 120);
  return { site: sh, ppl: ph };
}

// 下拉選單與打勾框
function siteRules_(ss) {
  var sh = ss.getSheetByName(SH_SITE), ph = ss.getSheetByName(SH_PPL);
  var n1 = sh.getMaxRows() - 1, n2 = ph.getMaxRows() - 1;
  sh.getRange(2, 2, n1, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(COMPANIES, true).setAllowInvalid(true).build());
  if (sh.getLastRow() > 1) sh.getRange(2, 4, sh.getLastRow() - 1, 1).insertCheckboxes();
  ph.getRange(2, 1, n2, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInRange(sh.getRange("A2:A"), true).setAllowInvalid(false).setHelpText("請從工地清單選").build());
  if (ph.getLastRow() > 1) ph.getRange(2, 4, ph.getLastRow() - 1, 1).insertCheckboxes();
}

function stamp_() { return Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm"); }
function newId_() { return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// 給手機：所有工地（含停用的），每個工地的收貨人與已刪除的收貨人
function getSites_(ss) {
  var t = siteSheets_(ss);
  var srows = t.site.getLastRow() > 1 ? t.site.getRange(2, 1, t.site.getLastRow() - 1, SITE_HEAD.length).getValues() : [];
  var prows = t.ppl.getLastRow() > 1 ? t.ppl.getRange(2, 1, t.ppl.getLastRow() - 1, PPL_HEAD.length).getValues() : [];
  var fix = [];
  var out = [], byName = {};
  srows.forEach(function (r, i) {
    var name = String(r[0] || "").trim();
    if (!name) return;
    var id = String(r[4] || "");
    if (!id) { id = newId_(); fix.push([i + 2, id]); }
    var s = { id: id, name: name, co: String(r[1] || "").trim(), addr: String(r[2] || "").trim(), off: r[3] === true, ppl: [], gone: [] };
    out.push(s); byName[name] = s;
  });
  fix.forEach(function (f) { t.site.getRange(f[0], 5).setValue(f[1]); });
  prows.forEach(function (r) {
    var s = byName[String(r[0] || "").trim()], nm = String(r[1] || "").trim();
    if (!s || !nm) return;
    var q = [nm, String(r[2] || "").trim()];
    (r[3] === true ? s.gone : s.ppl).push(q);
  });
  out.forEach(function (s) { s.gone = s.gone.filter(function (g) { return !s.ppl.some(function (q) { return q[0] === g[0]; }); }); });
  return out;
}

// 手機上改工地：{id, oldName, name, co, addr, add:[[姓名,電話]], remove:[姓名], del:true/false, undel:true}
// 只改有變動的地方，收貨人刪除＝打勾（可恢復），不會整列刪掉。
function saveSites_(ss, list, who) {
  var t = siteSheets_(ss), sh = t.site, ph = t.ppl, now = stamp_();
  (list || []).forEach(function (c) {
    var name = String(c.name || "").trim();
    if (!name) return;
    var n = sh.getLastRow() - 1;
    var rows = n > 0 ? sh.getRange(2, 1, n, SITE_HEAD.length).getValues() : [];
    var at = -1;
    for (var i = 0; i < rows.length && at < 0; i++) if (c.id && String(rows[i][4]) === c.id) at = i;
    for (i = 0; i < rows.length && at < 0; i++) if (String(rows[i][0]).trim() === String(c.oldName || name).trim()) at = i;
    for (i = 0; i < rows.length && at < 0; i++) if (String(rows[i][0]).trim() === name) at = i;
    var old = at >= 0 ? String(rows[at][0]).trim() : name;
    if (at < 0) {
      sh.appendRow([name, c.co || "", c.addr || "", !!c.del, c.id || newId_(), now]);
      sh.getRange(sh.getLastRow(), 4).insertCheckboxes();
    } else {
      var r = rows[at];
      var nv = [name, c.co != null ? c.co : r[1], c.addr != null ? c.addr : r[2], c.del ? true : (c.undel ? false : r[3]), r[4] || c.id || newId_(), now];
      sh.getRange(at + 2, 1, 1, SITE_HEAD.length).setValues([nv]);
      if (old !== name) renamePpl_(ph, old, name);
    }
    var m = ph.getLastRow() - 1;
    var pr = m > 0 ? ph.getRange(2, 1, m, PPL_HEAD.length).getValues() : [];
    (c.remove || []).forEach(function (nm) {
      for (var k = 0; k < pr.length; k++) if (String(pr[k][0]).trim() === name && String(pr[k][1]).trim() === nm && pr[k][3] !== true) {
        ph.getRange(k + 2, 4, 1, 2).setValues([[true, now + " " + who]]); pr[k][3] = true;
      }
    });
    (c.add || []).forEach(function (q) {
      var nm = String(q[0] || "").trim(), tel = String(q[1] || "").trim();
      if (!nm) return;
      var hit = -1;
      for (var k = 0; k < pr.length; k++) if (String(pr[k][0]).trim() === name && String(pr[k][1]).trim() === nm) { if (hit < 0 || pr[k][3] !== true) hit = k; }
      if (hit >= 0) {
        ph.getRange(hit + 2, 3, 1, 3).setValues([[tel || pr[hit][2], false, now + " " + who]]); pr[hit][3] = false;
      } else {
        ph.appendRow([name, nm, tel, false, now + " " + who]);
        ph.getRange(ph.getLastRow(), 4).insertCheckboxes();
        pr.push([name, nm, tel, false, now]);
      }
    });
  });
  return getSites_(ss);
}

function renamePpl_(ph, old, name) {
  var m = ph.getLastRow() - 1;
  if (m < 1) return;
  var a = ph.getRange(2, 1, m, 1).getValues(), ch = false;
  a.forEach(function (r) { if (String(r[0]).trim() === old) { r[0] = name; ch = true; } });
  if (ch) ph.getRange(2, 1, m, 1).setValues(a);
}

function doGet() {
  return json_({ ok: true, name: "工程叫料小幫手後台" });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse(e.postData.contents);
    // LINE 助理送來的叫料單（用 LINE_KEY 驗證，不用帳號密碼）
    if (body && body.action === "lineOrder") {
      lock.waitLock(25000);
      return json_(lineOrder_(body));
    }
    // LINE 助理來拿「管理員在電腦版修正過的 LINE 單」，拿去檢討辨識哪裡錯
    if (body && body.action === "lineFixes") return json_(lineFixes_(body));
    // LINE 助理送來的簽收單（判讀好的出貨單＋照片）：歸檔並放進對到的叫料單的出貨核對
    if (body && body.action === "lineShip") {
      lock.waitLock(25000);
      return json_(lineShip_(body));
    }
    var who = String((body && body.who) || "").trim();
    var auth = checkUser_(who, (body && body.code) || "");
    if (!auth.ok) return json_({ ok: false, error: auth.error });
    if (body.action === "login") return json_({ ok: true, name: who, role: auth.admin ? "admin" : "user" });
    if (body.action === "users" || body.action === "saveUser" || body.action === "deleteUser") {
      if (!auth.admin) return json_({ ok: false, error: "只有管理員可以管理使用人" });
      lock.waitLock(25000);
      return json_(manageUsers_(body, who));
    }
    if (body.action === "sites") return json_({ ok: true, sites: getSites_(book_()) });
    // 電腦版：廠商名單、案場採購紀錄（只有管理員）
    if (body.action === "table" || body.action === "saveRow") {
      if (!auth.admin) return json_({ ok: false, error: "只有管理員可以看廠商資料" });
      if (body.action === "saveRow") lock.waitLock(25000);
      return json_(body.action === "table" ? getTable_(body.name) : saveRow_(body, who));
    }
    // 電腦版：出貨核對（照片存雲端硬碟、照片判讀；只有管理員）
    // 電腦版：價目表（只有管理員）
    if (/^price/.test(String(body.action))) {
      if (!auth.admin) return json_({ ok: false, error: "只有管理員可以看價目表" });
      if (body.action !== "priceList" && body.action !== "priceGetFile" && body.action !== "priceFile") lock.waitLock(25000);
      return json_(price_(body, who));
    }
    // 電腦版：品名對照（只有管理員）
    if (/^alias[A-Z]/.test(String(body.action))) {
      if (!auth.admin) return json_({ ok: false, error: "只有管理員可以改品名對照" });
      if (body.action !== "aliasList") lock.waitLock(25000);
      return json_(alias_(body, who));
    }
    // 電腦版：比價下單（只有管理員）
    if (/^po[A-Z]/.test(String(body.action))) {
      if (!auth.admin) return json_({ ok: false, error: "只有管理員可以比價下單" });
      if (body.action !== "poList") lock.waitLock(25000);
      return json_(po_(body, who));
    }
    if (/^ship/.test(String(body.action))) {
      if (!auth.admin) return json_({ ok: false, error: "只有管理員可以做出貨核對" });
      if (/^shipRcpt/.test(String(body.action))) {
        if (body.action === "shipRcptLink") lock.waitLock(25000);
        return json_(shipRcpt_(body));
      }
      if (body.action !== "shipList" && body.action !== "shipImg" && body.action !== "shipAlias") lock.waitLock(25000);
      return json_(ship_(body, who));
    }
    if (body.action === "saveSites") {
      lock.waitLock(25000);
      return json_({ ok: true, sites: saveSites_(book_(), body.sites || [], who) });
    }
    if (body.action === "pull") return json_(pull_(who, auth.admin, body.all));
    if (body.action === "deleteOwn") {
      lock.waitLock(25000);
      return json_(deleteOwn_(body.ids || [], who, auth.admin));
    }
    if (body.action === "adminSaveOrder" || body.action === "adminDeleteOrder") {
      if (!auth.admin) return json_({ ok: false, error: "只有管理員可以修改別人的叫料單" });
      lock.waitLock(25000);
      return json_(adminOrder_(body, who));
    }
    lock.waitLock(25000);
    var ss = book_();
    var so = orderSheet_(ss);
    var sl = lineSheet_(ss);
    var dead = deletedIds_(ss);
    var orders = body.orders || [];
    var skipped = 0;
    for (var i = 0; i < orders.length; i++) {
      var o = orders[i];
      if (!o || !o.id || dead[o.id]) { skipped++; continue; }
      var cur = findOrder_(so, o.id);
      // 管理員改過的單：手機上的舊版本不能蓋掉管理員的修改
      if (cur && cur.rev && Number(o.adminRev || 0) < cur.rev) { skipped++; continue; }
      upsert_(so, sl, o, cur ? cur.who || who : who, cur ? cur.rev : 0);
    }
    return json_({ ok: true, n: orders.length - skipped, skipped: skipped });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function digits_(v) {
  return String(v == null ? "" : v).replace(/\D/g, "");
}

// 密碼相同才算對；若試算表裡的密碼是電話號碼，有沒有打破折號都可以
function samePw_(stored, pw) {
  var a = String(stored == null ? "" : stored).trim(), b = String(pw == null ? "" : pw).trim();
  if (!a || !b) return false;
  if (a === b) return true;
  return /^[\d\s\-()+]+$/.test(a) && /^[\d\s\-()+]+$/.test(b) && digits_(a) === digits_(b);
}

function isAdmin_(name, flag) {
  return ADMINS.indexOf(name) >= 0 || String(flag || "").trim() !== "";
}

function userSheet_() {
  var sh = ensureSheet_(book_(), SH_USER, USER_HEAD);
  if (!String(sh.getRange(1, 4).getValue()).trim()) sh.getRange(1, 4).setValue(USER_HEAD[3]).setFontWeight("bold").setBackground("#e8f0e4");
  return sh;
}

// 管理員：列出、新增／修改、刪除使用人
function manageUsers_(body, me) {
  var sh = userSheet_();
  var n = sh.getLastRow() - 1;
  var rows = n > 0 ? sh.getRange(2, 1, n, 4).getValues() : [];
  function find(name) { for (var i = 0; i < rows.length; i++) if (String(rows[i][0]).trim() === name) return i; return -1; }
  if (body.action === "saveUser") {
    var u = body.user || {};
    var name = String(u.name || "").trim(), pw = String(u.pw || "").trim();
    if (!name || !pw) return { ok: false, error: "請填寫姓名和密碼" };
    var i = find(name);
    var disabled = u.disabled && name !== me ? "停用" : "";
    if (i < 0) {
      sh.getRange(sh.getLastRow() + 1, 1, 1, 3).setNumberFormat("@").setValues([[name, pw, disabled]]);
      i = sh.getLastRow() - 2;
    } else {
      sh.getRange(i + 2, 2, 1, 2).setNumberFormat("@").setValues([[pw, disabled]]);
    }
    // 電腦版會送 admin：true＝管理員、false＝助理（自己不能取消自己的管理員）
    if (typeof u.admin === "boolean" && !(name === me && !u.admin)) sh.getRange(i + 2, 4).setValue(u.admin ? "管理員" : "");
    return { ok: true, done: true };
  }
  if (body.action === "deleteUser") {
    var dn = String(body.name || "").trim();
    if (dn === me) return { ok: false, error: "不能刪除自己" };
    var di = find(dn);
    if (di >= 0) sh.deleteRow(di + 2);
    return { ok: true, done: true };
  }
  return {
    ok: true,
    users: rows.filter(function (r) { return String(r[0]).trim(); }).map(function (r) {
      var nm = String(r[0]).trim();
      return { name: nm, pw: String(r[1]), disabled: !!String(r[2]).trim(), admin: isAdmin_(nm, r[3]) };
    })
  };
}

// 帳號＝姓名，密碼＝試算表 B 欄（使用者 2026-11-23 要求：取消「密碼錯太多次鎖 10 分鐘」）
function checkUser_(name, pw) {
  if (!name || !String(pw || "").trim()) return { ok: false, error: "請輸入姓名與密碼" };
  var sh = book_().getSheetByName(SH_USER);
  if (sh && sh.getLastRow() > 1) {
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(3, Math.min(4, sh.getLastColumn()))).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0]).trim() === name && samePw_(rows[i][1], pw)) {
        if (String(rows[i][2]).trim()) return { ok: false, error: "此帳號已停用" };
        return { ok: true, admin: isAdmin_(name, rows[i][3]) };
      }
    }
  }
  return { ok: false, error: "姓名或密碼不正確" };
}

function upsert_(so, sl, o, who, rev) {
  if (!o || !o.id) return;
  var month = String(o.orderDate || "").slice(0, 7);
  removeRows_(so, o.id);
  removeRows_(sl, o.id);
  var lines = o.lines || [];
  var saved = o.saved ? Utilities.formatDate(new Date(o.saved), "Asia/Taipei", "yyyy-MM-dd HH:mm") : "";
  // 先把日期、電話欄設成純文字再寫入，避免 0912… 變成 912…、日期被轉換
  var r0 = so.getLastRow() + 1;
  so.getRange(r0, 5, 1, 2).setNumberFormat("@");
  so.getRange(r0, 8, 1, 1).setNumberFormat("@");
  so.getRange(r0, COL_REV, 1, 2).setNumberFormat("@");
  var full = JSON.stringify(o);
  if (full.length > 45000) full = "";
  so.getRange(r0, 1, 1, ORDER_HEAD.length).setValues([[o.id, o.no, o.site, o.company, text_(o.orderDate), text_(o.dueDate), o.contact, text_(o.contactTel), lines.length, o.exported ? "是" : "否", who, saved, o.note || "", month, rev ? String(rev) : "", full, false]]);
  so.getRange(r0, COL_ODEL).insertCheckboxes();
  if (lines.length) {
    var rows = lines.map(function (l) {
      return [o.id, o.no, o.site, text_(o.orderDate), l.cat, l.name, text_(l.size), l.spec, l.unit, Number(l.qty) || 0, l.remark, who, month, false, l.id || "", text_(l.arrTime), text_(l.supplier)];
    });
    var r1 = sl.getLastRow() + 1;
    sl.getRange(r1, 4, rows.length, 1).setNumberFormat("@");
    sl.getRange(r1, 7, rows.length, 1).setNumberFormat("@");
    sl.getRange(r1, 1, rows.length, LINE_HEAD.length).setValues(rows);
    sl.getRange(r1, LCOL_DEL, rows.length, 1).insertCheckboxes();
  }
  ensureSiteSheet_(so.getParent(), o.site);
}

function text_(v) {
  return v == null ? "" : String(v);
}

function removeRows_(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  // 由下往上刪，列號才不會跑掉
  for (var r = ids.length - 1; r >= 0; r--) {
    if (ids[r][0] === id) sh.deleteRow(r + 2);
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- 依工地（案子）分頁 ----------
// 每個工地一個分頁，內容用公式從「明細」自動帶出，只列該工地的叫料品項（新到舊）。
function siteSheetName_(site) {
  var n = String(site || "未指定工地").replace(/[\[\]*?:\/\\'"]/g, "-").trim().slice(0, 90) || "未指定工地";
  if ([SH_ORDER, SH_LINE, SH_STAT, SH_USER, SH_DEL].indexOf(n) >= 0) n += "（案）";
  return n;
}

function ensureSiteSheet_(ss, site) {
  var name = siteSheetName_(site);
  if (ss.getSheetByName(name)) return;
  var q = String(site || "未指定工地").replace(/["']/g, "");
  var sh = ss.insertSheet(name);
  sh.getRange("A1").setFormula('=IFERROR(QUERY(' + SH_LINE + '!A1:M,"select B, D, E, F, G, H, I, J, K, L where C = \'' + q + '\' order by D desc, B desc",1),"尚無叫料單")');
  sh.setFrozenRows(1);
  sh.getRange("1:1").setFontWeight("bold").setBackground("#e8f0e4");
  sh.setColumnWidths(1, 1, 130);
  sh.setColumnWidths(4, 1, 220);
}

// 補建所有已出現過的工地分頁（setup 會順便執行）
function syncSiteSheets_(ss) {
  var so = ss.getSheetByName(SH_ORDER);
  if (!so || so.getLastRow() < 2) return;
  var seen = {};
  so.getRange(2, 3, so.getLastRow() - 1, 1).getValues().forEach(function (r) {
    var s = String(r[0]).trim();
    if (s && !seen[s]) { seen[s] = true; ensureSiteSheet_(ss, s); }
  });
}

// ---------- 管理員修改／刪除叫料單，並同步回每支手機的「紀錄」 ----------
function lineSheet_(ss) {
  var sl = ensureSheet_(ss, SH_LINE, LINE_HEAD);
  if (sl.getLastColumn() < LINE_HEAD.length || String(sl.getRange(1, 16).getValue()) !== LINE_HEAD[15]) {
    sl.getRange(1, 1, 1, LINE_HEAD.length).setValues([LINE_HEAD]).setFontWeight("bold").setBackground("#e8f0e4");
  }
  return sl;
}

function orderSheet_(ss) {
  var so = ensureSheet_(ss, SH_ORDER, ORDER_HEAD);
  if (so.getLastColumn() < ORDER_HEAD.length) {
    so.getRange(1, 1, 1, ORDER_HEAD.length).setValues([ORDER_HEAD]).setFontWeight("bold").setBackground("#e8f0e4");
  }
  return so;
}

function deletedIds_(ss) {
  var sh = ss.getSheetByName(SH_DEL), m = {};
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(function (r) { if (r[0]) m[r[0]] = { who: String(r[1]), at: Number(r[2]) || 0 }; });
  return m;
}

function findOrder_(so, id) {
  var last = so.getLastRow();
  if (last < 2) return null;
  var ids = so.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] === id) {
      var row = so.getRange(i + 2, 1, 1, ORDER_HEAD.length).getValues()[0];
      return { row: i + 2, who: String(row[10] || ""), rev: Number(row[COL_REV - 1]) || 0, data: row[COL_DATA - 1] };
    }
  }
  return null;
}

// 舊資料沒有「資料」欄時，用訂單＋明細組回來
function rowsToOrders_(ss) {
  var so = orderSheet_(ss), sl = ss.getSheetByName(SH_LINE);
  var out = [], byId = {};
  if (so.getLastRow() < 2) return out;
  so.getRange(2, 1, so.getLastRow() - 1, ORDER_HEAD.length).getValues().forEach(function (r) {
    if (!r[0]) return;
    var d = null;
    try { d = r[COL_DATA - 1] ? JSON.parse(r[COL_DATA - 1]) : null; } catch (e) { d = null; }
    var o = d || { id: r[0], no: String(r[1]), site: String(r[2]), company: String(r[3]), orderDate: String(r[4]), dueDate: String(r[5]), contact: String(r[6]), contactTel: String(r[7]), exported: r[9] === "是", note: String(r[12] || ""), lines: null };
    var item = { id: r[0], who: String(r[10] || ""), rev: Number(r[COL_REV - 1]) || 0, order: o };
    out.push(item);
    if (!o.lines) { o.lines = []; byId[r[0]] = o; }
  });
  if (sl && sl.getLastRow() > 1 && Object.keys(byId).length) {
    sl.getRange(2, 1, sl.getLastRow() - 1, LINE_HEAD.length).getValues().forEach(function (r) {
      var o = byId[r[0]];
      if (o) o.lines.push({ cat: String(r[4]), name: String(r[5]), size: String(r[6]), spec: String(r[7]), unit: String(r[8]), qty: Number(r[9]) || 0, remark: String(r[10] || ""), arrTime: String(r[15] || ""), supplier: String(r[16] || "") });
    });
  }
  return out;
}

// 手機來拿：管理員改過的單、被刪除的單（管理員 all=true 時拿全部）
function pull_(who, admin, all) {
  var ss = book_();
  var list = rowsToOrders_(ss);
  var dead = deletedIds_(ss), gone = [];
  Object.keys(dead).forEach(function (id) { if ((admin && all) || dead[id].who === who) gone.push({ id: id, at: dead[id].at }); });
  var sites = getSites_(ss);
  var resetAt = Number(PropertiesService.getScriptProperties().getProperty("RESET_AT") || 0);
  if (admin && all) return { ok: true, orders: list, deleted: gone, sites: sites, resetAt: resetAt, now: Date.now() };
  return { ok: true, orders: list.filter(function (x) { return x.who === who && x.rev; }), deleted: gone, sites: sites, resetAt: resetAt, now: Date.now() };
}

function adminOrder_(body, me) {
  var ss = book_();
  var so = orderSheet_(ss), sl = lineSheet_(ss);
  if (body.action === "adminDeleteOrder") {
    var id = String(body.id || "");
    var cur = findOrder_(so, id);
    var del = ensureSheet_(ss, SH_DEL, DEL_HEAD);
    var info = {};
    try { info = cur && cur.data ? JSON.parse(cur.data) : {}; } catch (e) {}
    del.appendRow([id, cur ? cur.who : String(body.owner || ""), Date.now(), me, info.no || "", info.site || ""]);
    removeRows_(so, id);
    removeRows_(sl, id);
    return { ok: true, done: true };
  }
  var o = body.order;
  if (!o || !o.id) return { ok: false, error: "資料不完整" };
  var c = findOrder_(so, o.id);
  var rev = Date.now();
  o.adminRev = rev;
  o.adminBy = me;
  upsert_(so, sl, o, c ? c.who || me : String(body.owner || me), rev);
  return { ok: true, done: true, rev: rev };
}

// 叫料人在手機「紀錄」刪除自己的單：試算表也刪掉（只能刪自己的；管理員可刪任何人的）
function deleteOwn_(ids, who, admin) {
  var ss = book_();
  var so = orderSheet_(ss), sl = lineSheet_(ss), del = ensureSheet_(ss, SH_DEL, DEL_HEAD);
  var n = 0;
  ids.forEach(function (id) {
    id = String(id || "");
    if (!id) return;
    var cur = findOrder_(so, id);
    if (cur && cur.who && cur.who !== who && !admin) return;
    var info = {};
    try { info = cur && cur.data ? JSON.parse(cur.data) : {}; } catch (e) {}
    del.appendRow([id, cur ? cur.who || who : who, Date.now(), who, info.no || "", info.site || ""]);
    if (cur) { removeRows_(so, id); removeRows_(sl, id); n++; }
  });
  return { ok: true, done: true, n: n };
}

// ---------- 直接在試算表修改／刪除，也同步回手機 ----------
// 「訂單」：改訂貨日、交貨日、聯絡人、電話、備註，或在「刪除（打勾）」打勾刪整張。
// 「明細」：改品名、尺寸、規格、單位、數量、備註，或打勾刪那一項；
//          在最下面新增一列，填「單號」「品名」「數量」就會加進那張單。
// （工地分頁是公式自動產生的，請到「訂單」「明細」改。）
// 第一次要在編輯器執行一次 installEditTrigger 並授權。
function installEditTrigger() {
  var ss = book_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "onSheetEdit") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("onSheetEdit").forSpreadsheet(ss).onEdit().create();
  var so = orderSheet_(ss), sl = lineSheet_(ss);
  if (so.getLastRow() > 1) so.getRange(2, COL_ODEL, so.getLastRow() - 1, 1).insertCheckboxes();
  if (sl.getLastRow() > 1) sl.getRange(2, LCOL_DEL, sl.getLastRow() - 1, 1).insertCheckboxes();
}

var ORDER_EDIT_COLS = { 5: "orderDate", 6: "dueDate", 7: "contact", 8: "contactTel", 13: "note" };
var LINE_EDIT_COLS = { 6: "name", 7: "size", 8: "spec", 9: "unit", 10: "qty", 11: "remark", 16: "arrTime", 17: "supplier" };

function onSheetEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet(), name = sh.getName();
  if (name === SH_SITE) { siteEdit_(e, sh); return; }
  if (name === SH_PPL) { pplEdit_(e, sh); return; }
  if (name !== SH_ORDER && name !== SH_LINE) return;
  var row = e.range.getRow(), col = e.range.getColumn();
  if (row < 2 || e.range.getNumRows() > 1 || e.range.getNumColumns() > 1) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var ss = sh.getParent();
    var so = orderSheet_(ss), sl = lineSheet_(ss);
    if (name === SH_ORDER) {
      var ov = so.getRange(row, 1, 1, ORDER_HEAD.length).getValues()[0];
      var oid = ov[0];
      if (!oid) return;
      if (col === COL_ODEL) {
        if (ov[COL_ODEL - 1] !== true) return;
        var info = {};
        try { info = ov[COL_DATA - 1] ? JSON.parse(ov[COL_DATA - 1]) : {}; } catch (x) {}
        ensureSheet_(ss, SH_DEL, DEL_HEAD).appendRow([oid, String(ov[10] || ""), Date.now(), "試算表", info.no || ov[1], info.site || ov[2]]);
        removeRows_(so, oid);
        removeRows_(sl, oid);
        return;
      }
      var f = ORDER_EDIT_COLS[col];
      if (!f) return;
      var o = orderData_(ss, oid);
      if (!o) return;
      o[f] = text_(e.range.getDisplayValue());
      saveFromSheet_(so, sl, o, String(ov[10] || ""));
      return;
    }
    var lv = sl.getRange(row, 1, 1, LINE_HEAD.length).getValues()[0];
    var id = lv[0];
    if (!id) { addLineFromSheet_(ss, so, sl, row, lv); return; }
    var lf = LINE_EDIT_COLS[col];
    if (col !== LCOL_DEL && !lf) return;
    if (col === LCOL_DEL && lv[LCOL_DEL - 1] !== true) return;
    var od = orderData_(ss, id);
    if (!od) return;
    // 找出這一列是那張單的第幾項：先用明細ID，沒有就用順序
    var idx = -1, lid = String(lv[LCOL_ID - 1] || "");
    if (lid) for (var i = 0; i < od.lines.length; i++) if (od.lines[i].id === lid) { idx = i; break; }
    if (idx < 0) {
      var ids = sl.getRange(2, 1, row - 1, 1).getValues(), k = 0;
      for (var r = 0; r < ids.length - 1; r++) if (ids[r][0] === id) k++;
      idx = k;
    }
    if (idx < 0 || idx >= od.lines.length) return;
    if (col === LCOL_DEL) od.lines.splice(idx, 1);
    else od.lines[idx][lf] = lf === "qty" ? (Number(e.range.getValue()) || 0) : text_(e.range.getDisplayValue());
    saveFromSheet_(so, sl, od, String(lv[11] || ""));
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

// 在「明細」最下面新增一列：填「單號」「品名」「數量」（可再填尺寸、單位、備註），三個都填好就會加進那張叫料單
function addLineFromSheet_(ss, so, sl, row, lv) {
  var no = String(lv[1] || "").trim(), nm = String(lv[5] || "").trim(), q = Number(lv[9]) || 0;
  if (!no || !nm || q <= 0) return;
  var list = rowsToOrders_(ss), hit = null;
  for (var i = 0; i < list.length; i++) if (String(list[i].order.no || "").trim() === no) { hit = list[i]; break; }
  if (!hit) { sl.getRange(row, 11).setValue("找不到單號 " + no + "，請確認"); return; }
  var o = hit.order; o.lines = o.lines || [];
  var lid = "s" + Date.now().toString(36);
  o.lines.push({ id: lid, vk: "c|" + lid, ik: "custom", cat: String(lv[4] || "自訂"), name: nm, size: text_(lv[6]), spec: text_(lv[7]), unit: String(lv[8] || "個"), qty: q, remark: text_(lv[10]), arrTime: text_(lv[15]), supplier: text_(lv[16]) });
  sl.deleteRow(row);
  saveFromSheet_(so, sl, o, hit.who);
}

function orderData_(ss, id) {
  var list = rowsToOrders_(ss);
  for (var i = 0; i < list.length; i++) if (list[i].id === id) { var o = list[i].order; o.lines = o.lines || []; return o; }
  return null;
}

function saveFromSheet_(so, sl, o, who) {
  var c = findOrder_(so, o.id);
  var rev = Date.now();
  o.adminRev = rev;
  o.adminBy = "試算表";
  upsert_(so, sl, o, c ? c.who || who : who, rev);
}

// 在「工地資料」改工地名稱：收貨人分頁跟著改名；新增一列時自動給工地ID
function siteEdit_(e, sh) {
  var row = e.range.getRow();
  if (row < 2) return;
  var ss = sh.getParent(), ph = ss.getSheetByName(SH_PPL);
  if (e.range.getNumRows() === 1 && e.range.getNumColumns() === 1 && e.range.getColumn() === 1 && ph && e.oldValue) {
    var nv = String(e.value || "").trim();
    if (nv) renamePpl_(ph, String(e.oldValue).trim(), nv);
  }
  for (var r = row; r < row + e.range.getNumRows(); r++) {
    var v = sh.getRange(r, 1, 1, 5).getValues()[0];
    if (String(v[0]).trim() && !v[4]) { sh.getRange(r, 5).setValue(newId_()); if (v[3] !== true && v[3] !== false) sh.getRange(r, 4).insertCheckboxes(); }
    if (String(v[0]).trim()) sh.getRange(r, 6).setValue(stamp_());
  }
}

// 在「收貨人」最下面自己加一列：自動補上打勾框與修改時間
function pplEdit_(e, sh) {
  var row = e.range.getRow();
  if (row < 2) return;
  for (var r = row; r < row + e.range.getNumRows(); r++) {
    var v = sh.getRange(r, 1, 1, 4).getValues()[0];
    if (!String(v[0]).trim() && !String(v[1]).trim()) continue;
    if (v[3] !== true && v[3] !== false) sh.getRange(r, 4).insertCheckboxes();
    sh.getRange(r, 5).setValue(stamp_());
  }
}

// 建立／補齊「工地資料」「收貨人」分頁（可在編輯器直接執行）
function setupSites() {
  siteSheets_(book_());
}

// 清除所有叫料單（重新開始測試用）：清空「訂單」「明細」「已刪除」，刪掉舊的備份分頁，
// 手機下次同步時也會把這個時間以前的叫料紀錄清掉。
function clearAllOrders() {
  var ss = book_(), so = orderSheet_(ss), sl = lineSheet_(ss);
  PropertiesService.getScriptProperties().setProperty("RESET_AT", String(Date.now()));
  [so, sl, ss.getSheetByName(SH_DEL)].forEach(function (sh) {
    if (sh && sh.getLastRow() > 1) clearRows_(sh, sh.getLastRow() - 1);
  });
  ss.getSheets().forEach(function (sh) { if (/^備份(訂單|明細)_/.test(sh.getName())) ss.deleteSheet(sh); });
}
function clearRows_(sh, n) {
  if (sh.getMaxRows() <= n + 1) sh.insertRowsAfter(sh.getMaxRows(), 5);
  sh.deleteRows(2, n);
}

// ---------- 電腦版：廠商名單、案場採購紀錄 ----------
// 把「常用廠商名單_整理版.xlsx」用「檔案 → 匯入 → 插入新工作表」匯進這份試算表，就會有這兩個分頁。
// 第一列是標題；程式會自動在最後補「聯絡人」「電話」「刪除（打勾）」欄。刪除＝打勾，可以恢復。
var TABLES = { "常用廠商名單": ["聯絡人", "電話", "不送貨地區"], "案場採購紀錄": [] };
var DEL_COL = "刪除（打勾）";
function tableSheet_(name) {
  if (!Object.prototype.hasOwnProperty.call(TABLES, name)) return { error: "沒有這個分頁" };
  var sh = book_().getSheetByName(name);
  if (!sh) return { error: "試算表裡還沒有「" + name + "」分頁，請先把常用廠商名單 Excel 匯入" };
  var head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(function (h) { return String(h).trim(); });
  TABLES[name].concat([DEL_COL]).forEach(function (h) {
    if (head.indexOf(h) < 0) { head.push(h); sh.getRange(1, head.length).setValue(h).setFontWeight("bold"); }
  });
  return { sh: sh, head: head };
}
function getTable_(name) {
  var t = tableSheet_(name);
  if (t.error) return { ok: false, error: t.error, missing: true };
  var n = t.sh.getLastRow() - 1;
  var vals = n > 0 ? t.sh.getRange(2, 1, n, t.head.length).getDisplayValues() : [];
  var di = t.head.indexOf(DEL_COL);
  var rows = [];
  vals.forEach(function (r, i) {
    if (!r.some(function (v, k) { return k !== di && String(v).trim(); })) return;
    rows.push({ row: i + 2, v: r.map(function (v, k) { return k === di ? (String(v).toUpperCase() === "TRUE" || String(v) === "是") : String(v); }) });
  });
  return { ok: true, head: t.head, rows: rows };
}
// {name, row:列號(新增填0), values:{標題:值}, del:true/false}
function saveRow_(body, who) {
  var t = tableSheet_(String(body.name || ""));
  if (t.error) return { ok: false, error: t.error };
  var sh = t.sh, head = t.head, row = Number(body.row) || 0;
  if (row < 2 || row > sh.getLastRow()) { row = sh.getLastRow() + 1; }
  var cur = sh.getRange(row, 1, 1, head.length).getValues()[0];
  var vals = body.values || {};
  head.forEach(function (h, k) {
    if (h === DEL_COL) { if (typeof body.del === "boolean") cur[k] = body.del; return; }
    if (Object.prototype.hasOwnProperty.call(vals, h)) cur[k] = String(vals[h]);
  });
  sh.getRange(row, 1, 1, head.length).setValues([cur]);
  sh.getRange(row, head.indexOf(DEL_COL) + 1).insertCheckboxes();
  return getTable_(String(body.name));
}

// ---------- 電腦版：出貨核對 ----------
// 試算表「出貨核對」分頁一張叫料單一列；照片存在雲端硬碟「叫料小幫手_出貨照片／工地／年-月」資料夾，只有這個 Google 帳號看得到。
var SH_SHIP = "出貨核對";
var SHIP_HEAD = ["訂單ID", "單號", "工地", "狀態", "核對人", "核對時間", "備註", "照片（檔案ID）", "到貨數量（程式用）", "照片判讀文字", "出貨單明細（程式用）"];
// 每張出貨單上的廠商品名、數量（之後對帳單核對用）；儲存出貨核對時整張叫料單的明細會重寫
var SH_SLIP = "出貨明細";
var SLIP_HEAD = ["叫料單ID", "叫料單號", "工地", "廠商", "出貨單號", "出貨日期", "廠商品名（出貨單上）", "數量", "對應叫料品項", "照片（檔案ID）", "核對人", "核對時間"];
function slipWrite_(id, no, site, slips, who, now) {
  var sh = ensureSheet_(book_(), SH_SLIP, SLIP_HEAD);
  if (sh.getFrozenRows() < 1) sh.setFrozenRows(1);
  var n = sh.getLastRow() - 1;
  if (n > 0) {
    var ids = sh.getRange(2, 1, n, 1).getValues();
    for (var i = n - 1; i >= 0; i--) if (String(ids[i][0]) === String(id)) sh.deleteRow(i + 2);
  }
  var rows = [];
  (slips || []).forEach(function (s) {
    (s.items || []).forEach(function (it) {
      if (!String(it.name || "").trim()) return;
      rows.push([id, no, site, s.vendor || "", s.no || "", s.date || "", it.name, it.qty === "" || it.qty == null ? "" : it.qty, it.lkName || "", s.fileId || "", who, now].map(String));
    });
  });
  if (rows.length) {
    var r0 = sh.getLastRow() + 1;
    sh.getRange(r0, 1, rows.length, SLIP_HEAD.length).setNumberFormat("@").setValues(rows);
  }
}
// 出貨品名對照：從「出貨明細」整理出「廠商出貨單上的寫法 → 我們叫料單的品名」，之後核對時同樣寫法會直接對到。
// 每次儲存出貨核對會重新整理；對錯的在「停用」欄打勾，之後就不會再用（重新整理時會保留打勾）。
var SH_SALIAS = "出貨品名對照";
var SALIAS_HEAD = ["廠商", "出貨單上的寫法", "對應叫料品名", "對到次數", "最近叫料單號", "最近核對時間", "停用（打勾）"];
function salKey_(raw, std) { return String(raw || "").replace(/\s+/g, "").toLowerCase() + "\u0001" + String(std || "").replace(/\s+/g, "").toLowerCase(); }
function shipAliasBuild_() {
  var ss = book_(), sd = ss.getSheetByName(SH_SLIP), sh = ensureSheet_(ss, SH_SALIAS, SALIAS_HEAD);
  if (sh.getFrozenRows() < 1) sh.setFrozenRows(1);
  var n0 = sh.getLastRow() - 1, off = {};
  if (n0 > 0) sh.getRange(2, 1, n0, SALIAS_HEAD.length).getValues().forEach(function (r) { if (r[6] === true || String(r[6]).toUpperCase() === "TRUE") off[salKey_(r[1], r[2])] = 1; });
  var g = {}, out = [], n = sd ? sd.getLastRow() - 1 : 0;
  if (n > 0) sd.getRange(2, 1, n, SLIP_HEAD.length).getValues().forEach(function (r) {
    var raw = String(r[6] || "").trim(), std = String(r[8] || "").trim();
    if (!raw || !std) return;
    var k = salKey_(raw, std), at = r[11] instanceof Date ? Utilities.formatDate(r[11], "Asia/Taipei", "yyyy-MM-dd HH:mm") : String(r[11] || "");
    var x = g[k];
    if (!x) { x = g[k] = { v: String(r[3] || ""), raw: raw, std: std, ids: {}, no: "", at: "" }; out.push(x); }
    x.ids[String(r[0])] = 1;
    if (at >= x.at) { x.at = at; x.no = String(r[1] || ""); if (r[3]) x.v = String(r[3]); }
  });
  out.sort(function (a, b) { return a.v.localeCompare(b.v) || a.std.localeCompare(b.std); });
  var rows = out.map(function (x) { return [x.v, x.raw, x.std, String(Object.keys(x.ids).length), x.no, x.at, off[salKey_(x.raw, x.std)] ? true : false]; });
  if (n0 > 0) sh.getRange(2, 1, n0, SALIAS_HEAD.length).clearContent();
  if (rows.length) {
    sh.getRange(2, 1, rows.length, 6).setNumberFormat("@").setValues(rows.map(function (r) { return r.slice(0, 6); }));
    sh.getRange(2, 7, rows.length, 1).setNumberFormat("General").insertCheckboxes().setValues(rows.map(function (r) { return [r[6]]; }));
  }
  if (n0 > rows.length) sh.getRange(rows.length + 2, 7, n0 - rows.length, 1).removeCheckboxes();
  return rows;
}
function shipAliasList_() {
  var sh = book_().getSheetByName(SH_SALIAS), rows;
  if (!sh || sh.getLastRow() < 2) rows = shipAliasBuild_();
  else rows = sh.getRange(2, 1, sh.getLastRow() - 1, SALIAS_HEAD.length).getValues();
  return rows.filter(function (r) { return String(r[1]).trim() && String(r[2]).trim(); }).map(function (r) {
    return { v: String(r[0]), raw: String(r[1]), std: String(r[2]), n: +r[3] || 1, no: String(r[4]), at: r[5] instanceof Date ? Utilities.formatDate(r[5], "Asia/Taipei", "yyyy-MM-dd HH:mm") : String(r[5]), off: r[6] === true || String(r[6]).toUpperCase() === "TRUE" };
  });
}
var SHIP_ROOT = "叫料小幫手_出貨照片";
function shipSheet_() {
  var sh = ensureSheet_(book_(), SH_SHIP, SHIP_HEAD);
  if (sh.getLastColumn() < SHIP_HEAD.length) sh.getRange(1, 1, 1, SHIP_HEAD.length).setValues([SHIP_HEAD]).setFontWeight("bold").setBackground("#e8f0e4");
  return sh;
}
function shipRows_(sh) {
  var n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, SHIP_HEAD.length).getValues() : [];
}
function shipRec_(r) {
  var recv = {};
  try { recv = JSON.parse(r[8] || "{}"); } catch (e) {}
  var slips = [];
  try { slips = JSON.parse(r[10] || "[]"); } catch (e) {}
  return { id: String(r[0]), no: String(r[1]), site: String(r[2]), status: String(r[3]), who: String(r[4]),
    at: r[5] instanceof Date ? Utilities.formatDate(r[5], "Asia/Taipei", "yyyy-MM-dd HH:mm") : String(r[5]),
    note: String(r[6]), photos: String(r[7]).split(",").filter(String), recv: recv, text: String(r[9] || ""), slips: slips };
}
function shipFind_(sh, id) {
  var rows = shipRows_(sh);
  for (var i = 0; i < rows.length; i++) if (String(rows[i][0]) === String(id)) return { row: i + 2, r: rows[i] };
  return null;
}
function shipPut_(sh, body, f, patch) {
  var r = f ? f.r : [String(body.id), "", "", "", "", "", "", "", "{}", "", "[]"];
  r[1] = String(body.no || r[1]); r[2] = String(body.site || r[2]);
  patch(r);
  var row = f ? f.row : sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, SHIP_HEAD.length).setNumberFormat("@").setValues([r.map(String)]);
  return shipRec_(r);
}
function shipFolder_(site, month) {
  var get = function (parent, name) {
    var it = parent ? parent.getFoldersByName(name) : DriveApp.getFoldersByName(name);
    return it.hasNext() ? it.next() : (parent ? parent.createFolder(name) : DriveApp.createFolder(name));
  };
  return get(get(get(null, SHIP_ROOT), site || "未填工地"), month);
}
// 用 Google 雲端硬碟內建的文字辨識讀照片上的字（印刷字比較準，手寫的要人工確認）
function shipOcr_(blob) {
  var tok = ScriptApp.getOAuthToken(), bd = "jlbd" + Date.now();
  var meta = JSON.stringify({ name: "ocr_tmp_" + Date.now(), mimeType: "application/vnd.google-apps.document" });
  var payload = Utilities.newBlob("--" + bd + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + meta + "\r\n--" + bd + "\r\nContent-Type: " + blob.getContentType() + "\r\n\r\n").getBytes()
    .concat(blob.getBytes()).concat(Utilities.newBlob("\r\n--" + bd + "--").getBytes());
  var res = UrlFetchApp.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", {
    method: "post", contentType: "multipart/related; boundary=" + bd, payload: payload, headers: { Authorization: "Bearer " + tok }, muteHttpExceptions: true });
  var doc = JSON.parse(res.getContentText());
  if (!doc.id) return "";
  var txt = UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/files/" + doc.id + "/export?mimeType=text/plain", { headers: { Authorization: "Bearer " + tok }, muteHttpExceptions: true }).getContentText("UTF-8");
  try { DriveApp.getFileById(doc.id).setTrashed(true); } catch (e) {}
  return String(txt || "").trim();
}
function ship_(body, who) {
  var sh = shipSheet_(), now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm");
  if (body.action === "shipList") {
    var all = {};
    shipRows_(sh).forEach(function (r) { if (r[0]) { var x = shipRec_(r); delete x.text; all[x.id] = x; } });
    return { ok: true, ships: all };
  }
  if (body.action === "shipAlias") return { ok: true, alias: shipAliasList_() };
  if (body.action === "shipAliasOff") {
    var sa = book_().getSheetByName(SH_SALIAS), na = sa ? sa.getLastRow() - 1 : 0, kk = salKey_(body.raw, body.std);
    if (na > 0) sa.getRange(2, 1, na, SALIAS_HEAD.length).getValues().forEach(function (r, i) { if (salKey_(r[1], r[2]) === kk) sa.getRange(i + 2, 7).setValue(!!body.off); });
    return { ok: true };
  }
  var id = String(body.id || "");
  if (!id) return { ok: false, error: "缺少叫料單" };
  var f = shipFind_(sh, id);
  if (body.action === "shipGet") return { ok: true, ship: f ? shipRec_(f.r) : null };
  if (body.action === "shipSave") {
    var rec = shipPut_(sh, body, f, function (r) {
      r[3] = String(body.status || ""); r[4] = who; r[5] = now; r[6] = String(body.note || "");
      r[8] = JSON.stringify(body.recv || {});
      if (body.slips) r[10] = JSON.stringify(body.slips).slice(0, 45000);
    });
    if (body.slips) {
      slipWrite_(id, String(body.no || rec.no), String(body.site || rec.site), body.slips, who, now);
      try { shipAliasBuild_(); } catch (e) {}
    }
    return { ok: true, ship: rec };
  }
  if (body.action === "shipPhoto") {
    var data = String(body.data || "");
    if (!data || data.length > 8000000) return { ok: false, error: "照片太大或是空的" };
    var mime = /^image\/(jpeg|png|webp|heic)$/.test(body.mime) ? body.mime : "image/jpeg";
    var month = now.slice(0, 7), site = String(body.site || (f && f.r[2]) || "");
    var blob = Utilities.newBlob(Utilities.base64Decode(data), mime, (body.no || id) + "_" + now.replace(/[ :]/g, "") + ".jpg");
    var file = shipFolder_(site, month).createFile(blob);
    var text = "";
    try { text = shipOcr_(blob); } catch (e) { text = ""; }
    var rec = shipPut_(sh, body, f, function (r) {
      r[7] = String(r[7]).split(",").filter(String).concat([file.getId()]).join(",");
      if (text) r[9] = text.slice(0, 40000);
    });
    return { ok: true, ship: rec, fileId: file.getId(), text: text };
  }
  var fid = String(body.fileId || "");
  if (!f || String(f.r[7]).split(",").indexOf(fid) < 0) return { ok: false, error: "找不到這張照片" };
  if (body.action === "shipImg") {
    var b = DriveApp.getFileById(fid).getBlob();
    return { ok: true, mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
  }
  if (body.action === "shipDelPhoto") {
    try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) {}
    return { ok: true, ship: shipPut_(sh, body, f, function (r) {
      r[7] = String(r[7]).split(",").filter(function (x) { return x && x !== fid; }).join(",");
    }) };
  }
  return { ok: false, error: "未知的動作" };
}
// 第一次用出貨核對前，在編輯器選這個函式按「執行」，讓 Google 允許程式存取雲端硬碟。
function authShip() {
  DriveApp.getRootFolder();
  UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/about?fields=user", { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  shipSheet_();
}

// ---------- LINE 助理：簽收單（送貨單）照片判讀後，自動放進「出貨核對」 ----------
// LINE 助理用 Gemini 讀完簽收單後 POST：
//   { "action":"lineShip", "key":"<LINE_KEY>", "msgId":"LINE 照片的雲端檔案ID（重送＝更新）", "from":"傳送人／群組",
//     "siteHint":"LINE 群組對照表的工程名稱", "model":"辨識模型", "photo":{ "mime":"image/jpeg", "data":"<base64>" },
//     "slip":{ "vendor":"廠商", "no":"出貨單號", "date":"2026-12-15", "site":"單上的工地", "address":"送貨地址",
//              "signer":"簽收人", "signed":true, "note":"單上的備註", "items":[{ "name":"品名規格", "qty":10, "unit":"支" }] } }
//   加 "del":true＝刪掉這張（LINE 打「不是簽收單」）。
// 1) 照片存到雲端「叫料小幫手_出貨照片／工地／月份」（和電腦版出貨核對上傳的照片同一個地方）
// 2) 用工地、日期、品項找最像的叫料單；對到就把照片和出貨單明細放進那張單的「出貨核對」，狀態標「簽收單待確認」
//    （到貨數量要管理員打開那張單確認、按「儲存核對結果」才算數）
// 3) 每張簽收單都記在「簽收單」分頁；電腦版「出貨核對 → LINE 簽收單」看得到，沒對到或對錯的可以手動改
var SH_RCPT = "簽收單";
var RCPT_HEAD = ["編號", "收到時間", "傳送人／群組", "工地", "廠商", "出貨單號", "出貨日期", "簽收人", "有簽名", "品項", "照片（檔案ID）", "照片連結", "叫料單ID", "叫料單號", "對應方式", "辨識模型", "備註", "明細（程式用）"];
var RCPT_WAIT = "簽收單待確認";
function rcptSheet_() {
  var sh = ensureSheet_(book_(), SH_RCPT, RCPT_HEAD);
  if (sh.getFrozenRows() < 1) sh.setFrozenRows(1);
  return sh;
}
function rcptRows_(sh) {
  var n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, RCPT_HEAD.length).getValues() : [];
}
function rcptFind_(sh, id) {
  var rows = rcptRows_(sh);
  for (var i = 0; i < rows.length; i++) if (String(rows[i][0]) === String(id)) return { row: i + 2, r: rows[i] };
  return null;
}
function rcptRec_(r) {
  var items = [];
  try { items = JSON.parse(r[17] || "[]"); } catch (e) {}
  var fmt = function (v) { return v instanceof Date ? Utilities.formatDate(v, "Asia/Taipei", "yyyy-MM-dd HH:mm") : String(v || ""); };
  return { id: String(r[0]), at: fmt(r[1]), from: String(r[2]), site: String(r[3]), vendor: String(r[4]), no: String(r[5]),
    date: fmt(r[6]).slice(0, 10), signer: String(r[7]), signed: String(r[8]), fileId: String(r[10]), url: String(r[11]),
    orderId: String(r[12]), orderNo: String(r[13]), how: String(r[14]), model: String(r[15]), note: String(r[16]), items: items };
}
function rcptWrite_(sh, f, rec) {
  var r = [rec.id, rec.at, rec.from, rec.site, rec.vendor, rec.no, rec.date, rec.signer, rec.signed,
    (rec.items || []).map(function (it) { return it.name + (it.qty !== "" && it.qty != null ? " " + it.qty + (it.unit || "") : ""); }).join("\n").slice(0, 45000),
    rec.fileId, rec.url, rec.orderId, rec.orderNo, rec.how, rec.model, rec.note, JSON.stringify(rec.items || []).slice(0, 45000)];
  var row = f ? f.row : sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, RCPT_HEAD.length).setNumberFormat("@").setValues([r.map(String)]);
}
// ---- 比對：品名只比中文字＋數字（尺寸），寫法不同也對得到 ----
var RC_FRAC = { "½": "1/2", "¼": "1/4", "¾": "3/4", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8" };
function rcNorm_(s) {
  return String(s || "").replace(/(\d)?\s*([½¼¾⅛⅜⅝⅞])/g, function (m, d, f) { return (d ? d + "-" : "") + RC_FRAC[f]; })
    .replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/[″”〃]/g, '"').replace(/[×*]/g, "x").toLowerCase();
}
function rcNums_(s) {
  s = rcNorm_(s).replace(/(\d+(?:\.\d+)?)\s*分/g, function (m, n) { return String(+(n / 8).toFixed(3)) + '"'; });
  var out = {}, re = /(\d+)\s*-\s*(\d+)\/(\d+)|(\d+)\/(\d+)|(\d+(?:\.\d+)?)/g, m;
  while ((m = re.exec(s))) { var v = m[1] ? (+m[1] + m[2] / m[3]) : m[4] ? (m[4] / m[5]) : +m[6]; if (v > 0) out[String(+v.toFixed(3))] = 1; }
  return Object.keys(out);
}
function rcCjk_(s) {
  return rcNorm_(s).replace(/電鍍鋅|熱浸鋅/g, "鍍鋅").replace(/白鐵|不鏽鋼/g, "不銹鋼").replace(/膨脹螺絲|膨脹螺栓/g, "壁虎")
    .replace(/南亞|大洋|紅泥|橘色|桔色|灰色|桔厚|灰厚|桔薄|灰薄|鍍鋅|接頭|\(?厚的\)?/g, "").replace(/[^一-鿿]/g, "");
}
function rcDice_(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length === 1 || b.length === 1) return (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) ? 0.6 : 0;
  var A = {}, n = 0, ta = 0, tb = 0, i, g;
  for (i = 0; i < a.length - 1; i++) { g = a.substr(i, 2); A[g] = (A[g] || 0) + 1; ta++; }
  for (i = 0; i < b.length - 1; i++) { g = b.substr(i, 2); tb++; if (A[g]) { A[g]--; n++; } }
  return ta + tb ? 2 * n / (ta + tb) : 0;
}
function rcLineText_(l) { return [l.brand || "", l.name || "", l.size == null ? "" : String(l.size), l.spec || ""].join(" ").replace(/\s+/g, " ").trim(); }
function rcItemSim_(raw, l, alias) {
  var full = rcLineText_(l), k = rcNorm_(raw).replace(/\s+/g, "");
  if (alias && alias[k] && alias[k][rcNorm_(full).replace(/\s+/g, "")]) return 1;
  var t = rcDice_(rcCjk_(raw), rcCjk_(full)), A = rcNums_(raw), B = rcNums_(full);
  var inter = B.filter(function (v) { return A.indexOf(v) >= 0; }).length;
  var num = A.length || B.length ? inter / Math.max(A.length, B.length, 1) : 0.5;
  return 0.6 * t + 0.4 * num;
}
function rcSiteOk_(orderSite, hints) {
  var s = String(orderSite || "").replace(/\s+/g, "");
  if (!s) return false;
  return hints.some(function (h) { h = String(h || "").replace(/\s+/g, ""); return h && (h === s || h.indexOf(s) >= 0 || (h.length >= 2 && s.indexOf(h) >= 0)); });
}
function rcDays_(a, b) { var x = Date.parse(a), y = Date.parse(b); return isFinite(x) && isFinite(y) ? (x - y) / 86400000 : null; }
// 回傳 { best:{id,no,site,dueDate,score,frac}, list:[前三名] }
function rcptMatch_(slip, siteHint) {
  var ss = book_(), items = (slip.items || []).filter(function (it) { return it.name; });
  var day = lnDate_(slip.date) || Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd");
  var done = {}, sh = ss.getSheetByName(SH_SHIP);
  if (sh) shipRows_(sh).forEach(function (r) { if (String(r[3]) === "已到齊") done[String(r[0])] = 1; });
  var alias = {};
  try { shipAliasList_().forEach(function (a) { if (a.off) return; var k = rcNorm_(a.raw).replace(/\s+/g, ""); (alias[k] = alias[k] || {})[rcNorm_(a.std).replace(/\s+/g, "")] = 1; }); } catch (e) {}
  var hints = [siteHint, slip.site, slip.address].filter(function (h) { return String(h || "").trim(); });
  var all = rowsToOrders_(ss).filter(function (x) {
    var o = x.order || {};
    if (done[x.id] || !(o.lines || []).length) return false;
    var od = rcDays_(day, o.orderDate);
    return od === null || (od >= -3 && od <= 60);   // 出貨日期在訂貨日前 3 天～後 60 天內
  });
  var bySite = all.filter(function (x) { return rcSiteOk_(x.order.site, hints); });
  var pool = bySite.length ? bySite : all;
  var scored = pool.map(function (x) {
    var o = x.order, hit = 0;
    items.forEach(function (it) {
      var b = 0;
      o.lines.forEach(function (l) { b = Math.max(b, rcItemSim_(it.name, l, alias)); });
      if (b >= 0.45) hit++;
    });
    var frac = items.length ? hit / items.length : 0, dd = rcDays_(day, o.dueDate);
    var near = dd === null ? 0 : Math.max(0, 1 - Math.abs(dd) / 14);
    return { id: x.id, no: o.no || "", site: o.site || "", dueDate: o.dueDate || "", frac: frac, score: frac + 0.15 * near + (bySite.length ? 0.2 : 0) };
  }).sort(function (a, b) { return b.score - a.score; });
  var best = scored[0], need = bySite.length ? 0.5 : 0.7;
  // 只有工地對到、品項讀不到（例如照片很糊）：工地裡只有一張待核對的單就用那張
  if (best && best.frac < need && !(bySite.length === 1 && !items.length)) best = null;
  return { best: best || null, list: scored.slice(0, 3) };
}
// ---- 放進／拿出某張叫料單的出貨核對 ----
function rcptDetach_(rec) {
  if (!rec.orderId) return;
  var sh = shipSheet_(), f = shipFind_(sh, rec.orderId);
  if (!f) return;
  shipPut_(sh, { id: rec.orderId }, f, function (r) {
    var slips = [];
    try { slips = JSON.parse(r[10] || "[]"); } catch (e) {}
    r[10] = JSON.stringify(slips.filter(function (s) { return s.rid !== rec.id; })).slice(0, 45000);
    r[7] = String(r[7]).split(",").filter(function (x) { return x && x !== rec.fileId; }).join(",");
    if (r[3] === RCPT_WAIT && !slips.some(function (s) { return s.rid && s.rid !== rec.id; })) r[3] = "";
  });
}
function rcptAttach_(rec, order) {
  var sh = shipSheet_(), f = shipFind_(sh, order.id);
  shipPut_(sh, { id: order.id, no: order.no, site: order.site }, f, function (r) {
    var slips = [];
    try { slips = JSON.parse(r[10] || "[]"); } catch (e) {}
    slips = slips.filter(function (s) { return s.rid !== rec.id; });
    slips.push({ vendor: rec.vendor, no: rec.no, date: rec.date, fileId: rec.fileId, rid: rec.id, line: 1,
      items: (rec.items || []).map(function (it) { return { name: it.name, qty: it.qty === "" || it.qty == null ? "" : it.qty, lk: "" }; }) });
    r[10] = JSON.stringify(slips).slice(0, 45000);
    if (rec.fileId && String(r[7]).split(",").indexOf(rec.fileId) < 0) r[7] = String(r[7]).split(",").filter(String).concat([rec.fileId]).join(",");
    if (!r[3] || r[3] === "未核對") r[3] = RCPT_WAIT;
  });
  rec.orderId = order.id; rec.orderNo = order.no;
}
function lineShip_(body) {
  var key = LINE_KEY_FIXED || PropertiesService.getScriptProperties().getProperty("LINE_KEY");
  if (!key || String(body.key || "") !== key) return { ok: false, error: "LINE_KEY 不正確" };
  var sh = rcptSheet_(), now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm");
  var msgId = String(body.msgId || "").replace(/[^\w\-]/g, "").slice(0, 60);
  var id = msgId ? "rc" + msgId : "rc" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  var f = rcptFind_(sh, id), old = f ? rcptRec_(f.r) : null;
  if (body.del) {
    if (!old) return { ok: true, done: false };
    rcptDetach_(old);
    try { if (old.fileId) DriveApp.getFileById(old.fileId).setTrashed(true); } catch (e) {}
    sh.deleteRow(f.row);
    return { ok: true, done: true };
  }
  var s = body.slip || {};
  var rec = {
    id: id, at: old ? old.at : now, from: String(body.from || "").trim(),
    site: String(s.site || "").trim(), vendor: String(s.vendor || "").trim(), no: String(s.no || "").trim(),
    date: lnDate_(s.date), signer: String(s.signer || "").trim(), signed: s.signed === true ? "有" : s.signed === false ? "沒有" : "",
    fileId: old ? old.fileId : "", url: old ? old.url : "", orderId: "", orderNo: "", how: "", model: String(body.model || ""),
    note: [String(s.note || "").trim(), String(s.address || "").trim() ? "送貨地址：" + String(s.address).trim() : ""].filter(String).join("；"),
    items: (s.items || []).map(function (it) {
      return { name: String((it && (it.name || it.item)) || "").replace(/\s+/g, " ").trim(), qty: it && it.qty !== "" && it.qty != null && isFinite(lnQty_(it.qty)) && /\d/.test(String(it.qty)) ? lnQty_(it.qty) : "", unit: String((it && it.unit) || "").trim() };
    }).filter(function (it) { return it.name; })
  };
  // 工地：先用單上寫的，再用 LINE 群組對照表的工程名稱，最後用工地名單比對
  var sites = getSites_(book_()).filter(function (x) { return !x.off; }), hints = [body.siteHint, rec.site, s.address];
  var hit = null;
  sites.forEach(function (x) { if (rcSiteOk_(x.name, hints.filter(Boolean)) && (!hit || x.name.length > hit.name.length)) hit = x; });
  if (hit) rec.site = hit.name; else if (!rec.site) rec.site = String(body.siteHint || "").trim();
  // 照片
  var ph = body.photo || {}, data = String(ph.data || "");
  if (data) {
    if (data.length > 12000000) return { ok: false, error: "照片太大" };
    var mime = /^image\/(jpeg|png|webp|heic)$/.test(ph.mime) ? ph.mime : "image/jpeg";
    var nm = ["簽收單", rec.vendor, rec.no, now.replace(/[ :\-]/g, "")].filter(String).join("_").replace(/[\\\/:*?"<>|]/g, "") + ".jpg";
    var file = shipFolder_(rec.site || "未填工地", (rec.date || now).slice(0, 7)).createFile(Utilities.newBlob(Utilities.base64Decode(data), mime, nm));
    if (old && old.fileId) { try { DriveApp.getFileById(old.fileId).setTrashed(true); } catch (e) {} }
    rec.fileId = file.getId(); rec.url = file.getUrl();
  }
  if (old) rcptDetach_(old);
  var m = rcptMatch_(rec, body.siteHint);
  if (m.best) { rcptAttach_(rec, m.best); rec.how = "自動（像 " + Math.round(m.best.frac * 100) + "%）"; }
  else rec.how = "沒對到";
  rcptWrite_(sh, f, rec);
  return { ok: true, id: id, site: rec.site, n: rec.items.length,
    matched: m.best ? { id: m.best.id, no: m.best.no, site: m.best.site, dueDate: m.best.dueDate, pct: Math.round(m.best.frac * 100) } : null,
    maybe: m.best ? [] : m.list.map(function (x) { return { no: x.no, site: x.site, pct: Math.round(x.frac * 100) }; }) };
}
// 電腦版（管理員）：LINE 簽收單清單、照片、手動改對應的叫料單
function shipRcpt_(body) {
  var sh = rcptSheet_();
  if (body.action === "shipRcptList") {
    return { ok: true, list: rcptRows_(sh).filter(function (r) { return r[0]; }).map(rcptRec_).reverse().slice(0, 500) };
  }
  var f = rcptFind_(sh, String(body.rid || ""));
  if (!f) return { ok: false, error: "找不到這張簽收單" };
  var rec = rcptRec_(f.r);
  if (body.action === "shipRcptImg") {
    if (!rec.fileId) return { ok: false, error: "這張沒有照片" };
    var b = DriveApp.getFileById(rec.fileId).getBlob();
    return { ok: true, mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
  }
  if (body.action === "shipRcptLink") {
    var oid = String(body.orderId || "");
    rcptDetach_(rec);
    rec.orderId = ""; rec.orderNo = ""; rec.how = "沒對到";
    if (oid) {
      var o = rowsToOrders_(book_()).filter(function (x) { return x.id === oid; })[0];
      if (!o) return { ok: false, error: "找不到這張叫料單" };
      rcptAttach_(rec, { id: o.id, no: o.order.no || "", site: o.order.site || "" });
      rec.how = "手動";
    }
    rcptWrite_(sh, f, rec);
    return { ok: true, rcpt: rec };
  }
  return { ok: false, error: "未知的動作" };
}

// ---------- 電腦版：價目表 ----------
// 試算表「價目表」分頁一列一個「廠商 × 品項」的價格；原始報價單檔案存在雲端硬碟「叫料小幫手_報價單／廠商／民國年」。只有管理員能用。
var SH_PRICE = "價目表";
var PRICE_HEAD = ["編號", "廠商", "日期", "品名規格", "材質", "尺寸", "規格標準", "單位", "單價", "牌價", "折數", "工地／報價單號", "來源檔", "雲端檔案ID", "資料狀態／備註", "上傳人", "上傳時間"];
var PRICE_ROOT = "叫料小幫手_報價單";
function priceSheet_() {
  var sh = ensureSheet_(book_(), SH_PRICE, PRICE_HEAD);
  if (sh.getFrozenRows() < 1) sh.setFrozenRows(1);
  return sh;
}
function priceRows_(sh) {
  var n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, PRICE_HEAD.length).getValues() : [];
}
function priceWrite_(sh, row, rows) {
  if (!rows.length) return;
  var rg = sh.getRange(row, 1, rows.length, PRICE_HEAD.length);
  rg.setNumberFormat("@");
  sh.getRange(row, 9, rows.length, 3).setNumberFormat("#,##0.####");
  rg.setValues(rows.map(function (r) {
    return PRICE_HEAD.map(function (h, i) {
      var v = r[i] == null ? "" : r[i];
      if (v instanceof Date) v = Utilities.formatDate(v, "Asia/Taipei", "yyyy-MM-dd HH:mm");
      if (i >= 8 && i <= 10) { var n = Number(String(v).replace(/[,\s]/g, "")); return String(v).trim() !== "" && isFinite(n) ? n : String(v); }
      return String(v);
    });
  }));
}
function priceFolder_(vendor, date) {
  var get = function (parent, name) {
    var it = parent ? parent.getFoldersByName(name) : DriveApp.getFoldersByName(name);
    return it.hasNext() ? it.next() : (parent ? parent.createFolder(name) : DriveApp.createFolder(name));
  };
  var y = (String(date || "").match(/^\d{2,3}/) || [String(new Date().getFullYear() - 1911)])[0];
  return get(get(get(null, PRICE_ROOT), vendor || "未填廠商"), y + "年");
}
// 羿萱自己整理的「各廠商品項比價表」（從對帳單整理的實際進價）。每次打開價目表都直接讀最新的，只讀不改。
// 讀名稱開頭是「比價總表」的分頁，靠第一列標題找欄位，所以欄位順序可以變，但標題名稱和分頁名稱不要改。
var PRICE_EXT_ID = "1GD1TsCIZmtWWoM45ybbpsuI9kueO7hhaUGkmjcYuGlU";
var PRICE_EXT_NAME = "各廠商品項比價表";
var PRICE_EXT_TAB = "比價總表";
// 優先從「逐筆明細」＋「手動補登」自己算（每家廠商 × 品名：最低／最高／最近單價），所以改這兩個分頁或「疑似誤判」的決定都會同步。
// 逐筆明細「納入查詢」寫「排除」的不算；疑似誤判「你的決定」寫「排除」的不算，寫「修正」會照建議改單價。
// 找不到逐筆明細時，才改讀「比價總表」。
// 從逐筆明細算一次要一分多鐘，所以改成「事先算好」：
// 每 30 分鐘自動檢查一次（觸發條件 priceExtRefresh，第一次打開價目表時會自己裝好），比價表有改（雲端硬碟的「上次修改時間」變了）才重算，
// 算好的存在快取和雲端硬碟「叫料小幫手_報價單」資料夾裡的「比價表算好的.json.gz」。大家打開價目表都直接拿算好的，最多晚 30 分鐘同步（Gmail 帳號的觸發條件每天總共只能跑 90 分鐘，算一次要一分多鐘，所以不能太頻繁）。
// 送到網頁的格式是精簡版（每筆只有：廠商、月份、品名、單位、單價、工地、備註），網頁再自己展開，資料量小很多。
var PEXT_FILE = "比價表算好的.json.gz";
function priceExtCompact_(r) { return [r[1], r[2], r[3], r[7], r[8], r[11], r[14]]; }
function priceExtStamp_() { try { return String(DriveApp.getFileById(PRICE_EXT_ID).getLastUpdated().getTime()); } catch (e) { return ""; } }
function priceExtLoad_() {
  var cache = CacheService.getScriptCache(), gz = null;
  try {
    var meta = JSON.parse(cache.get("pextc_meta") || "null");
    if (meta) {
      var keys = []; for (var i = 0; i < meta.n; i++) keys.push("pextc_" + i);
      var got = cache.getAll(keys), parts = [];
      for (var k = 0; k < keys.length; k++) { if (got[keys[k]] == null) { parts = null; break; } parts.push(got[keys[k]]); }
      if (parts) gz = Utilities.newBlob(Utilities.base64Decode(parts.join("")), "application/x-gzip");
    }
  } catch (e) { gz = null; }
  var fromFile = false;
  if (!gz) {
    try {
      var fid = PropertiesService.getScriptProperties().getProperty("PEXT_FILE_ID");
      if (fid) { gz = DriveApp.getFileById(fid).getBlob(); gz.setContentType("application/x-gzip"); fromFile = true; }
    } catch (e) { gz = null; }
  }
  if (!gz) return null;
  try {
    var data = JSON.parse(Utilities.ungzip(gz).getDataAsString("UTF-8"));
    if (fromFile) priceExtCachePut_(gz);
    return data;
  } catch (e) { return null; }
}
function priceExtCachePut_(gz) {
  try {
    var txt = Utilities.base64Encode(gz.getBytes()), put = {}, n = 0, cache = CacheService.getScriptCache();
    for (var p = 0; p < txt.length; p += 90000) put["pextc_" + (n++)] = txt.slice(p, p + 90000);
    cache.putAll(put, 21600);
    cache.put("pextc_meta", JSON.stringify({ n: n }), 21600);
  } catch (e) {}
}
function priceExtSave_(rows, stamp) {
  var data = { stamp: stamp, at: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm"), rows: rows.map(priceExtCompact_) };
  var gz = Utilities.gzip(Utilities.newBlob(JSON.stringify(data), "application/json", PEXT_FILE + ".json"), PEXT_FILE);
  priceExtCachePut_(gz);
  var props = PropertiesService.getScriptProperties();
  try {
    var fid = props.getProperty("PEXT_FILE_ID"), f = null;
    if (fid) { try { f = DriveApp.getFileById(fid); if (f.isTrashed()) f = null; } catch (e) { f = null; } }
    if (f) Drive_setContent_(f, gz);
    else { f = priceFolder_root_().createFile(gz); props.setProperty("PEXT_FILE_ID", f.getId()); }
  } catch (e) {}
  if (stamp) props.setProperty("PEXT_STAMP", stamp);
  return data;
}
function priceFolder_root_() { var it = DriveApp.getFoldersByName(PRICE_ROOT); return it.hasNext() ? it.next() : DriveApp.createFolder(PRICE_ROOT); }
// 雲端硬碟檔案換內容（DriveApp 只能直接寫文字，所以用 Drive API 上傳二進位）
function Drive_setContent_(f, blob) {
  var r = UrlFetchApp.fetch("https://www.googleapis.com/upload/drive/v3/files/" + f.getId() + "?uploadType=media", {
    method: "patch", contentType: "application/x-gzip", payload: blob.getBytes(),
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
  });
  if (r.getResponseCode() >= 300) throw new Error("更新檔案失敗 " + r.getResponseCode());
}
// 觸發條件每 30 分鐘跑一次：比價表有改才重算
function priceExtRefresh() {
  var stamp = priceExtStamp_(), props = PropertiesService.getScriptProperties();
  if (stamp && props.getProperty("PEXT_STAMP") === stamp && props.getProperty("PEXT_FILE_ID")) return;
  var res = priceExtCompute_();
  if (!res.error) priceExtSave_(res.rows, stamp);
}
function priceExtEnsureTrigger_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("PEXT_TRIG")) return;
  try {
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === "priceExtRefresh"; });
    if (!has) ScriptApp.newTrigger("priceExtRefresh").timeBased().everyMinutes(30).create();
    props.setProperty("PEXT_TRIG", "1");
  } catch (e) {}
}
// 拿算好的（精簡格式）；完全沒有算過才當場算（第一次會比較久）
function priceExtRows_() {
  priceExtEnsureTrigger_();
  var d = priceExtLoad_();
  if (d) return { rows: d.rows, error: "", at: d.at };
  var stamp = priceExtStamp_(), res = priceExtCompute_();
  if (res.error) return { rows: [], error: res.error, at: "" };
  d = priceExtSave_(res.rows, stamp);
  return { rows: d.rows, error: "", at: d.at };
}
function priceExtCompute_() {
  try {
    var book = SpreadsheetApp.openById(PRICE_EXT_ID), det = priceExtTab_(book, "逐筆明細");
    if (det) return priceExtFromDetail_(book, det);
  } catch (e) {
    return { rows: [], error: String(e.message || e) };
  }
  return priceExtFromSummary_();
}
// 找分頁：名稱剛好一樣的優先，不然找名稱開頭一樣的（例如後面加了「（勿改名）」）
function priceExtTab_(book, name) {
  var ex = book.getSheetByName(name);
  if (ex) return ex;
  var all = book.getSheets();
  for (var i = 0; i < all.length; i++) if (all[i].getName().trim().indexOf(name) === 0) return all[i];
  return null;
}
function priceExtHead_(row) { return row.map(function (h) { return String(h).replace(/\s/g, ""); }); }
function priceExtCol_(head, name) { for (var i = 0; i < head.length; i++) if (head[i].indexOf(name) === 0) return i; return -1; }
function priceExtFromDetail_(book, det) {
  var num = function (v) { var n = Number(String(v == null ? "" : v).replace(/[,\s$元]/g, "")); return String(v == null ? "" : v).trim() !== "" && isFinite(n) ? n : null; };
  // 疑似誤判的決定
  var drop = {}, fix = {}, sus = priceExtTab_(book, "疑似誤判");
  if (sus && sus.getLastRow() > 1) {
    var sv = sus.getDataRange().getValues(), sh0 = priceExtHead_(sv[0]);
    var cDec = priceExtCol_(sh0, "你的決定"), cId = priceExtCol_(sh0, "編號"), cFix = -1;
    for (var j = 0; j < sh0.length; j++) if (!sh0[j] && j > cId) { cFix = j; break; }
    if (cDec >= 0 && cId >= 0) for (var i = 1; i < sv.length; i++) {
      var dec = String(sv[i][cDec]).trim(), id = String(sv[i][cId]).trim();
      if (!dec || !id) continue;
      if (/排除|刪|不要/.test(dec)) drop[id] = 1;
      else if (/修正|照建議|改/.test(dec)) { var fx = num(dec.replace(/[^\d.]/g, "")); if (fx == null && cFix >= 0) { try { fx = num((JSON.parse(String(sv[i][cFix])).fix || {}).price); } catch (e) {} } if (fx != null) fix[id] = fx; }
    }
  }
  var lines = [];
  var take = function (sh, manual) {
    if (!sh || sh.getLastRow() < 2) return;
    // 只讀需要的欄（逐筆明細有很長的網址欄，整張讀會很慢）
    var n = sh.getLastRow(), w = sh.getLastColumn(), h = priceExtHead_(sh.getRange(1, 1, 1, w).getValues()[0]);
    var c = { month: priceExtCol_(h, "帳單月份"), vendor: priceExtCol_(h, "廠商"), site: priceExtCol_(h, "工地"), date: priceExtCol_(h, "日期"), name: priceExtCol_(h, "品名規格"), unit: priceExtCol_(h, "單位"), price: priceExtCol_(h, "單價"), inc: priceExtCol_(h, "納入查詢"), id: priceExtCol_(h, "編號") };
    if (c.name < 0 || c.vendor < 0 || c.price < 0) return;
    var cols = {}, v = [];
    Object.keys(c).forEach(function (k) { if (c[k] >= 0) cols[c[k]] = sh.getRange(1, c[k] + 1, n, 1).getValues(); });
    for (var i0 = 0; i0 < n; i0++) { var row = []; for (var ci in cols) row[ci] = cols[ci][i0][0]; v.push(row); }
    for (var i = 1; i < v.length; i++) {
      var r = v[i], id = c.id >= 0 ? String(r[c.id]).trim() : "";
      if (c.inc >= 0 && /排除/.test(String(r[c.inc]))) continue;
      if (id && drop[id]) continue;
      var name = String(r[c.name]).trim(), vendor = String(r[c.vendor]).trim(), p = id && fix[id] != null ? fix[id] : num(r[c.price]);
      if (!name || !vendor || p == null || p <= 0) continue;
      var m = c.month >= 0 ? r[c.month] : "";
      if (m instanceof Date) m = (m.getFullYear() - 1911) + "/" + ("0" + (m.getMonth() + 1)).slice(-2);
      m = String(m || "").trim();
      var d = c.date >= 0 ? r[c.date] : "";
      if (d instanceof Date) d = ("0" + (d.getMonth() + 1)).slice(-2) + "/" + ("0" + d.getDate()).slice(-2);
      var mk = (m.match(/^(\d{2,3})\D+(\d{1,2})/) || []);
      var sort = mk.length ? ("00" + mk[1]).slice(-3) + ("0" + mk[2]).slice(-2) : "00000";
      lines.push({ k: vendor + "\u0001" + name, vendor: vendor, name: name, unit: c.unit >= 0 ? String(r[c.unit] || "").trim() : "", p: p, m: m, sort: sort + String(d || ""), site: c.site >= 0 ? String(r[c.site] || "").trim() : "" });
    }
  };
  take(det, false);
  take(priceExtTab_(book, "手動補登"), true);
  var g = {}, order = [];
  lines.forEach(function (x) {
    var y = g[x.k];
    if (!y) { y = g[x.k] = { vendor: x.vendor, name: x.name, n: 0, lo: x.p, hi: x.p, last: x }; order.push(x.k); }
    y.n++; if (x.p < y.lo) y.lo = x.p; if (x.p > y.hi) y.hi = x.p;
    if (x.sort >= y.last.sort) y.last = x;
  });
  var out = order.map(function (k, i) {
    var y = g[k], note = [];
    if (y.lo !== y.hi) note.push("最低 " + y.lo + "／最高 " + y.hi);
    note.push("買過 " + y.n + " 次");
    return ["X-" + (i + 1), y.vendor, y.last.m, y.name, "", "", "", y.last.unit, y.last.p, "", "", y.last.site, PRICE_EXT_NAME, "", note.join("・"), "", ""];
  });
  return { rows: out, error: "" };
}
function priceExtFromSummary_() {
  try {
    // 分頁名稱只要開頭是「比價總表」就讀（例如「比價總表（叫料小幫手讀取・勿改名）」）；剛好叫「比價總表」的優先。
    var tabs = SpreadsheetApp.openById(PRICE_EXT_ID).getSheets(), sh = null;
    tabs.forEach(function (t) { var n = t.getName().trim(); if (n === PRICE_EXT_TAB || (!sh && n.indexOf(PRICE_EXT_TAB) === 0)) sh = n === PRICE_EXT_TAB ? t : (sh || t); });
    if (!sh) return { rows: [], error: "找不到「" + PRICE_EXT_TAB + "」分頁" };
    var v = sh.getDataRange().getValues();
    if (v.length < 2) return { rows: [], error: "" };
    var head = v[0].map(function (h) { return String(h).replace(/\s/g, ""); });
    var col = function (name) { return head.indexOf(name); };
    var c = { name: col("品名規格"), unit: col("單位"), vendor: col("廠商"), n: col("購買次數"), lo: col("最低單價"), hi: col("最高單價"), last: col("最近單價"), month: col("最近月份") };
    if (c.name < 0 || c.vendor < 0 || c.last < 0) return { rows: [], error: "「" + PRICE_EXT_TAB + "」第一列要有「品名規格」「廠商」「最近單價」" };
    var get = function (r, i) { return i < 0 ? "" : r[i]; };
    var out = [];
    for (var i = 1; i < v.length; i++) {
      var r = v[i], name = String(get(r, c.name)).trim(), vendor = String(get(r, c.vendor)).trim(), p = get(r, c.last);
      if (!name || !vendor || String(p).trim() === "") continue;
      var m = get(r, c.month);
      if (m instanceof Date) m = (m.getFullYear() - 1911) + "/" + ("0" + (m.getMonth() + 1)).slice(-2);
      var note = [];
      if (String(get(r, c.lo)) !== "" && String(get(r, c.hi)) !== "" && String(get(r, c.lo)) !== String(get(r, c.hi))) note.push("最低 " + get(r, c.lo) + "／最高 " + get(r, c.hi));
      if (String(get(r, c.n)) !== "") note.push("買過 " + get(r, c.n) + " 次");
      out.push(["X-" + i, vendor, String(m || ""), name, "", "", "", String(get(r, c.unit) || ""), p, "", "", "", PRICE_EXT_NAME, "", note.join("・"), "", ""]);
    }
    return { rows: out, error: "" };
  } catch (e) {
    return { rows: [], error: String(e.message || e) };
  }
}
function price_(body, who) {
  var sh = priceSheet_(), now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm");
  if (body.action === "priceList") {
    var own = priceRows_(sh).filter(function (r) { return r[0]; }).map(function (r) {
      return r.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, "Asia/Taipei", "yyyy-MM-dd HH:mm") : v; });
    });
    var ext = priceExtRows_();
    // extc：比價表的精簡格式 [廠商, 月份, 品名, 單位, 單價, 工地, 備註]，網頁自己展開
    return { ok: true, head: PRICE_HEAD, rows: own, extc: ext.rows, ext: { n: ext.rows.length, error: ext.error, name: PRICE_EXT_NAME, at: ext.at } };
  }
  if (body.action === "priceFile") {
    var data = String(body.data || "");
    if (!data || data.length > 30000000) return { ok: false, error: "檔案太大或是空的（上限約 20MB）" };
    var mime = String(body.mime || "application/octet-stream");
    var blob = Utilities.newBlob(Utilities.base64Decode(data), mime, String(body.name || ("報價單_" + now.replace(/[ :]/g, ""))));
    var file = priceFolder_(String(body.vendor || ""), String(body.date || "")).createFile(blob);
    var text = "";
    if (body.ocr && /^image\/|^application\/pdf$/.test(mime)) { try { text = shipOcr_(blob); } catch (e) { text = ""; } }
    return { ok: true, fileId: file.getId(), name: file.getName(), text: text };
  }
  if (body.action === "priceGetFile") {
    var fid = String(body.fileId || ""), okf = priceRows_(sh).some(function (r) { return String(r[13]) === fid; });
    if (!fid || !okf) return { ok: false, error: "找不到這個檔案" };
    var b = DriveApp.getFileById(fid).getBlob();
    return { ok: true, mime: b.getContentType(), name: b.getName(), data: Utilities.base64Encode(b.getBytes()) };
  }
  if (body.action === "priceAdd") {
    var add = (body.rows || []).slice(0, 2000), base = "P" + Date.now().toString(36);
    var rows = add.map(function (v, i) {
      var r = PRICE_HEAD.map(function (h, k) { return v[k] == null ? "" : v[k]; });
      r[0] = base + "-" + i; r[15] = who; r[16] = now;
      return r;
    }).filter(function (r) { return String(r[3]).trim(); });
    priceWrite_(sh, sh.getLastRow() + 1, rows);
    return { ok: true, added: rows.length, ids: rows.map(function (r) { return r[0]; }) };
  }
  if (body.action === "priceSave") {
    var all = priceRows_(sh), id = String(body.id || "");
    for (var i = 0; i < all.length; i++) if (String(all[i][0]) === id) {
      var r = all[i].slice(), v = body.v || [];
      for (var k = 1; k <= 14; k++) if (v[k] != null) r[k] = v[k];
      r[15] = who; r[16] = now;
      priceWrite_(sh, i + 2, [r]);
      return { ok: true };
    }
    return { ok: false, error: "找不到這一筆" };
  }
  if (body.action === "priceDel") {
    var ids = {}; (body.ids || []).forEach(function (x) { ids[String(x)] = 1; });
    var all2 = priceRows_(sh), keep = all2.filter(function (r) { return !ids[String(r[0])]; }), n = all2.length - keep.length;
    if (!n) return { ok: true, deleted: 0 };
    if (n <= 10) { for (var j = all2.length - 1; j >= 0; j--) if (ids[String(all2[j][0])]) sh.deleteRow(j + 2); }
    else { sh.getRange(2, 1, all2.length, PRICE_HEAD.length).clearContent(); priceWrite_(sh, 2, keep); }
    return { ok: true, deleted: n };
  }
  return { ok: false, error: "未知的動作" };
}

// ---------- 電腦版：比價下單（只有管理員） ----------
// 每張叫料單一列「採購下單」：每個品項選哪家廠商、比價單價、議價單價；另外攤平寫一份「採購明細」給帳單核對用。
var SH_PO = "採購下單";
var PO_HEAD = ["叫料單ID", "單號", "工地", "狀態", "下單廠商", "下單日期", "預定送貨", "比價金額（未稅）", "下單金額（未稅）", "採購人", "更新時間", "備註", "明細（程式用）"];
var SH_POL = "採購明細";
var POL_HEAD = ["叫料單ID", "單號", "工地", "廠商", "下單日期", "預定送貨", "品名規格", "單位", "數量", "比價單價", "議價單價", "金額（未稅）", "比價排名", "改選原因", "價目表品項", "採購人", "更新時間"];
function poSheet_() { return ensureSheet_(book_(), SH_PO, PO_HEAD); }
function poRows_(sh) {
  var n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, PO_HEAD.length).getValues() : [];
}
function poRec_(r) {
  var lines = {};
  try { lines = JSON.parse(r[12] || "{}"); } catch (e) {}
  var t = function (v) { return v instanceof Date ? Utilities.formatDate(v, "Asia/Taipei", "yyyy-MM-dd HH:mm") : String(v); };
  return { id: String(r[0]), no: String(r[1]), site: String(r[2]), status: String(r[3]), vendors: String(r[4]),
    date: t(r[5]), due: t(r[6]), quoted: r[7] === "" ? "" : +r[7], total: r[8] === "" ? "" : +r[8], who: String(r[9]), at: t(r[10]), note: String(r[11]), lines: lines };
}
function polWrite_(id, no, site, rec, who, now) {
  var sh = ensureSheet_(book_(), SH_POL, POL_HEAD);
  var n = sh.getLastRow() - 1;
  if (n > 0) {
    var ids = sh.getRange(2, 1, n, 1).getValues();
    for (var i = n - 1; i >= 0; i--) if (String(ids[i][0]) === String(id)) sh.deleteRow(i + 2);
  }
  if (rec.status !== "已下單") return;
  var rows = [];
  Object.keys(rec.lines || {}).forEach(function (k) {
    var l = rec.lines[k] || {};
    if (!l.v) return;
    var p = l.p !== "" && l.p != null ? +l.p : (l.q !== "" && l.q != null ? +l.q : "");
    var amt = p === "" || !(+l.qty) ? "" : Math.round(p * (+l.qty) * 100) / 100;
    rows.push([id, no, site, l.v, rec.date || "", rec.due || "", l.name || "", l.unit || "", l.qty == null ? "" : l.qty,
      l.q == null ? "" : l.q, l.p == null ? "" : l.p, amt, l.rank || "", l.why || "", l.k || "", who, now]);
  });
  if (rows.length) {
    var r0 = sh.getLastRow() + 1;
    sh.getRange(r0, 1, rows.length, 8).setNumberFormat("@");
    sh.getRange(r0, 1, rows.length, POL_HEAD.length).setValues(rows);
  }
}
function po_(body, who) {
  var sh = poSheet_(), now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm");
  if (body.action === "poList") {
    var all = {};
    poRows_(sh).forEach(function (r) { if (r[0]) { var x = poRec_(r); all[x.id] = x; } });
    return { ok: true, pos: all };
  }
  var id = String(body.id || "");
  if (!id) return { ok: false, error: "缺少叫料單" };
  var rows = poRows_(sh), row = 0, r = null;
  for (var i = 0; i < rows.length; i++) if (String(rows[i][0]) === id) { row = i + 2; r = rows[i]; break; }
  if (body.action === "poSave") {
    var st = String(body.status || "比價中");
    var lines = body.lines || {};
    var vs = {};
    Object.keys(lines).forEach(function (k) { if (lines[k] && lines[k].v) vs[lines[k].v] = 1; });
    var nr = [id, String(body.no || (r && r[1]) || ""), String(body.site || (r && r[2]) || ""), st, Object.keys(vs).join("、"),
      String(body.date || ""), String(body.due || ""), body.quoted === "" || body.quoted == null ? "" : +body.quoted,
      body.total === "" || body.total == null ? "" : +body.total, who, now, String(body.note || ""), JSON.stringify(lines).slice(0, 45000)];
    if (!row) row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 7).setNumberFormat("@");
    sh.getRange(row, 1, 1, PO_HEAD.length).setValues([nr]);
    var rec = poRec_(nr);
    polWrite_(id, rec.no, rec.site, rec, who, now);
    return { ok: true, po: rec };
  }
  if (body.action === "poDel") {
    if (row) sh.deleteRow(row);
    polWrite_(id, "", "", { status: "", lines: {} }, who, now);
    return { ok: true };
  }
  return { ok: false, error: "未知的動作" };
}

// ---------- 電腦版：品名對照（只有管理員） ----------
// 各家廠商品名寫法不同；電腦版會自動算標準品名，這裡只記「人工改過」的：廠商＋原文品名 → 標準品名（「-」＝不要跟別家合併）。
var SH_ALIAS = "品名對照";
var ALIAS_HEAD = ["廠商", "廠商品名（原文）", "標準品名", "設定人", "設定時間"];
function alias_(body, who) {
  var sh = ensureSheet_(book_(), SH_ALIAS, ALIAS_HEAD);
  var n = sh.getLastRow() - 1, rows = n > 0 ? sh.getRange(2, 1, n, ALIAS_HEAD.length).getValues() : [];
  var key = function (v, raw) { return String(v || "") + "\u0001" + String(raw || "").trim(); };
  if (body.action === "aliasList") {
    var all = {};
    rows.forEach(function (r) { if (String(r[1]).trim() && String(r[2]).trim()) all[key(r[0], r[1])] = String(r[2]).trim(); });
    return { ok: true, alias: all };
  }
  if (body.action === "aliasSave") {
    var now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm");
    (body.rows || []).slice(0, 500).forEach(function (a) {
      var k = key(a[0], a[1]), std = String(a[2] == null ? "" : a[2]).trim(), at = -1;
      for (var i = 0; i < rows.length; i++) if (key(rows[i][0], rows[i][1]) === k) { at = i; break; }
      if (!std) { if (at >= 0) { sh.deleteRow(at + 2); rows.splice(at, 1); } return; }
      var r = [String(a[0] || ""), String(a[1] || "").trim(), std, who, now];
      if (at >= 0) { sh.getRange(at + 2, 1, 1, ALIAS_HEAD.length).setNumberFormat("@").setValues([r]); rows[at] = r; }
      else { sh.getRange(rows.length + 2, 1, 1, ALIAS_HEAD.length).setNumberFormat("@").setValues([r]); rows.push(r); }
    });
    return { ok: true };
  }
  return { ok: false, error: "未知的動作" };
}


// ---------- LINE 助理：判讀好的叫料單自動建立到電腦版 ----------
// 1) 在 Apps Script 編輯器執行一次 setupLineKey，到「執行記錄」複製金鑰（LINE_KEY）。
// 2) 重新部署（部署 → 管理部署作業 → 編輯 → 版本選「新版本」）。
// 3) LINE 助理判讀完叫料單後，用 POST 把 JSON 送到這個網頁應用程式網址：
//    { "action":"lineOrder", "key":"<LINE_KEY>",
//      "from":"傳訊息的人（選填）", "msgId":"LINE 訊息ID（選填，重送不會重複建單）",
//      "order":{ "site":"工地", "dueDate":"2026-12-05", "contact":"收貨人", "contactTel":"電話", "note":"備註",
//                "lines":[{ "name":"品名", "size":"尺寸", "spec":"規格", "unit":"支", "qty":20, "remark":"備註" }] },
//      "text":"判讀出來的原文（選填；沒有 order.lines 時，會用跟電腦版「匯入叫料單」一樣的方式從文字讀材料）",
//      "photo":"叫料單照片的雲端硬碟連結（選填）" }
//    同一個 msgId 再送一次＝更新那張單（管理員在電腦版改過的就不會被蓋掉）；加 "del":true＝刪掉那張單。
//    回傳 { ok:true, id, no, site, n:品項數 }。
// 建好的單在電腦版「叫料紀錄」，叫料人顯示「LINE助理」，鈴鐺會跳通知；打開確認、改好按「儲存修改」即可。
var LINE_WHO = "LINE助理";
// 和 LINE 助理約定的金鑰（直接寫在這裡就不用執行 setupLineKey；公開的程式庫請留空）
var LINE_KEY_FIXED = "";
function setupLineKey() {
  var p = PropertiesService.getScriptProperties();
  var k = p.getProperty("LINE_KEY");
  if (!k) { k = Utilities.getUuid().replace(/-/g, ""); p.setProperty("LINE_KEY", k); }
  Logger.log("LINE_KEY = " + k);
  return k;
}
function resetLineKey() {
  PropertiesService.getScriptProperties().deleteProperty("LINE_KEY");
  return setupLineKey();
}
function lnQty_(v) {
  var s = String(v == null ? "" : v).replace(/[０-９．]/g, function (c) { return c === "．" ? "." : String.fromCharCode(c.charCodeAt(0) - 65248); }).replace(/,/g, "");
  var m = s.match(/\d+(\.\d+)?/);
  return m ? +m[0] : 0;
}
function lnDate_(v) {
  var t = String(v == null ? "" : v).trim(), p2 = function (x) { return ("0" + x).slice(-2); };
  if (!t) return "";
  var m = t.match(/(\d{4})\s*[年\/\-.]\s*(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})/);
  if (m) return m[1] + "-" + p2(m[2]) + "-" + p2(m[3]);
  m = t.match(/^(\d{2,3})\s*[年\/\-.]\s*(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})/);
  if (m) return (+m[1] + 1911) + "-" + p2(m[2]) + "-" + p2(m[3]);
  m = t.match(/^(\d{1,2})\s*[\/月]\s*(\d{1,2})/);
  if (m) {
    var now = new Date(), y = now.getFullYear();
    if (+m[1] < now.getMonth() + 1 - 6) y++;
    return y + "-" + p2(m[1]) + "-" + p2(m[2]);
  }
  return t;
}
function lnLine_(name, qty, unit, ex) {
  ex = ex || {};
  var id = "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  return { id: id, vk: "c|" + id, ik: "custom", cat: "LINE", name: String(name || "").trim(), size: String(ex.size == null ? "" : ex.size).trim(), spec: String(ex.spec || "").trim(), list: null, priceNote: "", unit: String(unit || "").trim() || "個", qty: lnQty_(qty), price: null, remark: String(ex.remark || "").trim(), arrTime: "", supplier: "" };
}
// 和電腦版 impText 同樣的讀法：每行「品名＋數量＋單位」
function lnParseText_(t, o) {
  t = String(t || "");
  var m = t.match(/叫料單\s*[（(]\s*([^）)]+?)\s*[）)]/) || t.match(/(?:工地|工程名稱|案場)\s*[:：]\s*(\S+)/);
  if (m && !o.site) o.site = m[1];
  var dm = t.match(/(?:交貨|到貨|要料)(?:日期|日)?\s*[:：]?\s*(\d{2,4}[\/\-.年]\d{1,2}[\/\-.月]\d{1,2}|\d{1,2}[\/月]\d{1,2})/);
  if (dm && !o.dueDate) o.dueDate = lnDate_(dm[1]);
  var cm = t.match(/收貨人\s*[:：]\s*([^\s,，0-9]+)\s*([0-9][0-9\-]{7,})?/);
  if (cm && !o.contact) { o.contact = cm[1]; o.contactTel = o.contactTel || cm[2] || ""; }
  t.split(/\r?\n/).forEach(function (line) {
    var l = line.replace(/^\s*(\d+\s*[.、．)）]|[-•・*●▪])\s*/, "").trim();
    if (!l || /^(📝|📥|📁|https?:)/.test(l) || /^叫料單|^(工地|工程名稱|案場|交貨|到貨|要料|收貨人|電話|備註)\s*(日期|日)?\s*[:：]/.test(l)) return;
    var mm = l.match(/^(.+?)\s*[×xX*]?\s*([0-9０-９]+(?:\.[0-9]+)?)\s*([^\d\s０-９.,，、]{1,3})\s*$/);
    if (!mm || !/\S/.test(mm[1]) || /^(下載|共|合計|交貨|到貨|收貨人|電話)/.test(mm[1])) return;
    o.lines.push(lnLine_(mm[1].replace(/[\s　]+$/, ""), mm[2], mm[3]));
  });
}
function lineOrder_(body) {
  var key = LINE_KEY_FIXED || PropertiesService.getScriptProperties().getProperty("LINE_KEY");
  if (!key) return { ok: false, error: "後台還沒設定 LINE_KEY：請在 Apps Script 執行一次 setupLineKey" };
  if (String(body.key || "") !== key) return { ok: false, error: "LINE_KEY 不正確" };
  var src = body.order || {}, ss = book_();
  var n = new Date(), tz = "Asia/Taipei";
  var msgId = String(body.msgId || "").replace(/[^\w\-]/g, "").slice(0, 60);
  // LINE 上打「不是叫料單」：刪掉這張（管理員已經改過的就不動）
  if (body.del) {
    if (!msgId) return { ok: false, error: "刪除要給 msgId" };
    var so0 = orderSheet_(ss), c0 = findOrder_(so0, "ln" + msgId);
    if (!c0) return { ok: true, done: false };
    if (c0.rev) return { ok: true, done: false, kept: "管理員已經改過，不刪" };
    return adminOrder_({ action: "adminDeleteOrder", id: "ln" + msgId, owner: LINE_WHO }, LINE_WHO);
  }
  var o = {
    id: msgId ? "ln" + msgId : "ln" + n.getTime().toString(36) + Math.random().toString(36).slice(2, 6),
    no: String(src.no || "") || "LN" + Utilities.formatDate(n, tz, "yyyyMMdd-HHmmss"),
    site: String(src.site || "").trim(), company: String(src.company || "").trim(),
    orderDate: lnDate_(src.orderDate) || Utilities.formatDate(n, tz, "yyyy-MM-dd"),
    dueDate: lnDate_(src.dueDate), contact: String(src.contact || "").trim(), contactTel: String(src.contactTel || "").trim(),
    contact2: String(src.contact2 || "").trim(), contactTel2: String(src.contactTel2 || "").trim(),
    note: String(src.note || "").trim(), exported: false, lines: [],
    src: "line", lineFrom: String(body.from || "").trim(), lineText: String(body.text || "").slice(0, 8000),
    linePhoto: /^https:\/\/(drive|docs)\.google\.com\//.test(String(body.photo || "")) ? String(body.photo) : "", saved: n.getTime()
  };
  (src.lines || src.items || []).forEach(function (l) {
    if (!l) return;
    var name = String(l.name || l.item || "").trim();
    if (!name) return;
    // 數量沒辨識到的也留著（數量 0），電腦版存檔前會提醒補數量
    o.lines.push(lnLine_(name, l.qty == null ? l.quantity : l.qty, l.unit, l));
  });
  if (!o.lines.length && body.text) lnParseText_(body.text, o);
  if (!o.lines.length) return { ok: false, error: "讀不到材料：order.lines 是空的，text 裡也找不到「品名＋數量＋單位」" };
  // 工地：沒寫或寫得不完整時，用工地名單比對；有對到就帶入公司、收貨人
  var sites = getSites_(ss).filter(function (s) { return !s.off; }), hay = o.site + "\n" + (body.text || "");
  var site = sites.filter(function (s) { return s.name === o.site; })[0];
  if (!site) {
    var best = null;
    sites.forEach(function (s) { if (s.name && hay.indexOf(s.name) >= 0 && (!best || s.name.length > best.name.length)) best = s; });
    if (!best && o.site) sites.forEach(function (s) { if (s.name && s.name.indexOf(o.site) >= 0 && (!best || s.name.length < best.name.length)) best = s; });
    if (best) { site = best; o.site = best.name; }
  }
  if (site) {
    if (!o.company && site.co) o.company = site.co;
    var pp = (site.ppl || []).filter(function (p) { return p && p[0]; });
    if (!o.contact && pp[0]) { o.contact = pp[0][0]; o.contactTel = o.contactTel || pp[0][1] || ""; }
  }
  if (!o.company) o.company = COMPANIES[0] || "";
  var tag = "LINE 助理建立" + (o.lineFrom ? "（" + o.lineFrom + "）" : "") + "，請確認";
  o.note = o.note ? o.note + "；" + tag : tag;
  var so = orderSheet_(ss), sl = lineSheet_(ss);
  if (deletedIds_(ss)[o.id]) return { ok: false, error: "這張單已經被刪除過了" };
  var cur = findOrder_(so, o.id);
  if (cur && cur.rev) return { ok: true, id: o.id, no: o.no, site: o.site, n: o.lines.length, dup: true };
  if (cur && cur.data) { try { var old = JSON.parse(cur.data); if (old.no) o.no = old.no; if (old.orderDate) o.orderDate = old.orderDate; } catch (e) {} }
  upsert_(so, sl, o, LINE_WHO, 0);
  return { ok: true, id: o.id, no: o.no, site: o.site, n: o.lines.length, unknownSite: !site };
}
// 測試用：在編輯器執行，會建立一張測試單（之後到電腦版刪掉即可）
function testLineOrder() {
  var r = lineOrder_({ key: setupLineKey(), from: "測試", text: "工地：測試工地\n交貨日：2026/12/10\n1. 牙條 3分 20 支\n2. PVC 管 1\" 10 支" });
  Logger.log(JSON.stringify(r));
}

// LINE 助理自我學習用：列出管理員在電腦版按過「儲存修改」的 LINE 單（rev > since），附 LINE 原本的辨識結果和改好的品項
function lineFixes_(body) {
  var key = LINE_KEY_FIXED || PropertiesService.getScriptProperties().getProperty("LINE_KEY");
  if (!key || String(body.key || "") !== key) return { ok: false, error: "LINE_KEY 不正確" };
  var since = Number(body.since) || 0;
  var out = rowsToOrders_(book_()).filter(function (x) {
    var o = x.order || {};
    return o.src === "line" && x.rev > since && String(x.id).indexOf("ln") === 0;
  }).sort(function (a, b) { return a.rev - b.rev; }).slice(0, 20).map(function (x) {
    var o = x.order;
    return {
      pid: String(x.id).slice(2), at: x.rev, by: o.adminBy || "", site: o.site || "", photo: o.linePhoto || "",
      orig: o.lineText || "",
      final: (o.lines || []).map(function (l) {
        var nm = [(l.brand ? l.brand + " " : "") + (l.name || ""), l.spec || "", l.size == null ? "" : String(l.size)]
          .map(function (v) { return String(v).trim(); }).filter(String).join(" ");
        return { item: nm, qty: l.qty, unit: l.unit || "", catalog: !!(l.ik && l.ik !== "custom") };
      })
    };
  });
  return { ok: true, fixes: out };
}
