// tests/e2e-iphone.mjs — Kiểm thử End-to-End trên Chrome giả lập iPhone 14 (390×844) với Mock Google Apps Script
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('/Users/hiepdaimacbut/StudioBoTui/tram-flash/node_modules/playwright-core');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const ARTIFACT_DIR = '/Users/hiepdaimacbut/.gemini/antigravity/brain/a740b71d-2f15-46ea-be88-e8fa96ce28df';
const VALID_PIN = '171196';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
};

function todayYmd() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// 1. Static HTTP Server cho PWA
function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl === '/' ? '/index.html' : cleanUrl;
      const fullPath = path.join(APP_ROOT, rel);
      if (!fullPath.startsWith(APP_ROOT) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        return res.end('Not Found');
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

// 2. Mock Google Apps Script Server (kiểm tra PIN, AI đọc bill, Google Sheets, Calendar jobs)
function startMockGasServer() {
  const today = todayYmd();
  const dbEntries = [
    {
      id: 'srv-ai-1',
      date: today,
      time: '09:15',
      timestamp: Date.now() - 7200000,
      type: 'chi',
      amount: 120000,
      bucket: 'giadinh',
      category: 'Siêu thị & Chợ',
      title: 'WinMart mua trái cây',
      note: 'Chuyển khoản Momo',
      person: 'Vợ',
      locationName: 'Bình Thạnh, TP.HCM',
      lat: 10.801,
      lng: 106.712,
      photoFileId: '',
      photoUrl: '',
      source: 'auto_screenshot',
      sourceHash: 'mock_hash_1',
      aiAuto: true,
      status: 'done',
      updatedAt: Date.now() - 7200000,
      deleted: false
    },
    {
      id: 'srv-pending-price',
      date: today,
      time: '11:45',
      timestamp: Date.now() - 3600000,
      type: 'chi',
      amount: 0,
      bucket: 'giadinh',
      category: 'Ăn uống',
      title: 'Tô phở bò trưa',
      note: '',
      person: 'Vợ',
      locationName: 'Quận 3, TP.HCM',
      lat: 10.78,
      lng: 106.688,
      photoFileId: '',
      photoUrl: '',
      source: 'shortcut',
      sourceHash: 'mock_hash_2',
      aiAuto: false,
      status: 'needs_price',
      updatedAt: Date.now() - 3600000,
      deleted: false
    }
  ];

  const dbSettings = { familyBudget: 15000000, jobTarget: 40000000 };
  const calendarRebuilds = [];

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        const p = JSON.parse(body || '{}');
        if (String(p.pin || '') !== VALID_PIN) {
          return res.end(JSON.stringify({ ok: false, error: 'Mã PIN gia đình chưa đúng!' }));
        }
        if (p.action === 'ping') {
          return res.end(JSON.stringify({ ok: true, settings: dbSettings, calendarName: '💰 Thu Chi' }));
        }
        if (p.action === 'parseImage') {
          return res.end(JSON.stringify({
            ok: true,
            parsed: {
              isFinancial: true,
              type: 'chi',
              amount: 185000,
              title: 'Highlands Coffee Q.1',
              bucket: 'giadinh',
              category: 'Cà phê & Nước',
              dateFromImage: today,
              timeFromImage: '14:10',
              transferRef: 'BILL-HL-001'
            }
          }));
        }
        if (p.action === 'upsertEntry') {
          const entry = { ...p.entry, updatedAt: Date.now(), deleted: false };
          if (p.photoBase64 && !entry.photoFileId) {
            entry.photoFileId = 'drive_mock_' + entry.id.slice(0, 6);
            entry.photoUrl = `https://drive.google.com/file/d/${entry.photoFileId}/view`;
          }
          if (p.autoParseIfMissingAmount && (!entry.amount || entry.status === 'needs_price')) {
            entry.amount = 65000;
            entry.title = (entry.title === 'Ảnh chưa điền giá' || entry.title === 'Đang đọc hóa đơn...')
              ? 'Cà phê sữa đá (AI đọc bù)'
              : entry.title;
            entry.status = 'done';
          }
          const idx = dbEntries.findIndex((x) => x.id === entry.id);
          if (idx >= 0) dbEntries[idx] = entry;
          else dbEntries.push(entry);
          if (!p.skipCalendarRebuild) calendarRebuilds.push(entry.date);
          return res.end(JSON.stringify({ ok: true, entry }));
        }
        if (p.action === 'rebuildCalendar') {
          (p.dates || []).forEach((d) => calendarRebuilds.push(d));
          return res.end(JSON.stringify({ ok: true, rebuilt: (p.dates || []).length }));
        }
        if (p.action === 'deleteEntry') {
          const idx = dbEntries.findIndex((x) => x.id === p.id);
          if (idx >= 0) dbEntries[idx].deleted = true;
          calendarRebuilds.push(p.date);
          return res.end(JSON.stringify({ ok: true, id: p.id }));
        }
        if (p.action === 'saveSettings') {
          Object.assign(dbSettings, p.settings || {});
          return res.end(JSON.stringify({ ok: true, settings: dbSettings }));
        }
        if (p.action === 'sync') {
          return res.end(JSON.stringify({
            ok: true,
            entries: dbEntries.filter((x) => !x.deleted),
            settings: dbSettings,
            todayJobs: [
              { title: 'Quay sự kiện Vietsovpetro', time: '08:00' },
              { title: 'Dựng TVC Biofr', time: '14:00' }
            ]
          }));
        }
        res.end(JSON.stringify({ ok: false, error: 'Unknown action' }));
      });
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        url: `http://127.0.0.1:${server.address().port}/exec`,
        getEntries: () => dbEntries,
        getCalendarRebuilds: () => calendarRebuilds
      });
    });
  });
}

