/**
 * SỔ THU CHI NHÀ MÌNH — Google Apps Script Backend (Chạy 24/7 miễn phí trên tài khoản Google của chú Hiệp)
 *
 * HƯỚNG DẪN NHANH:
 * 1. Tạo 1 Google Sheet mới (vd: "Sổ Thu Chi Nhà Mình") → Tiện ích mở rộng → Apps Script.
 * 2. Dán toàn bộ file này vào Code.gs và Lưu.
 * 3. Vào Cài đặt dự án (biểu tượng bánh răng) → Thuộc tính tập lệnh (Script Properties) → Thêm 2 dòng:
 *    - FAMILY_PIN       : Mã PIN gia đình 6 số (vd: 123456)
 *    - GEMINI_API_KEY   : Khóa miễn phí lấy ở https://aistudio.google.com/apikey
 * 4. Chọn hàm `setupFirstTime` trên thanh công cụ → bấm Chạy (Run) và cấp quyền 1 lần.
 * 5. Bấm Triển khai (Deploy) → Triển khai mới → Ứng dụng web:
 *    - Thực thi với tư cách: Tôi (Me)
 *    - Ai có quyền truy cập: Bất kỳ ai (Anyone)  [Dữ liệu đã được bảo vệ tuyệt đối bằng FAMILY_PIN]
 * 6. Copy đường link Web App (/exec) dán vào App Sổ Thu Chi!
 */

var SHEET_ENTRIES = 'GiaoDich';
var SHEET_SETTINGS = 'CaiDat';
var DRIVE_ROOT_NAME = 'SoThuChi_Anh';
var CALENDAR_NAME = '💰 Thu Chi';
var GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash'
];

var HEADERS = [
  'id', 'date', 'time', 'timestamp', 'type', 'amount', 'bucket', 'category',
  'title', 'note', 'person', 'locationName', 'lat', 'lng',
  'photoFileId', 'photoUrl', 'source', 'sourceHash', 'transferRef',
  'aiAuto', 'status', 'updatedAt', 'deleted'
];

// =========================================================================
// 1. HÀM CÀI ĐẶT LẦN ĐẦU (Chạy 1 lần duy nhất)
// =========================================================================
function setupFirstTime() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Hãy mở Apps Script từ bên trong một file Google Sheet!');

  // Tạo trang tính GiaoDich
  var entrySheet = ss.getSheetByName(SHEET_ENTRIES);
  if (!entrySheet) {
    entrySheet = ss.insertSheet(SHEET_ENTRIES);
  }
  if (entrySheet.getLastRow() === 0) {
    entrySheet.appendRow(HEADERS);
    entrySheet.setFrozenRows(1);
    entrySheet.getRange(1, 1, 1, HEADERS.length)
      .setFontWeight('bold')
      .setBackground('#2563EB')
      .setFontColor('#FFFFFF');
  }

  // Tạo trang tính CaiDat
  var setSheet = ss.getSheetByName(SHEET_SETTINGS);
  if (!setSheet) {
    setSheet = ss.insertSheet(SHEET_SETTINGS);
    setSheet.appendRow(['key', 'value']);
    setSheet.appendRow(['familyBudget', '0']);
    setSheet.appendRow(['jobTarget', '0']);
    setSheet.setFrozenRows(1);
  }

  // Tạo thư mục ảnh trên Google Drive
  var folder = getOrCreateRootFolder_();

  // Tạo Lịch phụ riêng trên Google Calendar
  var cal = getOrCreateExpenseCalendar_();

  var props = PropertiesService.getScriptProperties();
  var hasPin = !!props.getProperty('FAMILY_PIN');
  var hasGemini = !!props.getProperty('GEMINI_API_KEY');

  Logger.log('✅ CÀI ĐẶT HOÀN TẤT!');
  Logger.log('📄 Google Sheet: ' + ss.getName());
  Logger.log('📁 Thư mục ảnh Drive: ' + folder.getName() + ' (ID: ' + folder.getId() + ')');
  Logger.log('📅 Lịch phụ Google Calendar: ' + cal.getName() + ' (ID: ' + cal.getId() + ')');
  Logger.log('🔐 FAMILY_PIN: ' + (hasPin ? 'Đã cài' : '⚠️ CHƯA CÀI — hãy thêm vào Script Properties!'));
  Logger.log('✨ GEMINI_API_KEY: ' + (hasGemini ? 'Đã cài' : '⚠️ CHƯA CÀI — hãy thêm vào Script Properties để AI đọc bill!'));
}

// =========================================================================
// 2. ĐIỂM VÀO WEB APP (doGet / doPost)
// =========================================================================
function doGet() {
  return jsonOut_({ ok: true, app: 'SoThuChiNhaMinh', status: 'running' });
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);
    var action = String(payload.action || '').trim();

    if (!verifyPin_(payload.pin)) {
      return jsonOut_({ ok: false, error: 'Mã PIN gia đình chưa đúng!' });
    }

    if (action === 'ping') {
      var cal = getOrCreateExpenseCalendar_();
      return jsonOut_({
        ok: true,
        settings: readSettings_(),
        calendarName: cal.getName()
      });
    }

    if (action === 'sync') {
      return jsonOut_({
        ok: true,
        entries: readAllEntries_(),
        settings: readSettings_(),
        todayJobs: getTodayJobs_(payload.today || formatTodayYmd_())
      });
    }

    if (action === 'parseImage') {
      var parsed = parseImageWithGemini_(payload.base64, payload.mimeType || 'image/jpeg', payload.note || '', false);
      return jsonOut_({ ok: true, parsed: parsed });
    }

    if (action === 'saveSettings') {
      var savedSet = saveSettings_(payload.settings || {});
      return jsonOut_({ ok: true, settings: savedSet });
    }

    if (action === 'upsertEntry') {
      var prepped = prepareUpsertMediaAndAi_(payload);
      return withLock_(function () {
        var result = commitUpsertEntry_(prepped);
        return jsonOut_({ ok: true, entry: result.entry, duplicated: !!result.duplicated });
      });
    }

    if (action === 'deleteEntry') {
      return withLock_(function () {
        var deletedDate = handleDeleteEntry_(payload.id, payload.date);
        if (deletedDate) rebuildCalendarDay_(deletedDate);
        return jsonOut_({ ok: true, id: payload.id });
      });
    }

    if (action === 'rebuildCalendar') {
      return withLock_(function () {
        var dates = Array.isArray(payload.dates) ? payload.dates : [];
        var seen = {};
        for (var i = 0; i < dates.length; i++) {
          var ds = String(dates[i] || '').slice(0, 10);
          if (ds && !seen[ds]) {
            seen[ds] = true;
            rebuildCalendarDay_(ds);
          }
        }
        return jsonOut_({ ok: true, rebuilt: Object.keys(seen).length });
      });
    }

    if (action === 'shortcutUpload') {
      return withLock_(function () {
        var res = handleShortcutUpload_(payload);
        return jsonOut_(res);
      });
    }

    if (action === 'autoBankText') {
      return withLock_(function () {
        var res = handleAutoBankText_(payload);
        return jsonOut_(res);
      });
    }

    if (action === 'learnMerchant') {
      return withLock_(function () {
        var rules = learnMerchantRule_(payload.title, payload.bucket, payload.category);
        return jsonOut_({ ok: true, rulesCount: rules.length });
      });
    }

    return jsonOut_({ ok: false, error: 'Không hỗ trợ hành động: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function verifyPin_(pin) {
  var expected = String(PropertiesService.getScriptProperties().getProperty('FAMILY_PIN') || '').trim();
  if (!expected) throw new Error('Chưa đặt FAMILY_PIN trong Cài đặt dự án → Thuộc tính tập lệnh!');
  return String(pin || '').trim() === expected;
}

// =========================================================================
// 3. QUẢN LÝ GOOGLE SHEETS & CHỐNG TRÙNG
// =========================================================================
function getEntrySheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_ENTRIES);
  if (!sh) {
    setupFirstTime();
    sh = ss.getSheetByName(SHEET_ENTRIES);
  }
  return sh;
}

