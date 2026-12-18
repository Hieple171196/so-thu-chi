// js/vn-parser.js — Tách số tiền, Thu/Chi, Ngăn và Danh mục từ ghi chú / giọng nói tiếng Việt (chạy offline tức thì)

function stripDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

const END_BOUNDARY = '(?=$|[\\s,.;:!?()\\[\\]"\'/-])';
const START_BOUNDARY = '(?:^|[\\s+:;,/(\\[])';

const DIGIT_WORDS = {
  'không': 0, 'linh': 0, 'lẻ': 0, 'khong': 0, 'le': 0,
  'một': 1, 'mốt': 1, 'mot': 1,
  'hai': 2,
  'ba': 3,
  'bốn': 4, 'tư': 4, 'bon': 4, 'tu': 4,
  'năm': 5, 'lăm': 5, 'nhăm': 5, 'nam': 5, 'lam': 5, 'nham': 5,
  'sáu': 6, 'sau': 6,
  'bảy': 7, 'bẩy': 7, 'bay': 7,
  'tám': 8, 'tam': 8,
  'chín': 9, 'chin': 9,
  'mười': 10, 'mươi': 10, 'chục': 10, 'muoi': 10, 'chuc': 10
};

function parseSmallVnWords(tokens) {
  // Đọc số 0..999 bằng chữ tiếng Việt: "tám mươi lăm", "một trăm hai mươi", "hai trăm rưỡi"
  let total = 0;
  let current = 0;
  let matched = false;
  for (let i = 0; i < tokens.length; i++) {
    const w = stripDiacritics(tokens[i]).toLowerCase();
    if (w === 'tram') {
      if (current === 0) current = 1;
      total += current * 100;
      current = 0;
      matched = true;
    } else if (w === 'muoi' && i > 0 && current > 0) {
      total += current * 10;
      current = 0;
      matched = true;
    } else if (w === 'chuc') {
      if (current === 0) current = 1;
      total += current * 10;
      current = 0;
      matched = true;
    } else if (w === 'muoi') {
      total += 10;
      current = 0;
      matched = true;
    } else if (w === 'ruoi') {
      if (total >= 100 && total % 100 === 0) total += 50;
      else if (total >= 10 && total % 10 === 0) total += 5;
      else total += 0.5;
      matched = true;
    } else if (Object.prototype.hasOwnProperty.call(DIGIT_WORDS, w)) {
      if (w === 'linh' || w === 'le') {
        matched = true;
        continue;
      }
      const val = DIGIT_WORDS[w];
      if (total > 0 && total % 100 === 0 && i === tokens.length - 1 && tokens.length >= 2 && stripDiacritics(tokens[i - 1]).toLowerCase() === 'tram') {
        // "một trăm hai" -> 120
        total += val * 10;
      } else {
        current = val;
      }
      matched = true;
    } else {
      break;
    }
  }
  total += current;
  return matched ? total : null;
}

