// tests/unit-test.mjs — Kiểm thử đơn vị cho vn-parser.js, media.js (EXIF), và logic backend/Code.gs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseQuickNote, parseManualAmountInput, formatMoneyFull, formatMoneyCompact
} from '../js/vn-parser.js';
import { parseJpegExif, computeSourceHash } from '../js/media.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let passed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('\n🧪 1. KIỂM THỬ TÁCH TIỀN & GIỌNG NÓI TIẾNG VIỆT (vn-parser.js)');

test('parseManualAmountInput — các cách gõ tắt tiền Việt (kể cả không dấu & lẫn chữ)', () => {
  assert.equal(parseManualAmountInput('85k'), 85000);
  assert.equal(parseManualAmountInput('85.5k'), 85500);
  assert.equal(parseManualAmountInput('25k5'), 25500);
  assert.equal(parseManualAmountInput('85 ngan'), 85000);
  assert.equal(parseManualAmountInput('85ng'), 85000);
  assert.equal(parseManualAmountInput('50k.'), 50000);
  assert.equal(parseManualAmountInput('3.5tr'), 3500000);
  assert.equal(parseManualAmountInput('3tr5'), 3500000);
  assert.equal(parseManualAmountInput('3tr25'), 3250000);
  assert.equal(parseManualAmountInput('2 củ'), 2000000);
  assert.equal(parseManualAmountInput('2 cu ruoi'), 2500000);
  assert.equal(parseManualAmountInput('1.5 trieu'), 1500000);
  assert.equal(parseManualAmountInput('120.000đ'), 120000);
  assert.equal(parseManualAmountInput('85000.00'), 85000);
  assert.equal(parseManualAmountInput('500000'), 500000);
  assert.equal(parseManualAmountInput('cơm tấm 85k'), 85000);
  assert.equal(parseManualAmountInput('gửi xe 5k'), 5000);
  assert.equal(parseManualAmountInput(''), null);
});

test('parseQuickNote — không dấu, củ, 25k5, dấu hai chấm và sạch đuôi đ', () => {
  const a = parseQuickNote('com tam 85ngan');
  assert.equal(a.amount, 85000);
  assert.equal(a.category, 'Ăn uống');

  const b = parseQuickNote('2 củ tiền nhà');
  assert.equal(b.amount, 2000000);
  assert.equal(b.category, 'Nhà cửa & Hóa đơn');

  const c = parseQuickNote('cà phê:25k5');
  assert.equal(c.amount, 25500);
  assert.equal(c.title, 'Cà phê');
  assert.equal(c.category, 'Cà phê & Nước');

  const d = parseQuickNote('ăn trưa 85.000đ');
  assert.equal(d.amount, 85000);
  assert.equal(d.title, 'Ăn trưa');

  const e = parseQuickNote('mua day 2m 50k');
  assert.equal(e.amount, 50000);
});

test('parseQuickNote — đồ ăn & cà phê gia đình', () => {
  const a = parseQuickNote('85k cơm tấm hai vợ chồng');
  assert.equal(a.amount, 85000);
  assert.equal(a.type, 'chi');
  assert.equal(a.bucket, 'giadinh');
  assert.equal(a.category, 'Ăn uống');

  const b = parseQuickNote('cà phê sáng lúc 08:30 ở Q.1 65k');
  assert.equal(b.amount, 65000);
  assert.equal(b.category, 'Cà phê & Nước');
});

test('parseQuickNote — không bắt nhầm ngày/giờ thành tiền', () => {
  const a = parseQuickNote('ăn sáng 08:30 ngày 18/12');
  assert.equal(a.amount, null);
});

test('parseQuickNote — tiền thu công việc & dấu +', () => {
  const a = parseQuickNote('+3.5tr khách trả job quay cưới');
  assert.equal(a.amount, 3500000);
  assert.equal(a.type, 'thu');
  assert.equal(a.bucket, 'congviec');

  const b = parseQuickNote('nhận cọc job sự kiện 5tr2');
  assert.equal(b.amount, 5200000);
  assert.equal(b.type, 'thu');
  assert.equal(b.bucket, 'congviec');
});

test('parseQuickNote — chi phí công việc & cá nhân', () => {
  const a = parseQuickNote('thuê lens quay sự kiện 450k');
  assert.equal(a.amount, 450000);
  assert.equal(a.type, 'chi');
  assert.equal(a.bucket, 'congviec');

  const b = parseQuickNote('cắt tóc cá nhân 120 ngàn');
  assert.equal(b.amount, 120000);
  assert.equal(b.bucket, 'canhan');
});