function rowToEntry_(row) {
  var obj = {};
  for (var i = 0; i < HEADERS.length; i++) {
    obj[HEADERS[i]] = row[i];
  }
  obj.amount = Number(obj.amount) || 0;
  obj.timestamp = Number(obj.timestamp) || 0;
  obj.updatedAt = Number(obj.updatedAt) || 0;
  obj.lat = obj.lat === '' || obj.lat == null ? null : Number(obj.lat);
  obj.lng = obj.lng === '' || obj.lng == null ? null : Number(obj.lng);
  obj.aiAuto = obj.aiAuto === true || obj.aiAuto === 'TRUE' || obj.aiAuto === 'true';
  obj.deleted = obj.deleted === true || obj.deleted === 'TRUE' || obj.deleted === 'true';
  // Chuẩn hóa date/time nếu Google Sheets tự chuyển kiểu Date
  if (obj.date instanceof Date) {
    obj.date = Utilities.formatDate(obj.date, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  } else {
    obj.date = String(obj.date || '').slice(0, 10);
  }
  if (obj.time instanceof Date) {
    obj.time = Utilities.formatDate(obj.time, Session.getScriptTimeZone(), 'HH:mm');
  } else {
    obj.time = String(obj.time || '').slice(0, 5);
  }
  return obj;
}

function entryToRow_(entry) {
  return HEADERS.map(function (h) {
    var v = entry[h];
    if (v === undefined || v === null) return '';
    return v;
  });
}

function readAllEntries_(includeDeleted) {
  var sh = getEntrySheet_();
  var lastRow = sh.getLastRow();
  if (lastRow <= 1) return [];
  var values = sh.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    if (!values[i][0]) continue;
    var item = rowToEntry_(values[i]);
    if (!includeDeleted && item.deleted) continue;
    out.push(item);
  }
  return out;
}

// Bước 1 (NGOÀI LOCK — chạy song song nhiều ảnh cùng lúc): AI đọc bill + upload ảnh Drive
function prepareUpsertMediaAndAi_(payload) {
  var incoming = payload.entry || {};
  if (!incoming.id) incoming.id = Utilities.getUuid();

  var cleanB64 = String(payload.photoBase64 || '').replace(/\s+/g, '');

  // Nếu ảnh lưu nhanh chưa có số tiền → tự nhờ AI đọc ngầm (lấy luôn tiền, quán, ngày giờ trên bill & mã GD)!
  if (cleanB64 && payload.autoParseIfMissingAmount && (!incoming.amount || incoming.status === 'needs_price')) {
    try {
      var ai = parseImageWithGemini_(cleanB64, payload.mimeType || 'image/jpeg', incoming.note || incoming.title || '', false);
      if (ai) {
        if (ai.amount > 0) incoming.amount = ai.amount;
        if (!incoming.title || incoming.title === 'Ảnh chưa điền giá' || incoming.title === 'Đang đọc hóa đơn...' || incoming.title === 'Khoản chi' || incoming.title === 'Chi tiêu') {
          if (ai.title) incoming.title = ai.title;
        }
        if (ai.type === 'thu' || ai.type === 'chi') incoming.type = ai.type;
        if (ai.bucket) incoming.bucket = ai.bucket;
        if (ai.category && ai.category !== 'Khác') incoming.category = ai.category;
        if (ai.transferRef) incoming.transferRef = ai.transferRef;
        if (!incoming.hasExifTime) {
          if (ai.dateFromImage) incoming.date = ai.dateFromImage;
          if (ai.timeFromImage) incoming.time = ai.timeFromImage;
        }
        if (incoming.amount > 0) incoming.status = 'done';
      }
    } catch (_) { /* giữ nguyên nếu AI tạm bận */ }
  }

  var uploadedNewFileId = '';
  if (cleanB64 && !incoming.photoFileId) {
    var savedPhoto = savePhotoToDrive_(cleanB64, payload.photoMimeType || 'image/jpeg', incoming.date || formatTodayYmd_(), incoming.id);
    incoming.photoFileId = savedPhoto.fileId;
    incoming.photoUrl = savedPhoto.fileUrl;
    uploadedNewFileId = savedPhoto.fileId;
  }

  return {
    entry: incoming,
    skipCalendarRebuild: !!payload.skipCalendarRebuild,
    uploadedNewFileId: uploadedNewFileId
  };
}

// Bước 2 (TRONG LOCK <0.5s): Chống trùng + ghi Google Sheet + cập nhật Calendar
function commitUpsertEntry_(prepped) {
  var incoming = prepped.entry || {};
  if (!incoming.id) incoming.id = Utilities.getUuid();

  var sh = getEntrySheet_();
  var lastRow = sh.getLastRow();
  var values = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, HEADERS.length).getValues() : [];

  var existingRowIdx = -1;
  var existingEntry = null;
  var allActive = [];

  for (var i = 0; i < values.length; i++) {
    var rec = rowToEntry_(values[i]);
    if (!rec.deleted) allActive.push(rec);
    if (String(rec.id) === String(incoming.id)) {
      existingRowIdx = i + 2;
      existingEntry = rec;
    }
  }

  // Chống trùng cho bản ghi mới theo sourceHash hoặc transferRef
  if (existingRowIdx === -1 && isDuplicateRecord(allActive, incoming)) {
    if (prepped.uploadedNewFileId) {
      try { DriveApp.getFileById(prepped.uploadedNewFileId).setTrashed(true); } catch (_) {}
    }
    return { entry: incoming, duplicated: true };
  }

  var finalEntry = {
    id: String(incoming.id),
    date: String(incoming.date || formatTodayYmd_()).slice(0, 10),
    time: String(incoming.time || formatNowHm_()).slice(0, 5),
    timestamp: Number(incoming.timestamp) || Date.now(),
    type: incoming.type === 'thu' ? 'thu' : 'chi',
    amount: Math.max(0, Math.round(Number(incoming.amount) || 0)),
    bucket: normalizeBucket_(incoming.bucket),
    category: String(incoming.category || 'Khác'),
    title: String(incoming.title || (incoming.type === 'thu' ? 'Thu nhập' : 'Chi tiêu')),
    note: String(incoming.note || ''),
    person: incoming.person === 'Vợ' ? 'Vợ' : 'Hiệp',
    locationName: String(incoming.locationName || ''),
    lat: incoming.lat == null ? '' : incoming.lat,
    lng: incoming.lng == null ? '' : incoming.lng,
    photoFileId: String(incoming.photoFileId || (existingEntry ? existingEntry.photoFileId : '') || ''),
    photoUrl: String(incoming.photoUrl || (existingEntry ? existingEntry.photoUrl : '') || ''),
    source: String(incoming.source || (existingEntry ? existingEntry.source : 'app') || 'app'),
    sourceHash: String(incoming.sourceHash || (existingEntry ? existingEntry.sourceHash : '') || ''),
    transferRef: String(incoming.transferRef || (existingEntry ? existingEntry.transferRef : '') || ''),
    aiAuto: !!incoming.aiAuto,
    status: (Number(incoming.amount) || 0) > 0 ? 'done' : 'needs_price',
    updatedAt: Date.now(),
    deleted: false
  };

  var rowValues = entryToRow_(finalEntry);
  if (existingRowIdx > 0) {
    sh.getRange(existingRowIdx, 1, 1, HEADERS.length).setValues([rowValues]);
  } else {
    sh.appendRow(rowValues);
  }

  // Cập nhật Google Calendar cho ngày mới (bỏ qua nếu đang đẩy lô nhiều ảnh và sẽ rebuild 1 lần cuối lô)
  if (!prepped.skipCalendarRebuild) {
    rebuildCalendarDay_(finalEntry.date);
    if (existingEntry && existingEntry.date && existingEntry.date !== finalEntry.date) {
      rebuildCalendarDay_(existingEntry.date);
    }
  }

  return { entry: finalEntry, duplicated: false };
}