function normalizeSpokenMoney(text) {
  // Chuyển các cụm chữ nói phổ biến sang dạng số + đơn vị để parser thống nhất xử lý
  const lower = text.toLowerCase();
  const unitRegex = /((?:(?:không|khong|linh|lẻ|le|một|mốt|mot|hai|ba|bốn|tư|bon|tu|năm|lăm|nhăm|nam|lam|nham|sáu|sau|bảy|bẩy|bay|tám|tam|chín|chin|mười|mươi|chục|muoi|chuc|trăm|tram|rưỡi|ruoi)\s+)+)(triệu|trieu|tr|củ|cu|nghìn|nghin|ngàn|ngan|ng|k)(?=$|[\s,.;:!?()[\]"'/-])(?:\s+((?:rưỡi|ruoi|một|mot|hai|ba|bốn|tư|bon|tu|năm|lăm|nam|lam|sáu|sau|bảy|bay|tám|tam|chín|chin|mười|mươi|muoi|trăm|tram|\s)+))?/gi;
  return lower.replace(unitRegex, (full, before, unit, after) => {
    const tokens = before.trim().split(/\s+/);
    const base = parseSmallVnWords(tokens);
    if (base == null || base <= 0) return full;
    const u = stripDiacritics(unit).toLowerCase();
    const isMil = u === 'trieu' || u === 'tr' || u === 'cu';
    const mult = isMil ? 1000000 : 1000;
    let value = base * mult;

    if (after && after.trim()) {
      const afterTokens = after.trim().split(/\s+/);
      if (stripDiacritics(afterTokens[0]).toLowerCase() === 'ruoi') {
        value += mult / 2;
      } else {
        const sub = parseSmallVnWords(afterTokens);
        if (sub != null && sub > 0) {
          if (isMil) {
            if (sub < 10) value += sub * 100000;
            else if (sub < 100) value += sub * 10000;
            else value += sub * 1000;
          } else {
            if (sub < 10) value += sub * 100;
          }
        }
      }
    }
    return ` ${Math.round(value)}đ `;
  });
}

export function parseManualAmountInput(raw) {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  // Chuẩn hóa gọn bỏ dấu chấm/phẩy thừa ở cuối và đơn vị tiền tệ ở cuối
  const s = stripDiacritics(trimmed)
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/^[+-]+/, '')
    .replace(/(?:vnd|vnđ|đ|₫|d)?[.,;:!?]*$/i, '');
  if (!s) return null;

  // 3tr ruoi / 3 trieu ruoi / 3 cu ruoi
  let m = s.match(/^(\d+)(?:tr|trieu|cu|m)ruoi$/);
  if (m) {
    return parseInt(m[1], 10) * 1000000 + 500000;
  }

  // 3tr5, 3tr50, 3tr500, 3cu5, 3m5
  m = s.match(/^(\d+)(?:tr|trieu|cu|m)(\d{1,6})$/);
  if (m) {
    const major = parseInt(m[1], 10);
    const frac = parseInt(m[2].padEnd(6, '0').slice(0, 6), 10);
    return major * 1000000 + frac;
  }

  // 3.5tr / 3,5tr / 3.5trieu / 2cu / 1.5m
  m = s.match(/^(\d+(?:[.,]\d+)?)(?:tr|trieu|cu|m)$/);
  if (m) {
    return Math.round(parseFloat(m[1].replace(',', '.')) * 1000000);
  }

  // 85k ruoi / 85 ngan ruoi
  m = s.match(/^(\d+)(?:k|ngan|nghin|ng)ruoi$/);
  if (m) {
    return parseInt(m[1], 10) * 1000 + 500;
  }

  // 25k5 / 25k50 (25.500đ)
  m = s.match(/^(\d+)(?:k|ngan|nghin|ng)(\d{1,3})$/);
  if (m) {
    const major = parseInt(m[1], 10);
    const frac = parseInt(m[2].padEnd(3, '0').slice(0, 3), 10);
    return major * 1000 + frac;
  }

  // 85k / 85.5k / 85ngan / 85nghin / 85ng
  m = s.match(/^(\d+(?:[.,]\d+)?)(?:k|ngan|nghin|ng)$/);
  if (m) {
    return Math.round(parseFloat(m[1].replace(',', '.')) * 1000);
  }

  // Số có phần thập phân .00 / ,00 kiểu ngân hàng (vd: 85000.00 hoặc 85,000.00)
  let cleanNum = s;
  if (/^\d[\d.,]*[.,]00$/.test(cleanNum) && !/^\d{1,3}[.,]\d{3}$/.test(cleanNum)) {
    cleanNum = cleanNum.slice(0, -3);
  }

  // 85.000 / 85,000 / 85000
  const digits = cleanNum.replace(/[.,\s+-]/g, '');
  if (/^\d+$/.test(digits)) {
    const val = parseInt(digits, 10);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  // Fallback: nếu người dùng gõ lẫn chữ vào ô số tiền (vd "cơm tấm 85k" hoặc "hai triệu rưỡi")
  const extracted = extractAmountAndCleanText(trimmed);
  return extracted.amount && extracted.amount > 0 ? extracted.amount : null;
}

export function extractAmountAndCleanText(rawText) {
  if (!rawText || !String(rawText).trim()) {
    return { amount: null, cleanText: '' };
  }
  const original = String(rawText).trim();
  const text = normalizeSpokenMoney(original);

  // Loại bỏ tạm chuỗi giờ (12:30, 8h30) và ngày (18/12) để không bắt nhầm
  const masked = text
    .replace(/\b\d{1,2}[:h]\d{2}\b/gi, (m) => ' '.repeat(m.length))
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, (m) => ' '.repeat(m.length));

  const patterns = [
    // 3 triệu rưỡi / 3 tr rưỡi / 2 củ rưỡi / 3 trieu ruoi
    {
      re: new RegExp(`${START_BOUNDARY}(\\d+)\\s*(?:triệu|trieu|tr|củ|cu)\\s*(?:rưỡi|ruoi)${END_BOUNDARY}`, 'i'),
      calc: (m) => parseInt(m[1], 10) * 1000000 + 500000
    },
    // 3tr5 / 3 triệu 2 / 3 triệu 500 / 2 củ 5
    {
      re: new RegExp(`${START_BOUNDARY}(\\d+)\\s*(?:triệu|trieu|tr|củ|cu)\\s*(\\d{1,3})${END_BOUNDARY}`, 'i'),
      calc: (m) => {
        const major = parseInt(m[1], 10);
        const f = m[2];
        const add = f.length === 1 ? parseInt(f, 10) * 100000 : f.length === 2 ? parseInt(f, 10) * 10000 : parseInt(f, 10) * 1000;
        return major * 1000000 + add;
      }
    },
    // 3.5tr / 3,5 triệu / 2 củ / 2 cu
    {
      re: new RegExp(`${START_BOUNDARY}(\\d+(?:[.,]\\d+)?)\\s*(?:triệu|trieu|tr|củ|cu)${END_BOUNDARY}`, 'i'),
      calc: (m) => Math.round(parseFloat(m[1].replace(',', '.')) * 1000000)
    },
    // 85k rưỡi / 85 ngàn rưỡi
    {
      re: new RegExp(`${START_BOUNDARY}(\\d+)\\s*(?:k|ngàn|ngan|nghìn|nghin|ng)\\s*(?:rưỡi|ruoi)${END_BOUNDARY}`, 'i'),
      calc: (m) => parseInt(m[1], 10) * 1000 + 500
    },
    // 25k5 (25.500đ)
    {
      re: new RegExp(`${START_BOUNDARY}(\\d+)(?:k|ngàn|ngan|nghìn|nghin|ng)(\\d{1,3})${END_BOUNDARY}`, 'i'),
      calc: (m) => {
        const major = parseInt(m[1], 10);
        const frac = parseInt(m[2].padEnd(3, '0').slice(0, 3), 10);
        return major * 1000 + frac;
      }
    },
    // 85k / 85.5k / 85 ngàn / 85 ngan / 85 nghìn / 85 nghin / 85ng
    {
      re: new RegExp(`${START_BOUNDARY}(\\d+(?:[.,]\\d+)?)\\s*(?:k|ngàn|ngan|nghìn|nghin|ng)${END_BOUNDARY}`, 'i'),
      calc: (m) => Math.round(parseFloat(m[1].replace(',', '.')) * 1000)
    },
    // 500.000đ / 500,000 / 85.000 vnd
    {
      re: new RegExp(`${START_BOUNDARY}(\\d{1,3}(?:[.,]\\d{3})+)\\s*(?:vnđ|vnd|đ|₫|d)?${END_BOUNDARY}`, 'i'),
      calc: (m) => parseInt(m[1].replace(/[.,]/g, ''), 10)
    },
    // 85000đ / 85000 vnd / 85000
    {
      re: new RegExp(`${START_BOUNDARY}(\\d{4,10})\\s*(?:vnđ|vnd|đ|₫|d)?${END_BOUNDARY}`, 'i'),
      calc: (m) => parseInt(m[1], 10)
    }
  ];

  for (const p of patterns) {
    const match = masked.match(p.re);
    if (match) {
      const amount = p.calc(match);
      if (amount > 0) {
        // Làm sạch cụm số tiền khỏi mô tả gốc
        const cleaned = original
          .replace(/^\s*[+-]\s*/, '')
          .replace(p.re, ' ')
          .replace(/((?:(?:không|khong|linh|lẻ|le|một|mốt|mot|hai|ba|bốn|tư|bon|tu|năm|lăm|nhăm|nam|lam|nham|sáu|sau|bảy|bẩy|bay|tám|tam|chín|chin|mười|mươi|chục|muoi|chuc|trăm|tram|rưỡi|ruoi)\s+)+(?:triệu|trieu|tr|củ|cu|nghìn|nghin|ngàn|ngan|ng|k)(?:\s+(?:rưỡi|ruoi|một|mot|hai|ba|bốn|tư|bon|tu|năm|lăm|nam|lam|sáu|sau|bảy|bay|tám|tam|chín|chin|mười|mươi|muoi|trăm|tram))*)/gi, ' ')
          .replace(/\s+/g, ' ')
          .replace(/^[-–•,.:;\s]+|[-–•,.:;\s]+$/g, '')
          .trim();
        return { amount, cleanText: capitalizeFirst(cleaned) };
      }
    }
  }

  return { amount: null, cleanText: capitalizeFirst(original) };
}

function capitalizeFirst(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

const INCOME_KEYWORDS = [
  'khách trả', 'khách chuyển', 'nhận tiền', 'tiền job', 'tiền quay', 'tiền dựng',
  'cọc job', 'đặt cọc', 'thu nhập', 'lương', 'thưởng', 'thanh toán job', 'chuyển khoản vào',
  'thu vào', 'thu tiền', 'bán '
];

const WORK_KEYWORDS = [
  'job', 'quay', 'dựng', 'khách', 'studio', 'thiết bị', 'thuê lens', 'thuê máy',
  'đồ nghề', 'thẻ nhớ', 'pin máy', 'capcut', 'cọc', 'sự kiện', 'event', 'tvc',
  'brand', 'cưới', 'wedding', 'freelance', 'công việc'
];

const PERSONAL_KEYWORDS = [
  'cá nhân', 'riêng', 'cắt tóc', 'gym', 'thể thao', 'quần áo riêng', 'game', 'sách'
];

const CATEGORY_RULES = [
  { cat: 'Cà phê & Nước', keys: ['cà phê', 'cafe', 'coffee', 'trà sữa', 'nước', 'sinh tố', 'highlands', 'phúc long', 'katina', 'starbucks'] },
  { cat: 'Ăn uống', keys: ['cơm', 'phở', 'bún', 'hủ tiếu', 'bánh mì', 'ăn sáng', 'ăn trưa', 'ăn tối', 'lẩu', 'nướng', 'nhậu', 'quán ăn', 'gà rán', 'pizza', 'sushi', 'đồ ăn'] },
  { cat: 'Siêu thị & Chợ', keys: ['siêu thị', 'chợ', 'bách hóa', 'winmart', 'coop', 'coopmart', 'lotte', 'aeon', 'bhx', 'rau', 'thịt', 'cá', 'trái cây', 'tạp hóa', 'sữa'] },
  { cat: 'Di chuyển & Xăng', keys: ['xăng', 'đổ xăng', 'grab', 'be ', 'xanh sm', 'taxi', 'gửi xe', 'giữ xe', 'rửa xe', 'sửa xe', 'vé xe', 'vé máy bay', 'cầu đường'] },
  { cat: 'Nhà cửa & Hóa đơn', keys: ['điện', 'nước', 'internet', 'wifi', 'tiền nhà', 'chung cư', 'phí quản lý', 'điện thoại', '4g', '5g', 'gas'] },
  { cat: 'Sức khỏe & Thuốc', keys: ['thuốc', 'nhà thuốc', 'bệnh viện', 'khám', 'long châu', 'pharmacity', 'bác sĩ'] },
  { cat: 'Mua sắm', keys: ['shopee', 'lazada', 'tiki', 'tiktok shop', 'quần áo', 'giày', 'mua sắm', 'mỹ phẩm'] },
  { cat: 'Chi phí Job', keys: ['thuê lens', 'thuê máy', 'thiết bị', 'thẻ nhớ', 'đồ nghề', 'đi quay', 'studio', 'phụ kiện quay'] }
];

function matchesAnyKeyword(lowerText, plainText, keywords) {
  return keywords.some((k) => lowerText.includes(k) || plainText.includes(stripDiacritics(k)));
}

export function parseQuickNote(rawText) {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();
  const plain = stripDiacritics(lower);
  const { amount, cleanText } = extractAmountAndCleanText(text);

  let type = 'chi';
  if (/^\s*\+/.test(text) || matchesAnyKeyword(lower, plain, INCOME_KEYWORDS)) {
    type = 'thu';
  }

  let bucket = 'giadinh';
  if (type === 'thu' || matchesAnyKeyword(lower, plain, WORK_KEYWORDS)) {
    bucket = 'congviec';
  } else if (matchesAnyKeyword(lower, plain, PERSONAL_KEYWORDS)) {
    bucket = 'canhan';
  }

  let category = type === 'thu' ? 'Thu nhập Job' : 'Khác';
  if (type === 'chi') {
    for (const rule of CATEGORY_RULES) {
      if (matchesAnyKeyword(lower, plain, rule.keys)) {
        category = rule.cat;
        break;
      }
    }
  }

  return {
    amount,
    title: cleanText || (type === 'thu' ? 'Khoản thu' : 'Khoản chi'),
    cleanText,
    type,
    bucket,
    category
  };
}

export function formatMoneyFull(amount) {
  const n = Math.round(Number(amount) || 0);
  return n.toLocaleString('vi-VN') + 'đ';
}

export function formatMoneyCompact(amount) {
  const n = Math.abs(Math.round(Number(amount) || 0));
  if (n >= 1000000) {
    const tr = n / 1000000;
    const str = tr % 1 === 0 ? String(tr) : tr.toFixed(2).replace(/\.?0+$/, '');
    return str + 'tr';
  }
  if (n >= 1000) {
    const k = n / 1000;
    const str = k % 1 === 0 ? String(k) : k.toFixed(1).replace(/\.0$/, '');
    return str + 'k';
  }
  return n + 'đ';
}