test('parseQuickNote — câu nói giọng Việt đầy đủ', () => {
  const a = parseQuickNote('phở bò tám mươi lăm ngàn');
  assert.equal(a.amount, 85000);

  const b = parseQuickNote('khách chuyển hai triệu rưỡi cọc job');
  assert.equal(b.amount, 2500000);
  assert.equal(b.type, 'thu');
  assert.equal(b.bucket, 'congviec');

  const c = parseQuickNote('đi siêu thị một triệu hai');
  assert.equal(c.amount, 1200000);
  assert.equal(c.category, 'Siêu thị & Chợ');

  const d = parseQuickNote('gửi xe 5 nghìn');
  assert.equal(d.amount, 5000);
  assert.equal(d.category, 'Di chuyển & Xăng');
});

test('formatMoneyFull & formatMoneyCompact', () => {
  assert.equal(formatMoneyCompact(85000), '85k');
  assert.equal(formatMoneyCompact(3500000), '3.5tr');
  assert.equal(formatMoneyCompact(1250000), '1.25tr');
  assert.equal(formatMoneyCompact(500), '500đ');
  assert.ok(formatMoneyFull(85000).endsWith('đ'));
});

console.log('\n🧪 2. KIỂM THỬ ĐỌC EXIF NGÀY GIỜ & GPS GỐC TỪ JPEG (media.js)');

// Tạo 1 binary JPEG hợp lệ có APP1 EXIF Little-Endian với DateTimeOriginal + GPS (10.7769, 106.7009)
function buildTestExifJpeg() {
  const buf = new ArrayBuffer(512);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const writeAscii = (pos, str) => {
    for (let i = 0; i < str.length; i++) bytes[pos + i] = str.charCodeAt(i);
  };

  // SOI + APP1
  view.setUint16(0, 0xffd8, false);
  view.setUint16(2, 0xffe1, false);
  view.setUint16(4, 400, false); // APP1 length
  writeAscii(6, 'Exif\0\0');

  const tiff = 12; // tiffStart
  writeAscii(tiff, 'II'); // Little-endian
  view.setUint16(tiff + 2, 42, true);
  view.setUint32(tiff + 4, 8, true); // IFD0 at tiff + 8

  // IFD0: 2 entries (ExifIFD ptr 0x8769 -> offset 50, GPSInfo ptr 0x8825 -> offset 100)
  const ifd0 = tiff + 8;
  view.setUint16(ifd0, 2, true);
  // Entry 0: ExifIFD
  view.setUint16(ifd0 + 2, 0x8769, true);
  view.setUint16(ifd0 + 4, 4, true);
  view.setUint32(ifd0 + 6, 1, true);
  view.setUint32(ifd0 + 10, 50, true);
  // Entry 1: GPSInfo
  view.setUint16(ifd0 + 14, 0x8825, true);
  view.setUint16(ifd0 + 16, 4, true);
  view.setUint32(ifd0 + 18, 1, true);
  view.setUint32(ifd0 + 22, 100, true);

  // ExifIFD at tiff + 50: 1 entry (DateTimeOriginal 0x9003 -> offset 180, len 20)
  const exifIfd = tiff + 50;
  view.setUint16(exifIfd, 1, true);
  view.setUint16(exifIfd + 2, 0x9003, true);
  view.setUint16(exifIfd + 4, 2, true);
  view.setUint32(exifIfd + 6, 20, true);
  view.setUint32(exifIfd + 10, 180, true);
  writeAscii(tiff + 180, '2026:12:18 12:34:56\0');

  // GPSInfo at tiff + 100: 4 entries
  const gps = tiff + 100;
  view.setUint16(gps, 4, true);
  // 1: LatRef = 'N'
  view.setUint16(gps + 2, 0x0001, true);
  view.setUint16(gps + 4, 2, true);
  view.setUint32(gps + 6, 2, true);
  writeAscii(gps + 10, 'N\0');
  // 2: Lat = 10 deg, 46 min, 36.84 sec -> offset 210
  view.setUint16(gps + 14, 0x0002, true);
  view.setUint16(gps + 16, 5, true);
  view.setUint32(gps + 18, 3, true);
  view.setUint32(gps + 22, 210, true);
  // 3: LngRef = 'E'
  view.setUint16(gps + 26, 0x0003, true);
  view.setUint16(gps + 28, 2, true);
  view.setUint32(gps + 30, 2, true);
  writeAscii(gps + 34, 'E\0');
  // 4: Lng = 106 deg, 42 min, 3.24 sec -> offset 240
  view.setUint16(gps + 38, 0x0004, true);
  view.setUint16(gps + 40, 5, true);
  view.setUint32(gps + 42, 3, true);
  view.setUint32(gps + 46, 240, true);

  // Lat rationals at tiff + 210
  view.setUint32(tiff + 210, 10, true); view.setUint32(tiff + 214, 1, true);
  view.setUint32(tiff + 218, 46, true); view.setUint32(tiff + 222, 1, true);
  view.setUint32(tiff + 226, 3684, true); view.setUint32(tiff + 230, 100, true);

  // Lng rationals at tiff + 240
  view.setUint32(tiff + 240, 106, true); view.setUint32(tiff + 244, 1, true);
  view.setUint32(tiff + 248, 42, true); view.setUint32(tiff + 252, 1, true);
  view.setUint32(tiff + 256, 324, true); view.setUint32(tiff + 260, 100, true);

  // EOI
  view.setUint16(406, 0xffd9, false);
  return buf;
}