function handleUpsertEntry_(payload) {
  return commitUpsertEntry_(prepareUpsertMediaAndAi_(payload));
}

function handleDeleteEntry_(id, fallbackDate) {
  if (!id) return null;
  var sh = getEntrySheet_();
  var lastRow = sh.getLastRow();
  if (lastRow <= 1) return fallbackDate || null;
  var values = sh.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  var deletedCol = HEADERS.indexOf('deleted') + 1;
  var updatedCol = HEADERS.indexOf('updatedAt') + 1;

  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(id)) {
      var rec = rowToEntry_(values[i]);
      sh.getRange(i + 2, updatedCol).setValue(Date.now());
      sh.getRange(i + 2, deletedCol).setValue(true);
      return rec.date || fallbackDate || null;
    }
  }
  return fallbackDate || null;
}

// =========================================================================
// 4. ENDPOINT CHO PHÍM TẮT IPHONE (SHARE, CHỤP NGẦM NGÂN HÀNG, ẢNH ĐỒ ĂN, EMAIL)
// =========================================================================
function handleShortcutUpload_(payload) {
  var cleanB64 = String(payload.photoBase64 || '').replace(/\s+/g, '');
  var note = String(payload.note || '').trim();
  var autoFilter = payload.autoFilter === true || payload.autoFilter === 'true';
  var allowFoodPhoto = payload.allowFoodPhoto === true || payload.allowFoodPhoto === 'true';
  var person = payload.person === 'Vợ' ? 'Vợ' : 'Hiệp';

  if (!cleanB64 && !note) {
    return { ok: false, shouldNotify: false, message: 'Không có ảnh hoặc ghi chú gửi lên.' };
  }

  // Tạo chữ ký chống trùng ngay phía server
  var sourceHash = String(payload.sourceHash || '').trim();
  if (!sourceHash && cleanB64) {
    var sample = cleanB64.slice(0, 4000) + '|' + cleanB64.length + '|' + (payload.date || '');
    var rawDigest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sample);
    sourceHash = rawDigest.slice(0, 12).map(function (b) {
      return ('0' + (b & 0xff).toString(16)).slice(-2);
    }).join('');
  }

  var allActive = readAllEntries_(false);
  if (sourceHash && isDuplicateRecord(allActive, { sourceHash: sourceHash })) {
    return { ok: true, skipped: true, shouldNotify: false, reason: 'duplicate_hash', message: '⏭ Ảnh này đã ghi rồi, bỏ qua cho khỏi trùng.' };
  }

  var parsed = cleanB64
    ? parseImageWithGemini_(cleanB64, payload.mimeType || 'image/jpeg', note, autoFilter, allowFoodPhoto)
    : { isFinancial: true, isFoodPhoto: false, type: 'chi', amount: 0, title: note, bucket: 'giadinh', category: 'Khác' };

  // Chế độ tự động:
  // - Đóng App Ngân hàng (allowFoodPhoto=false): chỉ giữ màn hình chuyển khoản / hóa đơn
  // - Đóng Camera iPhone (allowFoodPhoto=true): giữ cả hóa đơn VÀ ảnh đồ ăn / đồ uống
  if (autoFilter) {
    var keep = parsed.isFinancial || (allowFoodPhoto && parsed.isFoodPhoto);
    if (!keep) {
      return { ok: true, skipped: true, shouldNotify: false, reason: 'not_financial', message: '' };
    }
  }

  var settings = readSettings_();
  var combinedText = [parsed.title || '', note || '', parsed.transferRef || ''].join(' ');
  if (autoFilter && parsed.isFinancial && isInternalTransfer(combinedText, settings.internalKeywords)) {
    return { ok: true, skipped: true, shouldNotify: false, reason: 'internal_transfer', message: '' };
  }

  var entryDate = String(payload.date || parsed.dateFromImage || formatTodayYmd_()).slice(0, 10);
  var entryTime = String(payload.time || parsed.timeFromImage || formatNowHm_()).slice(0, 5);

  // Chống trùng 2 lớp (mã giao dịch + cửa sổ ±15 phút cùng số tiền & loại thu/chi)
  if ((parsed.amount || 0) > 0 && isDuplicateRecord(allActive, {
    date: entryDate,
    time: entryTime,
    type: parsed.type === 'thu' ? 'thu' : 'chi',
    amount: parsed.amount,
    transferRef: parsed.transferRef || '',
    fuzzyWindowMin: autoFilter ? 15 : 0
  })) {
    return { ok: true, skipped: true, shouldNotify: false, reason: 'duplicate_tx', message: '' };
  }

  // Áp dụng quy tắc quán quen đã học
  parsed = applyMerchantRule(parsed, settings.merchantRules);

  var isFoodOnly = allowFoodPhoto && parsed.isFoodPhoto && !(parsed.amount > 0);
  var entryStatus = (parsed.amount || 0) > 0
    ? (autoFilter ? 'ai_unreviewed' : 'done')
    : 'needs_price';
  var sourceTag = isFoodOnly
    ? 'auto_camera_food'
    : (autoFilter ? 'auto_screenshot' : 'shortcut');

  var locationName = String(payload.locationName || '').trim();
  var upsertRes = handleUpsertEntry_({
    photoBase64: cleanB64,
    photoMimeType: payload.mimeType || 'image/jpeg',
    entry: {
      id: Utilities.getUuid(),
      date: entryDate,
      time: entryTime,
      timestamp: Date.now(),
      type: parsed.type === 'thu' ? 'thu' : 'chi',
      amount: parsed.amount || 0,
      bucket: parsed.bucket || (parsed.type === 'thu' ? 'congviec' : 'giadinh'),
      category: parsed.category || (isFoodOnly ? 'Ăn uống' : (parsed.type === 'thu' ? 'Thu nhập Job' : 'Khác')),
      title: note || parsed.title || (parsed.amount ? 'Giao dịch từ ảnh' : 'Món ăn chờ điền giá'),
      note: note,
      person: person,
      locationName: locationName,
      lat: payload.lat == null ? '' : payload.lat,
      lng: payload.lng == null ? '' : payload.lng,
      source: sourceTag,
      sourceHash: sourceHash,
      transferRef: parsed.transferRef || '',
      aiAuto: autoFilter,
      status: entryStatus
    }
  });

  var e = upsertRes.entry;
  var notify = buildAutoNotifyPayload(e);
  return {
    ok: true,
    skipped: false,
    shouldNotify: true,
    notifyTitle: notify.notifyTitle,
    notifyBody: notify.notifyBody,
    entry: e,
    message: notify.message
  };
}