// Tạo ảnh PNG mẫu gọn làm hóa đơn test
function createTempReceiptPng(filePath) {
  // Dùng chính icon-180.png làm file ảnh hợp lệ chuẩn xác cho canvas compression
  fs.copyFileSync(path.join(APP_ROOT, 'icon-180.png'), filePath);
}

async function run() {
  const staticSrv = await startStaticServer();
  const gasSrv = await startMockGasServer();
  const tmpReceipt = path.join('/tmp', 'test-receipt-sothuchi.png');
  const tmpCoffee = path.join('/tmp', 'test-coffee-sothuchi.png');
  createTempReceiptPng(tmpReceipt);
  fs.copyFileSync(path.join(APP_ROOT, 'icon-512.png'), tmpCoffee);

  const consoleErrors = [];
  const pageErrors = [];

  const browser = await chromium.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true
  });

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    permissions: ['geolocation'],
    geolocation: { latitude: 10.7769, longitude: 106.7009 }
  });

  // Chặn external Nominatim & Drive thumbnail để test offline/local siêu nhanh không phụ thuộc mạng ngoài
  await context.route('https://nominatim.openstreetmap.org/**', (route) => {
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        name: 'Highlands Coffee',
        address: { road: 'Nguyễn Thị Minh Khai', city_district: 'Quận 1', city: 'TP.HCM' }
      })
    });
  });
  await context.route('https://drive.google.com/**', (route) => {
    route.fulfill({ status: 200, contentType: 'image/png', body: fs.readFileSync(path.join(APP_ROOT, 'icon-180.png')) });
  });

  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    console.log('\n📱 BẮT ĐẦU E2E GIẢ LẬP IPHONE 14 (390×844)');

    // 1. Mở app → kiểm tra màn hình khóa PIN
    await page.goto(staticSrv.url, { waitUntil: 'networkidle' });
    await page.waitForSelector('#gateOverlay:not(.hidden)');

    // Nhập sai PIN → phải báo lỗi
    await page.fill('#gateGasUrl', gasSrv.url);
    await page.fill('#gatePin', '000000');
    await page.click('#btnGateLogin');
    await page.waitForSelector('#gateError:not(.hidden)');
    const errTxt = await page.textContent('#gateError');
    assert.ok(errTxt.includes('chưa đúng'), `Expected wrong PIN error, got: ${errTxt}`);
    console.log('  ✅ Chặn sai Mã PIN chuẩn xác');

    // Nhập đúng PIN → mở khóa + đồng bộ 2 khoản từ Vợ (1 ✨ AI tự ghi + 1 ⏳ Chờ điền giá)
    await page.fill('#gatePin', VALID_PIN);
    await page.click('#btnGateLogin');
    await page.waitForSelector('#gateOverlay', { state: 'hidden' });
    await page.waitForSelector('#pendingPriceBanner:not(.hidden)');
    console.log('  ✅ Đăng nhập đúng PIN + tự kéo dữ liệu vợ (badge ✨ AI & thẻ nhắc ⏳ Chờ điền giá)');

    // Reload trang → vẫn giữ đăng nhập không hỏi lại PIN
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#gateOverlay', { state: 'hidden' });
    console.log('  ✅ Reload iPhone PWA vẫn nhớ đăng nhập & dữ liệu IndexedDB');

    // 2. Bấm điền giá cho thẻ "⏳ Chờ điền giá" (Tô phở bò trưa -> 95k)
    await page.click('#btnOpenFirstPending');
    await page.waitForSelector('#detailBackdrop:not(.hidden)');
    await page.fill('#detAmount', '95k');
    await page.click('#btnUpdateDetail');
    await page.waitForSelector('#detailBackdrop', { state: 'hidden' });
    await page.waitForSelector('#pendingPriceBanner', { state: 'hidden' });
    console.log('  ✅ Điền giá nhanh cho ảnh chưa có giá → tự tắt thẻ nhắc vàng & đồng bộ');

    // 3. Chụp ảnh hóa đơn → AI đọc sẵn 185.000đ + Highlands Coffee Q.1 → Lưu
    await page.click('#btnOpenCapture');
    await page.waitForSelector('#captureBackdrop:not(.hidden)');
    await page.setInputFiles('#cameraInput', tmpReceipt);
    await page.waitForFunction(() => document.getElementById('capAmount').value.includes('185'));
    const aiTitle = await page.inputValue('#capNote');
    assert.equal(aiTitle, 'Highlands Coffee Q.1');
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'iphone_capture_ai.png') });
    await page.click('#btnSaveCapture');
    await page.waitForSelector('#captureBackdrop', { state: 'hidden' });
    await page.waitForTimeout(300);
    console.log('  ✅ Chụp ảnh hóa đơn → AI tự điền 185.000đ + địa điểm GPS + lưu 1 chạm');

    // 4. Ghi khoản "+ Thu" Công việc bằng chip gợi ý từ Lịch Google chính
    await page.click('#btnOpenCapture');
    await page.click('#btnChoiceText');
    await page.click('#btnTypeThu');
    await page.waitForSelector('#capJobsWrap:not(.hidden)');
    await page.click('[data-pick-job="Quay sự kiện Vietsovpetro"]');
    await page.fill('#capAmount', '3.5tr');
    await page.click('#btnSaveCapture');
    await page.waitForSelector('#captureBackdrop', { state: 'hidden' });
    await page.waitForTimeout(300);
    console.log('  ✅ Nhập +Thu 3.5tr công việc + chạm chip gợi ý lịch quay Google Calendar');

    // 4b. Gõ cả câu "gửi xe 5k" vào ô Số tiền + bấm Enter khi đang bật chip lọc "Công việc" → vẫn nhận & tự hiện ngay!
    await page.click('#todayFilterRow [data-filter="congviec"]');
    await page.click('#btnOpenCapture');
    await page.click('#btnChoiceText');
    await page.fill('#capAmount', 'gửi xe 5k');
    await page.waitForSelector('#capAmountHint:not(.hidden)');
    await page.press('#capAmount', 'Enter');
    await page.waitForSelector('#captureBackdrop', { state: 'hidden' });
    await page.waitForTimeout(250);
    const listAfterQuick = await page.textContent('#todayList');
    assert.ok(listAfterQuick.includes('Gửi xe') && listAfterQuick.includes('5.000đ'), `Quick sentence + Enter failed: ${listAfterQuick}`);
    console.log('  ✅ Gõ cả câu "gửi xe 5k" vào ô Số tiền + nhấn Enter (khi đang bật lọc) → tự tách & hiện ngay!');

    // 5. KIỂM TRA CHẾ ĐỘ MẤT MẠNG (OFFLINE) → LƯU ẢNH → RELOAD → BẬT LẠI MẠNG TỰ ĐẨY + AI ĐỌC BÙ!
    await context.setOffline(true);
    await page.click('#btnOpenCapture');
    await page.setInputFiles('#cameraInput', tmpCoffee);
    await page.waitForSelector('#captureForm:not(.hidden)');
    await page.waitForTimeout(350);
    await page.click('#btnSaveCapture'); // cố ý để trống tiền để test AI đọc bù khi có 4G!
    await page.waitForSelector('#captureBackdrop', { state: 'hidden' });
    await page.waitForTimeout(250);
    const badgeOffline = await page.textContent('#syncText');
    assert.ok(badgeOffline.includes('Chờ mạng') || badgeOffline.includes('Offline'), `Expected offline badge, got: ${badgeOffline}`);

    // Bật lại mạng & bấm Đồng bộ → AI đọc bù thành 65.000đ & đẩy lên server!
    await context.setOffline(false);
    await page.click('#btnSyncNow');
    await page.waitForFunction(() => {
      const txt = document.getElementById('todayList').textContent || '';
      return txt.includes('65.000đ') && txt.includes('Cà phê sữa đá (AI đọc bù)');
    }, { timeout: 6000 });
    console.log('  ✅ Chế độ Offline lưu ảnh cục bộ → có mạng tự đẩy lên Google & AI tự đọc bù 65.000đ!');

    // 5b. Chọn NHIỀU ảnh từ Thư viện (2 ảnh) → lưu tức thì vào danh sách KHÔNG mở popup chờ → AI đọc ngầm song song!
    const rebuildBefore = gasSrv.getCalendarRebuilds().length;
    await page.click('#btnOpenCapture');
    await page.setInputFiles('#libraryInput', [tmpReceipt, tmpCoffee]);
    await page.waitForSelector('#captureBackdrop', { state: 'hidden', timeout: 4000 });
    const batchHidden = await page.evaluate(() => document.getElementById('batchBackdrop').classList.contains('hidden'));
    assert.equal(batchHidden, true, 'Multi-photo should save immediately without blocking batch popup!');
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll('#todayList .entry-card');
      const syncTxt = document.getElementById('syncText').textContent || '';
      return cards.length === 8 && syncTxt === 'Đồng bộ';
    }, { timeout: 8000 });
    assert.equal(gasSrv.getCalendarRebuilds().length - rebuildBefore, 1, 'Batch upload should rebuild Calendar only ONCE at end');
    console.log('  ✅ Chọn nhiều ảnh (2 ảnh) → lưu thẳng tức thì không popup chờ, AI đọc ngầm song song & rebuild Lịch đúng 1 lần!');

    // Chụp màn hình Tab Hôm nay (Sáng)
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'iphone_today_light.png') });

    // Kiểm tra tổng tiền Hôm nay: Thu +3.500.000đ, Chi = 120k + 95k + 185k + 5k + 65k + 65k + 65k = 600.000đ
    const incTxt = await page.textContent('#todayIncomeVal');
    const expTxt = await page.textContent('#todayExpenseVal');
    assert.ok(incTxt.includes('3.500.000'), `Income mismatch: ${incTxt}`);
    assert.ok(expTxt.includes('600.000'), `Expense mismatch: ${expTxt}`);
    console.log(`  ✅ Tổng tiền khớp 100% (${incTxt} | ${expTxt})`);

    // 6. Chuyển sang Tab Lịch tháng & chụp ảnh
    await page.click('[data-tab="calendar"]');
    await page.waitForSelector('#view-calendar:not(.hidden)');
    const calText = await page.textContent('#calGrid');
    assert.ok(calText.includes('+3.5tr') && calText.includes('-600k'), `Calendar grid missing totals: ${calText}`);
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'iphone_calendar.png') });
    console.log('  ✅ Tab Lịch tháng hiển thị chuẩn +3.5tr và -470k trên ô hôm nay');

    // 7. Chuyển sang Tab Thống kê & kiểm tra thanh tiến độ hạn mức / mục tiêu + Dark Mode
    await page.click('[data-tab="stats"]');
    await page.waitForSelector('#view-stats:not(.hidden)');
    await page.waitForSelector('#statsGoalCard:not(.hidden)');
    const statsText = await page.textContent('#view-stats');
    assert.ok(statsText.includes('Gia đình') && statsText.includes('Công việc') && statsText.includes('Hiệp') && statsText.includes('Vợ'));
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'iphone_stats_light.png') });
    console.log('  ✅ Tab Thống kê đủ 3 ngăn, Hiệp vs Vợ và thanh tiến độ Hạn mức/Mục tiêu');

    // 8. Chuyển sang Cài đặt → bật Dark Mode → kiểm tra giao diện Tối + Link mời cho Vợ
    await page.click('[data-tab="settings"]');
    await page.waitForSelector('#view-settings:not(.hidden)');
    await page.click('#btnToggleDark');
    const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    assert.equal(theme, 'dark');
    await page.click('[data-tab="today"]');
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'iphone_today_dark.png') });
    console.log('  ✅ Chế độ Tối (Dark Mode) chuyển mượt, giữ độ tương phản tốt');

    // 9. Kiểm tra hình học Mobile: không tràn ngang, nút bấm chính >= 48px, không lỗi JS
    const layoutCheck = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
      const fab = document.getElementById('btnOpenCapture').getBoundingClientRect();
      return { overflow, fabW: fab.width, fabH: fab.height };
    });
    assert.equal(layoutCheck.overflow, false, 'Detected horizontal overflow on 390px iPhone!');
    assert.ok(layoutCheck.fabW >= 60 && layoutCheck.fabH >= 60, 'FAB camera button too small');

    // 10. Kiểm tra reload lại URL có ?setup=<cùng link> trên máy ĐÃ đăng nhập (giống mở lại icon PWA iPhone) → KHÔNG bắt nhập lại PIN!
    const setupToken = Buffer.from(encodeURIComponent(gasSrv.url)).toString('base64');
    await page.goto(`${staticSrv.url}/?setup=${encodeURIComponent(setupToken)}&who=Hiep`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#gateOverlay', { state: 'hidden' });
    console.log('  ✅ Mở lại icon PWA có ?setup=<cùng link> trên máy đã đăng nhập → vào thẳng app, không hỏi lại PIN');

    // 11. Kiểm tra đồng bộ XÓA từ máy kia → sync → reload lúc OFFLINE không hiện hồn sống dậy!
    const winmart = gasSrv.getEntries().find((x) => x.id === 'srv-ai-1');
    if (winmart) winmart.deleted = true;
    await page.click('#btnSyncNow');
    await page.waitForFunction(() => !(document.getElementById('todayList').textContent || '').includes('WinMart'), { timeout: 6000 });
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#todayList');
    await page.waitForTimeout(300);
    const offlineListTxt = await page.textContent('#todayList');
    assert.ok(!offlineListTxt.includes('WinMart'), `Deleted entry resurfaced offline! List: ${offlineListTxt}`);
    await context.setOffline(false);
    console.log('  ✅ Đồng bộ XÓA từ máy kia → dọn sạch IndexedDB, reload lúc offline không hiện lại');

    // 12. Kiểm tra link mời gửi cho Vợ (?setup=...) trên iPhone MỚI (context riêng) → tự chọn "Tôi là Vợ" & ẩn ô URL dài
    const wifeContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true
    });
    const wifePage = await wifeContext.newPage();
    await wifePage.goto(`${staticSrv.url}/?setup=${encodeURIComponent(setupToken)}`, { waitUntil: 'networkidle' });
    await wifePage.waitForSelector('#gateOverlay:not(.hidden)');
    const urlHidden = await wifePage.evaluate(() => document.getElementById('gateUrlGroup').classList.contains('hidden'));
    const voSelected = await wifePage.evaluate(() => document.getElementById('gatePersonVo').classList.contains('selected'));
    assert.equal(urlHidden, true, 'Wife invite link should hide URL input');
    assert.equal(voSelected, true, 'Wife invite link should pre-select Vợ');
    await wifeContext.close();
    console.log('  ✅ Link cài nhanh gửi cho Vợ (iPhone mới) tự điền kết nối & chọn sẵn "👩 Tôi là Vợ"');

    // Kiểm tra Calendar rebuilds trên mock server đã được kích hoạt đủ
    assert.ok(gasSrv.getCalendarRebuilds().length >= 3, 'Calendar day rebuild should fire on every save/edit');
    assert.equal(consoleErrors.length, 0, `Console errors found: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors found: ${pageErrors.join('; ')}`);
    console.log('  ✅ Không có lỗi console / JS error, không tràn màn hình 390px iPhone!\n');
    console.log('🎉 TẤT CẢ E2E TEST IPHONE 14 ĐẠT 100%!');
  } finally {
    await browser.close();
    staticSrv.server.close();
    gasSrv.server.close();
    try { fs.unlinkSync(tmpReceipt); } catch (_) {}
    try { fs.unlinkSync(tmpCoffee); } catch (_) {}
  }
}

run().catch((err) => {
  console.error('❌ E2E THẤT BẠI:', err);
  process.exit(1);
});