test('parseJpegExif — đọc chính xác DateTimeOriginal và GPS Quận 1 TP.HCM', () => {
  const buf = buildTestExifJpeg();
  const exif = parseJpegExif(buf);
  assert.equal(exif.dateStr, '2026-12-18');
  assert.equal(exif.timeStr, '12:34');
  assert.ok(Math.abs(exif.lat - 10.7769) < 0.0005, `Lat unexpected: ${exif.lat}`);
  assert.ok(Math.abs(exif.lng - 106.7009) < 0.0005, `Lng unexpected: ${exif.lng}`);
});

test('parseJpegExif — không crash với dữ liệu không phải JPEG', () => {
  const empty = parseJpegExif(new ArrayBuffer(8));
  assert.equal(empty.dateStr, null);
  assert.equal(empty.lat, null);
});

await (async () => {
  const h1 = await computeSourceHash(new Uint8Array([1, 2, 3, 4]), 'a');
  const h2 = await computeSourceHash(new Uint8Array([1, 2, 3, 4]), 'a');
  const h3 = await computeSourceHash(new Uint8Array([1, 2, 3, 5]), 'a');
  test('computeSourceHash — ổn định và phân biệt ảnh khác nhau', () => {
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);
    assert.ok(h1.length >= 8);
  });
})();

console.log('\n🧪 3. KIỂM THỬ LOGIC BACKEND GOOGLE APPS SCRIPT (backend/Code.gs)');

const gasSource = fs.readFileSync(path.join(__dirname, '../backend/Code.gs'), 'utf8');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(gasSource, sandbox);

test('buildCalendarEventContent — tiêu đề gọn + mô tả tách 3 ngăn & link ảnh', () => {
  const res = sandbox.buildCalendarEventContent('2026-12-18', [
    {
      time: '12:30', type: 'chi', amount: 150000, bucket: 'congviec',
      title: 'Grab đi quay', person: 'Hiệp', locationName: 'Quận 1',
      photoUrl: 'https://drive.google.com/file/d/abc/view', aiAuto: true
    },
    {
      time: '08:15', type: 'chi', amount: 270000, bucket: 'giadinh',
      title: 'Ăn sáng + siêu thị', person: 'Vợ', locationName: 'Bình Thạnh',
      photoUrl: '', aiAuto: false
    },
    {
      time: '18:00', type: 'thu', amount: 3500000, bucket: 'congviec',
      title: 'Khách cọc job cưới', person: 'Hiệp', locationName: '',
      photoUrl: 'https://drive.google.com/file/d/xyz/view', aiAuto: false
    }
  ]);

  assert.equal(res.title, '+3.5tr | -420k');
  assert.ok(res.description.includes('18/12/2026'));
  assert.ok(res.description.includes('🟢 Thu vào: +3.500.000đ'));
  assert.ok(res.description.includes('🔴 Chi ra: -420.000đ'));
  assert.ok(res.description.includes('🏠 Gia đình: -270.000đ'));
  assert.ok(res.description.includes('💼 Công việc: +3.500.000đ | -150.000đ'));
  assert.ok(res.description.includes('[✨ AI]'));
  assert.ok(res.description.includes('https://drive.google.com/file/d/abc/view'));
  // Đảm bảo sắp xếp theo giờ 08:15 trước 12:30 trước 18:00
  assert.ok(res.description.indexOf('08:15') < res.description.indexOf('12:30'));
  assert.ok(res.description.indexOf('12:30') < res.description.indexOf('18:00'));
});