function handleAutoBankText_(payload) {
  var rawText = String(payload.rawText || payload.body || '').trim();
  var subject = String(payload.subject || '').trim();
  var sender = String(payload.sender || '').trim();
  var person = payload.person === 'Vợ' ? 'Vợ' : 'Hiệp';
  var sourceTag = String(payload.source || 'auto_email').trim() || 'auto_email';

  if (!rawText && !subject) {
    return { ok: false, skipped: true, shouldNotify: false, message: '' };
  }

  var hashInput = (subject + '|' + rawText).slice(0, 4000);
  var rawDigest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, hashInput);
  var sourceHash = 'txt_' + rawDigest.slice(0, 12).map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');

  var allActive = readAllEntries_(false);
  if (isDuplicateRecord(allActive, { sourceHash: sourceHash })) {
    return { ok: true, skipped: true, shouldNotify: false, reason: 'duplicate_hash', message: '' };
  }

  // Bước 1: Parse nhanh không tốn quota cho VCB / MoMo / ZaloPay
  var fast = parseBankTextFast(rawText, subject, sender);
  if (!fast.isFinancial || !(fast.amount > 0)) {
    return { ok: true, skipped: true, shouldNotify: false, reason: 'not_financial', message: '' };
  }

  // Bước 2: Lọc chuyển nội bộ giữa 2 vợ chồng / tự nạp ví
  var settings = readSettings_();
  var fullContext = [subject, rawText, fast.title].join(' ');
  if (isInternalTransfer(fullContext, settings.internalKeywords)) {
    return { ok: true, skipped: true, shouldNotify: false, reason: 'internal_transfer', message: '' };
  }

  // Bước 3: Chống trùng 2 lớp (mã giao dịch + ±15 phút cùng số tiền & loại)
  var entryDate = String(payload.date || fast.dateFromImage || formatTodayYmd_()).slice(0, 10);
  var entryTime = String(payload.time || fast.timeFromImage || formatNowHm_()).slice(0, 5);
  if (isDuplicateRecord(allActive, {
    date: entryDate,
    time: entryTime,
    type: fast.type,
    amount: fast.amount,
    transferRef: fast.transferRef || '',
    fuzzyWindowMin: 15
  })) {
    return { ok: true, skipped: true, shouldNotify: false, reason: 'duplicate_tx', message: '' };
  }

  // Bước 4: Gọi Gemini (chỉ text, siêu nhanh ~1s) để làm đẹp tên quán & phân loại chuẩn
  var enriched = classifyBankTextWithGemini_(rawText, subject, fast);
  enriched = applyMerchantRule(enriched, settings.merchantRules);

  var upsertRes = handleUpsertEntry_({
    entry: {
      id: Utilities.getUuid(),
      date: entryDate,
      time: entryTime,
      timestamp: Date.now(),
      type: enriched.type === 'thu' ? 'thu' : 'chi',
      amount: enriched.amount || fast.amount,
      bucket: enriched.bucket || (enriched.type === 'thu' ? 'congviec' : 'giadinh'),
      category: enriched.category || (enriched.type === 'thu' ? 'Thu nhập Job' : 'Khác'),
      title: enriched.title || fast.title || 'Chuyển khoản ngân hàng',
      note: fast.bankName ? ('Tự động từ ' + fast.bankName) : '',
      person: person,
      locationName: '',
      lat: '',
      lng: '',
      source: sourceTag,
      sourceHash: sourceHash,
      transferRef: enriched.transferRef || fast.transferRef || '',
      aiAuto: true,
      status: 'ai_unreviewed'
    }
  });

  var e = upsertRes.entry;
  var notify = buildAutoNotifyPayload(e);
  return {
    ok: true,
    skipped: false,
    shouldNotify: true,
    notifyTitle: notify.notifyTitle,
    notifyBody: notify.notifyBody,
    entry: e,
    message: notify.message
  };
}

// =========================================================================
// 4B. QUÉT GMAIL TỰ ĐỘNG 5 PHÚT/LẦN (DỰ PHÒNG 24/7 CHO VCB / MOMO / ZALOPAY)
// =========================================================================
function installEmailTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'scanBankEmailsTrigger') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('scanBankEmailsTrigger')
    .timeBased()
    .everyMinutes(5)
    .create();
  Logger.log('✅ Đã bật tự động quét Email ngân hàng (VCB / MoMo / ZaloPay) mỗi 5 phút!');
}

function scanBankEmailsTrigger() {
  var labelName = 'SoThuChi_DaGhi';
  var label = GmailApp.getUserLabelByName(labelName) || GmailApp.createLabel(labelName);
  var query = '(from:vietcombank.com.vn OR from:momo.vn OR from:zalopay.vn) newer_than:2d -label:' + labelName;
  var threads = GmailApp.search(query, 0, 15);
  if (!threads || !threads.length) return;

  withLock_(function () {
    for (var t = 0; t < threads.length; t++) {
      var msgs = threads[t].getMessages();
      for (var m = 0; m < msgs.length; m++) {
        var msg = msgs[m];
        var d = msg.getDate();
        var dateStr = Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
        var timeStr = Utilities.formatDate(d, Session.getScriptTimeZone(), 'HH:mm');
        try {
          handleAutoBankText_({
            subject: msg.getSubject() || '',
            rawText: msg.getPlainBody() || '',
            sender: msg.getFrom() || '',
            date: dateStr,
            time: timeStr,
            person: 'Hiệp',
            source: 'gmail_trigger'
          });
        } catch (err) {
          Logger.log('Lỗi đọc mail ngân hàng: ' + err);
        }
      }
      threads[t].addLabel(label);
    }
  });
}

// =========================================================================
// 5. GOOGLE DRIVE — LƯU ẢNH THEO THÁNG (SoThuChi_Anh/YYYY-MM/)
// =========================================================================
function getOrCreateRootFolder_() {
  var props = PropertiesService.getScriptProperties();
  var savedId = props.getProperty('DRIVE_FOLDER_ID');
  if (savedId) {
    try { return DriveApp.getFolderById(savedId); } catch (_) {}
  }
  var iter = DriveApp.getFoldersByName(DRIVE_ROOT_NAME);
  var folder = iter.hasNext() ? iter.next() : DriveApp.createFolder(DRIVE_ROOT_NAME);
  props.setProperty('DRIVE_FOLDER_ID', folder.getId());
  return folder;
}

function savePhotoToDrive_(base64Data, mimeType, dateStr, entryId) {
  var root = getOrCreateRootFolder_();
  var monthName = String(dateStr || formatTodayYmd_()).slice(0, 7);
  var subIter = root.getFoldersByName(monthName);
  var monthFolder = subIter.hasNext() ? subIter.next() : root.createFolder(monthName);

  var bytes = Utilities.base64Decode(base64Data);
  var ext = mimeType.indexOf('png') >= 0 ? 'png' : 'jpg';
  var fileName = dateStr + '_' + String(entryId).slice(0, 8) + '.' + ext;
  var blob = Utilities.newBlob(bytes, mimeType, fileName);
  var file = monthFolder.createFile(blob);

  // Cho phép cả iPhone Vợ và link trong Google Calendar xem ảnh không lỗi đăng nhập Safari
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return {
    fileId: file.getId(),
    fileUrl: 'https://drive.google.com/file/d/' + file.getId() + '/view'
  };
}

// =========================================================================
// 6. GOOGLE CALENDAR — LỊCH PHỤ "💰 Thu Chi" & GỢI Ý LỊCH QUAY CHÍNH
// =========================================================================
function getOrCreateExpenseCalendar_() {
  var props = PropertiesService.getScriptProperties();
  var savedId = props.getProperty('CALENDAR_ID');
  if (savedId) {
    var found = CalendarApp.getCalendarById(savedId);
    if (found) return found;
  }
  var existing = CalendarApp.getCalendarsByName(CALENDAR_NAME);
  var cal = existing.length > 0 ? existing[0] : CalendarApp.createCalendar(CALENDAR_NAME, {
    summary: 'Tổng kết thu chi hằng ngày của Hiệp & Vợ (tự động cập nhật từ Sổ Thu Chi).',
    timeZone: Session.getScriptTimeZone()
  });
  try { cal.setColor('#0B8043'); } catch (_) {}
  props.setProperty('CALENDAR_ID', cal.getId());
  return cal;
}

function rebuildCalendarDay_(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
  var cal = getOrCreateExpenseCalendar_();
  var parts = dateStr.split('-').map(Number);
  var dayDate = new Date(parts[0], parts[1] - 1, parts[2]);

  var allDayEntries = readAllEntries_(false).filter(function (e) {
    return e.date === dateStr;
  });

  // Tìm sự kiện tổng kết hiện có của đúng ngày này
  var existingEvents = cal.getEventsForDay(dayDate);
  var targetEvent = null;
  for (var i = 0; i < existingEvents.length; i++) {
    var ev = existingEvents[i];
    if (ev.isAllDayEvent() && (ev.getTag('soThuChiDate') === dateStr || i === 0)) {
      targetEvent = ev;
      break;
    }
  }

  if (allDayEntries.length === 0) {
    if (targetEvent) targetEvent.deleteEvent();
    return;
  }

  var built = buildCalendarEventContent(dateStr, allDayEntries);
  if (targetEvent) {
    targetEvent.setTitle(built.title);
    targetEvent.setDescription(built.description);
    targetEvent.setTag('soThuChiDate', dateStr);
  } else {
    var created = cal.createAllDayEvent(built.title, dayDate, { description: built.description });
    created.setTag('soThuChiDate', dateStr);
  }
}

function getTodayJobs_(dateStr) {
  try {
    var parts = String(dateStr || formatTodayYmd_()).split('-').map(Number);
    var dayDate = new Date(parts[0], parts[1] - 1, parts[2]);
    var primary = CalendarApp.getDefaultCalendar();
    var events = primary.getEventsForDay(dayDate);
    var out = [];
    for (var i = 0; i < events.length; i++) {
      var title = String(events[i].getTitle() || '').trim();
      if (!title) continue;
      out.push({
        title: title,
        time: events[i].isAllDayEvent()
          ? 'Cả ngày'
          : Utilities.formatDate(events[i].getStartTime(), Session.getScriptTimeZone(), 'HH:mm')
      });
    }
    return out.slice(0, 10);
  } catch (_) {
    return [];
  }
}

// =========================================================================
// 7. GEMINI 2.5 FLASH VISION — ĐỌC HÓA ĐƠN & LỌC CHỤP MÀN HÌNH NGÂN HÀNG
// =========================================================================
function parseImageWithGemini_(base64Data, mimeType, userNote, autoFilter, allowFoodPhoto) {
  var apiKey = String(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY') || '').trim();
  if (!apiKey) {
    return {
      isFinancial: !autoFilter,
      isFoodPhoto: false,
      type: 'chi',
      amount: 0,
      title: userNote || 'Hóa đơn (chưa gắn GEMINI_API_KEY)',
      bucket: 'giadinh',
      category: 'Khác',
      dateFromImage: '',
      timeFromImage: '',
      transferRef: ''
    };
  }

  var foodHint = allowFoodPhoto
    ? '  "isFoodPhoto": boolean (true NẾU ảnh chụp món ăn, đồ uống, cà phê, trà sữa, bánh ngọt, bữa ăn trên bàn, ly nước hoặc thực phẩm vừa mua; false nếu là ảnh selfie, chụp người, phong cảnh, đi quay sự kiện, hậu trường, máy ảnh, tài liệu, ảnh chat),\n'
    : '  "isFoodPhoto": false,\n';

  var prompt = [
    'Bạn là trợ lý kế toán gia đình & freelance quay dựng video tại Việt Nam.',
    'Hãy phân tích bức ảnh này (kèm ghi chú người dùng nếu có: "' + (userNote || '') + '") và trả về JSON duy nhất đúng cấu trúc:',
    '{',
    '  "isFinancial": boolean (true nếu là hóa đơn, bill tính tiền, ảnh chụp màn hình chuyển khoản thành công ngân hàng/VCB/Momo/ZaloPay/Grab/Shopee/VietQR/biên lai; false nếu chỉ là màn hình trang chủ app ngân hàng xem số dư, ảnh selfie, ảnh cảnh, hậu trường đi quay, ảnh chat bình thường),',
    foodHint + '  "type": "thu" hoặc "chi" ("thu" nếu là tiền nhận vào / cộng số dư / khách chuyển khoản cho mình; "chi" nếu là thanh toán / trừ tiền / hóa đơn mua hàng / đồ ăn uống),',
    '  "amount": số nguyên VND (ví dụ 85000, 3500000; trả về 0 nếu ảnh là đồ ăn/đồ uống/vật dụng không thấy giá và ghi chú không có giá),',
    '  "title": chuỗi ngắn gọn tối đa 50 ký tự tiếng Việt (tên quán, tên món ăn/đồ uống cụ thể như "Phở bò", "Cà phê sữa đá", hoặc nội dung chuyển khoản),',
    '  "bucket": "giadinh" | "congviec" | "canhan" ("congviec" nếu là tiền thu job quay dựng hoặc chi thuê thiết bị/đi quay; "giadinh" cho ăn uống/siêu thị/nhà cửa/chung; "canhan" nếu chi cá nhân riêng),',
    '  "category": một trong ["Ăn uống", "Cà phê & Nước", "Siêu thị & Chợ", "Di chuyển & Xăng", "Nhà cửa & Hóa đơn", "Sức khỏe & Thuốc", "Mua sắm", "Thu nhập Job", "Chi phí Job", "Khác"],',
    '  "dateFromImage": "YYYY-MM-DD" nếu thấy rõ ngày trên bill/chuyển khoản, ngược lại "",',
    '  "timeFromImage": "HH:MM" nếu thấy rõ giờ trên bill/chuyển khoản, ngược lại "",',
    '  "transferRef": mã giao dịch ngân hàng (nếu có trên ảnh chuyển khoản) để chống trùng, ngược lại ""',
    '}'
  ].join('\n');

  var bodyStr = JSON.stringify({
    contents: [{
      parts: [
        { text: prompt },
        { inline_data: { mime_type: mimeType || 'image/jpeg', data: String(base64Data || '').replace(/\s+/g, '') } }
      ]
    }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 400,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: 'minimal'
      }
    }
  });

  var rawText = callGeminiWithAutoModel_(apiKey, bodyStr);
  return normalizeAiResult(rawText, userNote);
}

function classifyBankTextWithGemini_(rawText, subject, fastParsed) {
  var apiKey = String(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY') || '').trim();
  if (!apiKey) return fastParsed;
  try {
    var snippet = (subject ? ('Tiêu đề: ' + subject + '\n') : '') + String(rawText || '').slice(0, 1500);
    var prompt = [
      'Bạn là trợ lý kế toán gia đình & freelance quay dựng video tại Việt Nam.',
      'Từ nội dung thông báo giao dịch ngân hàng/ví sau đây, hãy rút gọn tên giao dịch đẹp tự nhiên bằng tiếng Việt và xếp ngăn/danh mục chuẩn xác. Trả về JSON duy nhất:',
      '{',
      '  "title": "tên quán/người nhận/nội dung ngắn gọn tối đa 45 ký tự (vd: Phở Nguyệt, Cà phê Highlands, Khách cọc job quay)",',
      '  "bucket": "giadinh" | "congviec" | "canhan",',
      '  "category": một trong ["Ăn uống", "Cà phê & Nước", "Siêu thị & Chợ", "Di chuyển & Xăng", "Nhà cửa & Hóa đơn", "Sức khỏe & Thuốc", "Mua sắm", "Thu nhập Job", "Chi phí Job", "Khác"]',
      '}',
      'Loại giao dịch đã xác định: ' + (fastParsed.type === 'thu' ? 'THU (+ tiền vào)' : 'CHI (- tiền ra)') + ', số tiền: ' + fastParsed.amount + ' VND.',
      'Nội dung gốc:\n' + snippet
    ].join('\n');

    var bodyStr = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 220,
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: 'minimal' }
      }
    });
    var rawOut = callGeminiWithAutoModel_(apiKey, bodyStr);
    var clean = String(rawOut || '{}').replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    var obj = JSON.parse(clean);
    return {
      isFinancial: true,
      type: fastParsed.type,
      amount: fastParsed.amount,
      title: String(obj.title || fastParsed.title || 'Chuyển khoản').slice(0, 80),
      bucket: normalizeBucket_(obj.bucket || fastParsed.bucket),
      category: String(obj.category || fastParsed.category || (fastParsed.type === 'thu' ? 'Thu nhập Job' : 'Khác')),
      dateFromImage: fastParsed.dateFromImage || '',
      timeFromImage: fastParsed.timeFromImage || '',
      transferRef: fastParsed.transferRef || '',
      bankName: fastParsed.bankName || ''
    };
  } catch (_) {
    return fastParsed;
  }
}