test('buildCalendarEventContent — khi chỉ có ảnh chờ điền giá', () => {
  const res = sandbox.buildCalendarEventContent('2026-12-18', [
    { time: '11:00', type: 'chi', amount: 0, status: 'needs_price', bucket: 'giadinh', title: 'Tô phở', person: 'Vợ' }
  ]);
  assert.equal(res.title, '⏳ Chờ giá (1)');
});

test('isDuplicateRecord — chống trùng theo sourceHash và mã giao dịch transferRef', () => {
  const existing = [
    { id: '1', date: '2026-12-18', sourceHash: 'hash_aaa', transferRef: 'FT26352123', deleted: false },
    { id: '2', date: '2026-12-18', sourceHash: 'hash_del', transferRef: 'FT999', deleted: true }
  ];
  assert.equal(sandbox.isDuplicateRecord(existing, { sourceHash: 'hash_aaa' }), true);
  assert.equal(sandbox.isDuplicateRecord(existing, { date: '2026-12-18', transferRef: 'FT26352123' }), true);
  assert.equal(sandbox.isDuplicateRecord(existing, { sourceHash: 'hash_del' }), false); // Đã xóa thì cho phép nhập lại
  assert.equal(sandbox.isDuplicateRecord(existing, { date: '2026-12-18', sourceHash: 'hash_new', transferRef: 'FT000' }), false);
});

test('normalizeAiResult — chuẩn hóa JSON từ Gemini (kể cả bọc ```json và ảnh đồ ăn)', () => {
  const res = sandbox.normalizeAiResult('```json\n{"isFinancial":false,"isFoodPhoto":false,"type":"chi","amount":0,"title":"Ảnh đi quay"}\n```', 'Fallback');
  assert.equal(res.isFinancial, false);
  assert.equal(res.isFoodPhoto, false);
  assert.equal(res.amount, 0);

  const food = sandbox.normalizeAiResult('{"isFinancial":false,"isFoodPhoto":true,"type":"chi","amount":0,"title":"Phở bò tái nạm","category":"Ăn uống"}', '');
  assert.equal(food.isFinancial, false);
  assert.equal(food.isFoodPhoto, true);
  assert.equal(food.amount, 0);
  assert.equal(food.title, 'Phở bò tái nạm');
  assert.equal(food.category, 'Ăn uống');

  const bank = sandbox.normalizeAiResult('{"isFinancial":true,"type":"thu","amount":"5000000","title":"Khách chuyển khoản job","transferRef":"VCB9988"}', '');
  assert.equal(bank.isFinancial, true);
  assert.equal(bank.type, 'thu');
  assert.equal(bank.amount, 5000000);
  assert.equal(bank.bucket, 'congviec');
  assert.equal(bank.transferRef, 'VCB9988');
});

test('parseBankTextFast — Email Vietcombank (-Chi & +Thu), MoMo, ZaloPay & bỏ qua OTP/quảng cáo', () => {
  const vcbChi = sandbox.parseBankTextFast(
    'Tài khoản: 0071001237601\nSố tiền biến động: -235,000 VND\nThời gian: 13/10/2026 12:25\nNgười thụ hưởng: PHO NGUYET_PHAM BAO PHUONG\nMã giao dịch: FT2628699123',
    'Biến động số dư VCB Digibank',
    'VCBDigibank@info.vietcombank.com.vn'
  );
  assert.equal(vcbChi.isFinancial, true);
  assert.equal(vcbChi.type, 'chi');
  assert.equal(vcbChi.amount, 235000);
  assert.equal(vcbChi.dateFromImage, '2026-10-13');
  assert.equal(vcbChi.timeFromImage, '12:25');
  assert.equal(vcbChi.category, 'Ăn uống');
  assert.equal(vcbChi.transferRef, 'FT2628699123');

  const vcbThu = sandbox.parseBankTextFast(
    'Số dư tài khoản vừa biến động +5,000,000 VND lúc 16:40 ngày 23/12/2026. Nội dung: CONG TY ABC THANH TOAN JOB QUAY',
    'Thông báo biến động số dư',
    'VCBDigibank@info.vietcombank.com.vn'
  );
  assert.equal(vcbThu.isFinancial, true);
  assert.equal(vcbThu.type, 'thu');
  assert.equal(vcbThu.amount, 5000000);
  assert.equal(vcbThu.bucket, 'congviec');

  const momo = sandbox.parseBankTextFast(
    'Bạn đã thanh toán thành công\nSố tiền: 65.000đ\nTại: Highlands Coffee\nMã giao dịch: MM99887766',
    'Biên lai thanh toán MoMo',
    'no-reply@momo.vn'
  );
  assert.equal(momo.isFinancial, true);
  assert.equal(momo.type, 'chi');
  assert.equal(momo.amount, 65000);
  assert.equal(momo.category, 'Cà phê & Nước');

  const otp = sandbox.parseBankTextFast(
    'Mã OTP xác thực đăng nhập của quý khách là 482910. Tuyệt đối không chia sẻ.',
    'Mã xác thực OTP VCB',
    'VCBDigibank@info.vietcombank.com.vn'
  );
  assert.equal(otp.isFinancial, false);
});