function callGeminiWithAutoModel_(apiKey, bodyStr) {
  var cache = CacheService.getScriptCache();
  var cachedModel = cache.get('ACTIVE_GEMINI_MODEL_V3');
  var candidates = [];
  if (cachedModel) candidates.push(cachedModel);
  for (var i = 0; i < GEMINI_MODELS.length; i++) {
    if (candidates.indexOf(GEMINI_MODELS[i]) === -1) candidates.push(GEMINI_MODELS[i]);
  }

  var deadline = Date.now() + 20000;
  var lastErr = 'Không gọi được Gemini API';
  var tried = {};

  function tryModel(modelName) {
    if (!modelName || tried[modelName] || Date.now() > deadline) return null;
    tried[modelName] = true;
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(modelName) + ':generateContent';
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      payload: bodyStr,
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    var txt = res.getContentText() || '';
    if (code >= 200 && code < 300) {
      cache.put('ACTIVE_GEMINI_MODEL_V3', modelName, 21600);
      var json = JSON.parse(txt);
      var parts = (json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts) || [];
      var out = '{}';
      for (var p = parts.length - 1; p >= 0; p--) {
        if (parts[p] && !parts[p].thought && parts[p].text) {
          out = parts[p].text;
          break;
        }
      }
      return { ok: true, text: out };
    }
    var detail = '';
    try {
      var errObj = JSON.parse(txt);
      detail = (errObj && errObj.error && errObj.error.message) ? errObj.error.message : txt.slice(0, 140);
    } catch (_) {
      detail = txt.slice(0, 140);
    }
    lastErr = 'Gemini API (' + modelName + ') mã ' + code + ': ' + detail;
    if (code === 404 || code === 429 || code === 503 || code === 400) return null; // thử model kế tiếp
    throw new Error(lastErr);
  }

  for (var j = 0; j < candidates.length; j++) {
    var hit = tryModel(candidates[j]);
    if (hit && hit.ok) return hit.text;
  }

  // Nếu mọi model tĩnh đều không khả dụng và vẫn còn thời gian → tự dò 3 model Flash-Lite đang hoạt động
  if (Date.now() < deadline) {
    var discovered = discoverFlashModels_(apiKey);
    for (var k = 0; k < discovered.length; k++) {
      var hit2 = tryModel(discovered[k]);
      if (hit2 && hit2.ok) return hit2.text;
    }
  }

  throw new Error(lastErr);
}

function discoverFlashModels_(apiKey) {
  try {
    var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      method: 'get',
      headers: { 'x-goog-api-key': apiKey },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) return [];
    var data = JSON.parse(res.getContentText() || '{}');
    var models = Array.isArray(data.models) ? data.models : [];
    var out = [];
    for (var i = 0; i < models.length; i++) {
      var m = models[i];
      var methods = m.supportedGenerationMethods || [];
      if (methods.indexOf('generateContent') === -1) continue;
      var name = String(m.name || '').replace(/^models\//, '');
      if (!/flash/i.test(name)) continue;
      if (/tts|audio|image|live|embedding|2\.5|omni/i.test(name)) continue;
      out.push(name);
    }
    out.sort(function (a, b) {
      var la = /lite/i.test(a) ? 0 : 1;
      var lb = /lite/i.test(b) ? 0 : 1;
      if (la !== lb) return la - lb;
      return b.localeCompare(a);
    });
    return out.slice(0, 3);
  } catch (_) {
    return [];
  }
}

// =========================================================================
// 8. CÀI ĐẶT CHUNG (Hạn mức & Mục tiêu tháng đồng bộ giữa 2 vợ chồng)
// =========================================================================
function readSettings_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_SETTINGS);
  var out = { familyBudget: 0, jobTarget: 0, internalKeywords: '', merchantRules: [] };
  if (!sh || sh.getLastRow() <= 1) return out;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  for (var i = 0; i < rows.length; i++) {
    var k = String(rows[i][0] || '').trim();
    if (k === 'familyBudget') out.familyBudget = Number(rows[i][1]) || 0;
    if (k === 'jobTarget') out.jobTarget = Number(rows[i][1]) || 0;
    if (k === 'internalKeywords') out.internalKeywords = String(rows[i][1] || '').trim();
    if (k === 'merchantRules') {
      try {
        var parsedRules = JSON.parse(String(rows[i][1] || '[]'));
        if (Array.isArray(parsedRules)) out.merchantRules = parsedRules;
      } catch (_) {}
    }
  }
  return out;
}

function saveSettings_(settings) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_SETTINGS);
  if (!sh) {
    setupFirstTime();
    sh = ss.getSheetByName(SHEET_SETTINGS);
  }
  var cur = readSettings_();
  var fb = settings.familyBudget !== undefined
    ? Math.max(0, Math.round(Number(settings.familyBudget) || 0))
    : cur.familyBudget;
  var jt = settings.jobTarget !== undefined
    ? Math.max(0, Math.round(Number(settings.jobTarget) || 0))
    : cur.jobTarget;
  var ik = settings.internalKeywords !== undefined
    ? String(settings.internalKeywords || '').trim().slice(0, 500)
    : cur.internalKeywords;
  var mr = Array.isArray(settings.merchantRules) ? settings.merchantRules.slice(0, 80) : cur.merchantRules;

  sh.clearContents();
  sh.appendRow(['key', 'value']);
  sh.appendRow(['familyBudget', fb]);
  sh.appendRow(['jobTarget', jt]);
  sh.appendRow(['internalKeywords', ik]);
  sh.appendRow(['merchantRules', JSON.stringify(mr)]);
  return { familyBudget: fb, jobTarget: jt, internalKeywords: ik, merchantRules: mr };
}

function learnMerchantRule_(title, bucket, category) {
  var kw = stripViAccentsGas(String(title || '')).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!kw || kw.length < 3) return [];
  var cur = readSettings_();
  var rules = (cur.merchantRules || []).filter(function (r) {
    return r && r.kw !== kw;
  });
  rules.unshift({
    kw: kw.slice(0, 40),
    bucket: normalizeBucket_(bucket),
    category: String(category || 'Khác').slice(0, 40)
  });
  var saved = saveSettings_({ merchantRules: rules.slice(0, 80) });
  return saved.merchantRules || [];
}

function formatTodayYmd_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function formatNowHm_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'HH:mm');
}

function normalizeBucket_(b) {
  if (b === 'congviec' || b === 'canhan' || b === 'giadinh') return b;
  return 'giadinh';
}

// =========================================================================
// 9. HÀM THUẦN TÚY (Không gọi dịch vụ Google — dùng chung để Unit Test trên Node)
// =========================================================================
function formatCompactMoneyGas(amount) {
  var n = Math.abs(Math.round(Number(amount) || 0));
  if (n >= 1000000) {
    var tr = n / 1000000;
    var s = (tr % 1 === 0) ? String(tr) : tr.toFixed(2).replace(/\.?0+$/, '');
    return s + 'tr';
  }
  if (n >= 1000) {
    var k = n / 1000;
    var ks = (k % 1 === 0) ? String(k) : k.toFixed(1).replace(/\.0$/, '');
    return ks + 'k';
  }
  return n + 'đ';
}

function formatFullMoneyGas(amount) {
  var n = Math.abs(Math.round(Number(amount) || 0));
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
}

function stripViAccentsGas(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function parseHmToMinutesGas(hm) {
  var m = /^(\d{1,2}):(\d{2})/.exec(String(hm || '').trim());
  if (!m) return null;
  var h = Number(m[1]);
  var mi = Number(m[2]);
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
  return h * 60 + mi;
}

function isInternalTransfer(text, keywordsCsv) {
  var norm = stripViAccentsGas(text).replace(/\s+/g, ' ');
  if (!norm) return false;

  // Tự nhận diện nạp/rút ví MoMo/ZaloPay nội bộ của chính mình
  if (/(nap tien vao vi|nap vi|rut tien ve ngan hang|chuyen tien giua cac tai khoan|tu chuyen khoan)/i.test(norm)) {
    return true;
  }

  var rawList = String(keywordsCsv || '').split(/[,\n;]+/);
  for (var i = 0; i < rawList.length; i++) {
    var kw = stripViAccentsGas(rawList[i]).trim();
    if (kw.length >= 3 && norm.indexOf(kw) !== -1) {
      return true;
    }
  }
  return false;
}

function applyMerchantRule(parsed, rules) {
  if (!parsed || !Array.isArray(rules) || !rules.length) return parsed;
  var titleNorm = stripViAccentsGas(parsed.title || '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!titleNorm) return parsed;
  for (var i = 0; i < rules.length; i++) {
    var r = rules[i];
    if (!r || !r.kw || r.kw.length < 3) continue;
    if (titleNorm.indexOf(r.kw) !== -1 || r.kw.indexOf(titleNorm) !== -1) {
      var copy = {};
      for (var k in parsed) copy[k] = parsed[k];
      copy.bucket = normalizeBucket_(r.bucket);
      if (r.category) copy.category = r.category;
      return copy;
    }
  }
  return parsed;
}

function parseBankTextFast(rawText, subject, sender) {
  var full = [subject || '', rawText || ''].join('\n');
  var norm = stripViAccentsGas(full);
  var senderLow = String(sender || '').toLowerCase();

  var bankName = '';
  if (senderLow.indexOf('vietcombank') !== -1 || /\b(vcb|vietcombank|digibank)\b/.test(norm)) bankName = 'Vietcombank';
  else if (senderLow.indexOf('momo') !== -1 || /\bmomo\b/.test(norm)) bankName = 'MoMo';
  else if (senderLow.indexOf('zalopay') !== -1 || /\bzalopay\b/.test(norm)) bankName = 'ZaloPay';

  // Bỏ qua mail quảng cáo / OTP / thông báo bảo trì không có giao dịch
  if (/(ma otp|ma xac thuc|khuyen mai|uu dai|dang nhap thanh cong|thay doi mat khau)/.test(norm) && !/(so tien|bien dong|giao dich thanh cong|thanh toan thanh cong)/.test(norm)) {
    return { isFinancial: false, amount: 0, type: 'chi' };
  }

  // Bắt số tiền kèm dấu (+/-) hoặc theo nhãn "Số tiền:"
  var amount = 0;
  var type = 'chi';
  var mSigned = /([+-])\s*([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{4,12})\s*(?:vnd|đ|d\b)/i.exec(full);
  if (mSigned) {
    type = mSigned[1] === '+' ? 'thu' : 'chi';
    amount = Number(String(mSigned[2]).replace(/[.,]/g, '')) || 0;
  } else {
    var mLabeled = /(?:so tien|gia tri giao dich|thanh toan|da chuyen|da nhan|tong tien)[^\d+-]{0,20}([+-])?\s*([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{4,12})\s*(?:vnd|đ|d\b)?/i.exec(norm);
    if (mLabeled) {
      amount = Number(String(mLabeled[2]).replace(/[.,]/g, '')) || 0;
      if (mLabeled[1] === '+') type = 'thu';
    }
  }

  if (!(amount > 0)) {
    return { isFinancial: false, amount: 0, type: 'chi' };
  }

  // Xác định hướng Thu / Chi nếu chưa có dấu +/-
  if (!mSigned) {
    if (/(nhan tien|da nhan|cong tien|bien dong \+|tien vao|hoan tien|chuyen den tai khoan cua ban)/.test(norm)) {
      type = 'thu';
    } else {
      type = 'chi';
    }
  }

  // Tách ngày/giờ nếu có trong mail (dd/mm/yyyy HH:MM hoặc HH:MM dd/mm/yyyy)
  var dateFromImage = '';
  var timeFromImage = '';
  var mDate = /(\d{2})[\/\-](\d{2})[\/\-](20\d{2})/.exec(full);
  if (mDate) dateFromImage = mDate[3] + '-' + mDate[2] + '-' + mDate[1];
  var mTime = /\b([01]\d|2[0-3]):([0-5]\d)\b/.exec(full);
  if (mTime) timeFromImage = mTime[1] + ':' + mTime[2];

  // Tách mã giao dịch để chống trùng (khớp trên chuỗi không dấu để bắt cả "Mã giao dịch" có dấu)
  var transferRef = '';
  var mRef = /(?:ma giao dich|so tham chieu|ma tham chieu|ref)[\s:#\-]*([a-z0-9]{6,24})/i.exec(norm) || /\b(ft[a-z0-9]{6,20})\b/i.exec(norm);
  if (mRef) transferRef = String(mRef[1]).trim().toUpperCase();

  // Tách tên quán / người nhận / nội dung chuyển khoản
  var title = '';
  var mDetail = /(?:nguoi thu huong|ten nguoi nhan|don vi chap nhan|tai|noi dung|loi nhan|dich vu)[\s:]+([^\n\r]{3,70})/i.exec(full);
  if (mDetail) {
    title = String(mDetail[1]).replace(/\s+/g, ' ').trim();
  }
  if (!title) {
    title = (type === 'thu' ? 'Nhận tiền ' : 'Chuyển khoản ') + (bankName || 'ngân hàng');
  }

  // Đoán nhanh danh mục & ngăn (sẽ được Gemini làm mượt hơn nếu có API key)
  var category = type === 'thu' ? 'Thu nhập Job' : 'Khác';
  var bucket = type === 'thu' ? 'congviec' : 'giadinh';
  if (type === 'chi') {
    if (/(pho|bun|com|banh|lau|nuong|an uong|quan an|nha hang|food|grabfood|shopeefood)/.test(norm)) category = 'Ăn uống';
    else if (/(cafe|ca phe|coffee|highlands|phuc long|tra sua|katina|starbucks)/.test(norm)) category = 'Cà phê & Nước';
    else if (/(winmart|coop|bach hoa|sieu thi|circle k|gs25|familymart|emart|aeon)/.test(norm)) category = 'Siêu thị & Chợ';
    else if (/(xang|petrolimex|grab|be\b|xanh sm|gui xe|vetc|epass)/.test(norm)) category = 'Di chuyển & Xăng';
    else if (/(dien|nuoc|internet|fpt|viettel|vnpt|tien nha)/.test(norm)) category = 'Nhà cửa & Hóa đơn';
  }

  return {
    isFinancial: true,
    type: type,
    amount: amount,
    title: title.slice(0, 80),
    bucket: bucket,
    category: category,
    dateFromImage: dateFromImage,
    timeFromImage: timeFromImage,
    transferRef: transferRef,
    bankName: bankName
  };
}

function buildAutoNotifyPayload(entry) {
  var bLabels = {
    giadinh: '🏠 Gia đình',
    congviec: '💼 Công việc',
    canhan: '👤 Cá nhân'
  };
  var bLabel = bLabels[entry.bucket] || '🏠 Gia đình';
  if (!(Number(entry.amount) > 0) || entry.status === 'needs_price') {
    var foodBody = (entry.title || 'Món ăn') + ' • Cuối ngày mở app điền giá nhé';
    return {
      notifyTitle: 'Đã lưu ảnh chờ điền giá',
      notifyBody: foodBody,
      message: '📷 Đã lưu ảnh chờ điền giá: ' + (entry.title || 'Món ăn')
    };
  }
  var isInc = entry.type === 'thu';
  var amtTxt = (isInc ? '+' : '') + formatFullMoneyGas(entry.amount);
  var catTxt = entry.category || (isInc ? 'Thu nhập Job' : 'Khác');
  var titleTxt = entry.title ? (' (' + entry.title + ')') : '';
  var notifyTitle = isInc ? 'Đã xếp khoản thu' : 'Đã xếp khoản chi';
  var notifyBody = amtTxt + ' → ' + catTxt + ' • ' + bLabel + titleTxt;
  return {
    notifyTitle: notifyTitle,
    notifyBody: notifyBody,
    message: notifyTitle + ': ' + notifyBody
  };
}

function isDuplicateRecord(existingList, candidate) {
  if (!existingList || !existingList.length || !candidate) return false;
  var hash = String(candidate.sourceHash || '').trim();
  var ref = String(candidate.transferRef || '').trim();
  var fuzzyWin = Number(candidate.fuzzyWindowMin) || 0;
  var candMin = fuzzyWin > 0 ? parseHmToMinutesGas(candidate.time) : null;
  var candAmt = Number(candidate.amount) || 0;

  for (var i = 0; i < existingList.length; i++) {
    var ex = existingList[i];
    if (ex.deleted) continue;
    if (hash && ex.sourceHash && String(ex.sourceHash) === hash) return true;
    if (ref && ex.transferRef && String(ex.transferRef) === ref && String(ex.date) === String(candidate.date)) {
      return true;
    }
    if (fuzzyWin > 0 && candAmt > 0 && Number(ex.amount) === candAmt &&
        String(ex.date) === String(candidate.date) &&
        String(ex.type || 'chi') === String(candidate.type || 'chi')) {
      var exMin = parseHmToMinutesGas(ex.time);
      if (candMin !== null && exMin !== null && Math.abs(candMin - exMin) <= fuzzyWin) {
        return true;
      }
    }
  }
  return false;
}

function normalizeAiResult(rawText, fallbackTitle) {
  var clean = String(rawText || '{}').replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  var parsed = {};
  try { parsed = JSON.parse(clean); } catch (_) { parsed = {}; }

  var amount = Math.max(0, Math.round(Number(String(parsed.amount || 0).replace(/[^\d.]/g, '')) || 0));
  var type = parsed.type === 'thu' ? 'thu' : 'chi';
  var bucket = (parsed.bucket === 'congviec' || parsed.bucket === 'canhan' || parsed.bucket === 'giadinh')
    ? parsed.bucket
    : (type === 'thu' ? 'congviec' : 'giadinh');
  var isFoodPhoto = parsed.isFoodPhoto === true || parsed.isFoodPhoto === 'true';

  return {
    isFinancial: parsed.isFinancial !== false,
    isFoodPhoto: isFoodPhoto,
    type: type,
    amount: amount,
    title: String(parsed.title || fallbackTitle || (type === 'thu' ? 'Thu nhập' : (isFoodPhoto ? 'Đồ ăn uống' : 'Chi tiêu'))).slice(0, 80),
    bucket: bucket,
    category: String(parsed.category || (isFoodPhoto ? 'Ăn uống' : (type === 'thu' ? 'Thu nhập Job' : 'Khác'))),
    dateFromImage: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.dateFromImage || '')) ? String(parsed.dateFromImage) : '',
    timeFromImage: /^\d{2}:\d{2}$/.test(String(parsed.timeFromImage || '')) ? String(parsed.timeFromImage) : '',
    transferRef: String(parsed.transferRef || '').trim()
  };
}

function buildCalendarEventContent(dateStr, entries) {
  var sorted = entries.slice().sort(function (a, b) {
    return String(a.time || '00:00').localeCompare(String(b.time || '00:00'));
  });

  var totalInc = 0;
  var totalExp = 0;
  var pendingCount = 0;
  var buckets = {
    giadinh: { icon: '🏠', label: 'Gia đình', inc: 0, exp: 0 },
    congviec: { icon: '💼', label: 'Công việc', inc: 0, exp: 0 },
    canhan: { icon: '👤', label: 'Cá nhân', inc: 0, exp: 0 }
  };

  for (var i = 0; i < sorted.length; i++) {
    var e = sorted[i];
    var amt = Number(e.amount) || 0;
    var b = buckets[e.bucket] || buckets.giadinh;
    if (amt <= 0 || e.status === 'needs_price') {
      pendingCount += 1;
      continue;
    }
    if (e.type === 'thu') {
      totalInc += amt;
      b.inc += amt;
    } else {
      totalExp += amt;
      b.exp += amt;
    }
  }

  // Tiêu đề siêu gọn hiển thị đẹp ngay trên ô lịch Tháng của iPhone
  var titleParts = [];
  if (totalInc > 0) titleParts.push('+' + formatCompactMoneyGas(totalInc));
  if (totalExp > 0) titleParts.push('-' + formatCompactMoneyGas(totalExp));
  if (titleParts.length === 0 && pendingCount > 0) {
    titleParts.push('⏳ Chờ giá (' + pendingCount + ')');
  }
  var title = titleParts.join(' | ') || 'Thu Chi';

  var dParts = String(dateStr).split('-');
  var displayDate = dParts.length === 3 ? (dParts[2] + '/' + dParts[1] + '/' + dParts[0]) : dateStr;
  var net = totalInc - totalExp;

  var lines = [
    '📊 TỔNG KẾT NGÀY ' + displayDate,
    '🟢 Thu vào: +' + formatFullMoneyGas(totalInc),
    '🔴 Chi ra: -' + formatFullMoneyGas(totalExp),
    '💵 Còn dư: ' + (net >= 0 ? '+' : '-') + formatFullMoneyGas(net),
    '',
    '📂 THEO 3 NGĂN:'
  ];

  ['giadinh', 'congviec', 'canhan'].forEach(function (k) {
    var bk = buckets[k];
    var parts = [];
    if (bk.inc > 0) parts.push('+' + formatFullMoneyGas(bk.inc));
    if (bk.exp > 0) parts.push('-' + formatFullMoneyGas(bk.exp));
    lines.push('• ' + bk.icon + ' ' + bk.label + ': ' + (parts.length ? parts.join(' | ') : '0đ'));
  });

  lines.push('');
  lines.push('📝 CHI TIẾT TRONG NGÀY (' + sorted.length + ' khoản):');
  for (var j = 0; j < sorted.length; j++) {
    var it = sorted[j];
    var bm = buckets[it.bucket] || buckets.giadinh;
    var amtTxt = (Number(it.amount) || 0) > 0
      ? ((it.type === 'thu' ? '🟢 +' : '🔴 -') + formatFullMoneyGas(it.amount))
      : '⏳ Chờ điền giá';
    var aiTag = it.aiAuto ? ' [✨ AI]' : '';
    lines.push((j + 1) + '. ' + (it.time || '--:--') + ' • ' + amtTxt + ' • ' + (it.title || 'Khoản ghi') + ' [' + bm.icon + ' ' + bm.label + ' • ' + (it.person || 'Hiệp') + ']' + aiTag);
    if (it.locationName) lines.push('   📍 ' + it.locationName);
    if (it.photoUrl) lines.push('   📷 ' + it.photoUrl);
  }

  return { title: title, description: lines.join('\n') };
}