test('isInternalTransfer — lọc chuyển nội bộ 2 vợ chồng & tự nạp ví', () => {
  const kws = 'NGUYEN VAN HIEP, TRAN THI LAN, 37601';
  assert.equal(sandbox.isInternalTransfer('Chuyen tien cho TRAN THI LAN', kws), true);
  assert.equal(sandbox.isInternalTransfer('Chuyen khoan den TK xxxx37601', kws), true);
  assert.equal(sandbox.isInternalTransfer('Nạp tiền vào ví MoMo từ VCB', kws), true);
  assert.equal(sandbox.isInternalTransfer('PHO NGUYET_PHAM BAO PHUONG', kws), false);
});

test('isDuplicateRecord — chống trùng chéo ±15 phút giữa Chụp ngầm và Email', () => {
  const existing = [
    { id: '1', date: '2026-12-23', time: '12:25', type: 'chi', amount: 235000, sourceHash: 'img_1', transferRef: '', deleted: false }
  ];
  // Email về sau 3 phút cùng số tiền -> chặn trùng
  assert.equal(sandbox.isDuplicateRecord(existing, {
    date: '2026-12-23', time: '12:28', type: 'chi', amount: 235000, fuzzyWindowMin: 15
  }), true);
  // 2 tiếng sau ăn quán khác cùng số tiền -> KHÔNG chặn nhầm
  assert.equal(sandbox.isDuplicateRecord(existing, {
    date: '2026-12-23', time: '15:00', type: 'chi', amount: 235000, fuzzyWindowMin: 15
  }), false);
  // Cùng giờ nhưng tiền vào (+Thu) -> KHÔNG chặn nhầm
  assert.equal(sandbox.isDuplicateRecord(existing, {
    date: '2026-12-23', time: '12:26', type: 'thu', amount: 235000, fuzzyWindowMin: 15
  }), false);
});

test('applyMerchantRule & buildAutoNotifyPayload — học quán quen & tạo thông báo iPhone', () => {
  const ruled = sandbox.applyMerchantRule(
    { title: 'Phở Nguyệt Q1', bucket: 'canhan', category: 'Khác' },
    [{ kw: 'pho nguyet', bucket: 'giadinh', category: 'Ăn uống' }]
  );
  assert.equal(ruled.bucket, 'giadinh');
  assert.equal(ruled.category, 'Ăn uống');

  const nChi = sandbox.buildAutoNotifyPayload({ type: 'chi', amount: 235000, bucket: 'giadinh', category: 'Ăn uống', title: 'Phở Nguyệt', status: 'ai_unreviewed' });
  assert.equal(nChi.notifyTitle, 'Đã xếp khoản chi');
  assert.ok(nChi.notifyBody.includes('235.000đ'));
  assert.ok(nChi.notifyBody.includes('Ăn uống'));

  const nFood = sandbox.buildAutoNotifyPayload({ type: 'chi', amount: 0, bucket: 'giadinh', category: 'Ăn uống', title: 'Cà phê sữa đá', status: 'needs_price' });
  assert.equal(nFood.notifyTitle, 'Đã lưu ảnh chờ điền giá');
  assert.ok(nFood.notifyBody.includes('Cà phê sữa đá'));
});

console.log(`\n🎉 TỔNG KẾT UNIT TEST: ${passed} kiểm thử đạt!\n`);
