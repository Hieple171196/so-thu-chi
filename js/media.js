// js/media.js — Đọc EXIF ngày giờ & GPS gốc từ ảnh iPhone (0 thư viện ngoài), nén ảnh 1400px & đổi GPS thành tên đường

function readAscii(view, offset, length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    if (offset + i >= view.byteLength) break;
    const c = view.getUint8(offset + i);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function readRational(view, offset, little) {
  if (offset + 8 > view.byteLength) return 0;
  const num = view.getUint32(offset, little);
  const den = view.getUint32(offset + 4, little);
  return den ? num / den : 0;
}

function parseExifDateString(str) {
  // "2026:12:18 12:34:56"
  const m = String(str || '').trim().match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const dateStr = `${m[1]}-${m[2]}-${m[3]}`;
  const timeStr = `${m[4]}:${m[5]}`;
  const d = new Date(
    parseInt(m[1], 10),
    parseInt(m[2], 10) - 1,
    parseInt(m[3], 10),
    parseInt(m[4], 10),
    parseInt(m[5], 10),
    parseInt(m[6] || '0', 10)
  );
  return { dateStr, timeStr, timestamp: d.getTime() };
}

function readIfdEntries(view, tiffStart, ifdOffset, little) {
  const map = new Map();
  const base = tiffStart + ifdOffset;
  if (base + 2 > view.byteLength) return map;
  const count = view.getUint16(base, little);
  for (let i = 0; i < count; i++) {
    const entryOffset = base + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, little);
    const type = view.getUint16(entryOffset + 2, little);
    const numValues = view.getUint32(entryOffset + 4, little);
    const valueOffsetField = entryOffset + 8;
    const valueOrPtr = view.getUint32(valueOffsetField, little);
    map.set(tag, { type, numValues, valueOffsetField, valueOrPtr });
  }
  return map;
}

function readExifString(view, tiffStart, entry) {
  if (!entry) return '';
  const len = entry.numValues;
  const offset = len <= 4 ? entry.valueOffsetField : tiffStart + entry.valueOrPtr;
  return readAscii(view, offset, len).trim();
}

function readGpsCoord(view, tiffStart, entry, ref, little) {
  if (!entry || entry.numValues < 3) return null;
  const offset = tiffStart + entry.valueOrPtr;
  const deg = readRational(view, offset, little);
  const min = readRational(view, offset + 8, little);
  const sec = readRational(view, offset + 16, little);
  let dec = deg + min / 60 + sec / 3600;
  if (ref === 'S' || ref === 'W') dec = -dec;
  if (!Number.isFinite(dec) || Math.abs(dec) > 180) return null;
  return Math.round(dec * 1000000) / 1000000;
}

export function parseJpegExif(arrayBuffer) {
  const result = { dateStr: null, timeStr: null, timestamp: null, lat: null, lng: null };
  if (!arrayBuffer || arrayBuffer.byteLength < 12) return result;
  try {
    const view = new DataView(arrayBuffer);
    if (view.getUint16(0, false) !== 0xffd8) return result; // Không phải JPEG

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffda || marker === 0xffd9) break; // SOS / EOI
      const size = view.getUint16(offset, false);
      if (size < 2) break;

      if (marker === 0xffe1 && readAscii(view, offset + 2, 4) === 'Exif') {
        const tiffStart = offset + 8;
        const endianMark = view.getUint16(tiffStart, false);
        const little = endianMark === 0x4949;
        if (!little && endianMark !== 0x4d4d) break;

        const firstIfdOffset = view.getUint32(tiffStart + 4, little);
        const ifd0 = readIfdEntries(view, tiffStart, firstIfdOffset, little);

        let rawDate = '';
        if (ifd0.has(0x8769)) {
          const exifIfd = readIfdEntries(view, tiffStart, ifd0.get(0x8769).valueOrPtr, little);
          rawDate = readExifString(view, tiffStart, exifIfd.get(0x9003))
            || readExifString(view, tiffStart, exifIfd.get(0x9004));
        }
        if (!rawDate && ifd0.has(0x0132)) {
          rawDate = readExifString(view, tiffStart, ifd0.get(0x0132));
        }
        const parsedDate = parseExifDateString(rawDate);
        if (parsedDate) {
          result.dateStr = parsedDate.dateStr;
          result.timeStr = parsedDate.timeStr;
          result.timestamp = parsedDate.timestamp;
        }

        if (ifd0.has(0x8825)) {
          const gpsIfd = readIfdEntries(view, tiffStart, ifd0.get(0x8825).valueOrPtr, little);
          const latRef = readExifString(view, tiffStart, gpsIfd.get(0x0001));
          const lngRef = readExifString(view, tiffStart, gpsIfd.get(0x0003));
          const lat = readGpsCoord(view, tiffStart, gpsIfd.get(0x0002), latRef, little);
          const lng = readGpsCoord(view, tiffStart, gpsIfd.get(0x0004), lngRef, little);
          if (lat !== null && lng !== null) {
            result.lat = lat;
            result.lng = lng;
          }
        }
        break;
      }
      offset += size;
    }
  } catch (_) {
    // Bỏ qua EXIF lỗi, trả về rỗng để fallback giờ/GPS hiện tại
  }
  return result;
}

export async function computeSourceHash(buffer, extraHint = '') {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
  // Lấy mẫu đầu + giữa + cuối + kích thước để băm cực nhanh và ổn định chống trùng
  const sampleLen = Math.min(bytes.length, 4096);
  const head = bytes.slice(0, sampleLen);
  const tail = bytes.length > sampleLen ? bytes.slice(bytes.length - Math.min(2048, bytes.length)) : new Uint8Array(0);
  const combined = new Uint8Array(head.length + tail.length + extraHint.length + 16);
  combined.set(head, 0);
  combined.set(tail, head.length);
  const metaStr = `|${bytes.length}|${extraHint}`;
  for (let i = 0; i < metaStr.length; i++) {
    combined[head.length + tail.length + i] = metaStr.charCodeAt(i) & 0xff;
  }

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', combined);
    return Array.from(new Uint8Array(digest))
      .slice(0, 12)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback FNV-1a 32-bit
  let h = 2166136261;
  for (let i = 0; i < combined.length; i++) {
    h ^= combined[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Nén ảnh thông minh 2 bước giữ nét chữ hóa đơn (~1080px, JPEG q=0.78, ~90-150KB — upload siêu nhanh!)
export async function processSelectedImage(file, maxSide = 1080, quality = 0.78) {
  const rawBuffer = await file.arrayBuffer();
  const exif = parseJpegExif(rawBuffer);
  const sourceHash = await computeSourceHash(rawBuffer, exif.dateStr ? `${exif.dateStr}_${exif.timeStr}` : file.name || '');

  let sourceImg = null;
  let width = 0;
  let height = 0;

  if (typeof createImageBitmap === 'function') {
    try {
      sourceImg = await createImageBitmap(file);
      width = sourceImg.width;
      height = sourceImg.height;
    } catch (_) {
      sourceImg = null;
    }
  }

  if (!sourceImg) {
    sourceImg = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
    width = sourceImg.naturalWidth || sourceImg.width;
    height = sourceImg.naturalHeight || sourceImg.height;
  }

  const longest = Math.max(width, height);
  const scale = longest > maxSide ? maxSide / longest : 1;
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));

  // Progressive 2-step downscale khi thu nhỏ > 2 lần để chữ trên hóa đơn không bị răng cưa
  let drawSource = sourceImg;
  let curW = width;
  let curH = height;
  if (scale < 0.5) {
    const midW = Math.round(width * 0.5);
    const midH = Math.round(height * 0.5);
    const midCanvas = document.createElement('canvas');
    midCanvas.width = midW;
    midCanvas.height = midH;
    const mctx = midCanvas.getContext('2d');
    mctx.imageSmoothingEnabled = true;
    mctx.imageSmoothingQuality = 'high';
    mctx.drawImage(sourceImg, 0, 0, midW, midH);
    drawSource = midCanvas;
    curW = midW;
    curH = midH;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(drawSource, 0, 0, curW, curH, 0, 0, targetW, targetH);

  if (typeof sourceImg.close === 'function') sourceImg.close();

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = dataUrl.split(',')[1] || '';
  const byteSize = Math.round((base64.length * 3) / 4);

  return {
    dataUrl,
    base64,
    mimeType: 'image/jpeg',
    width: targetW,
    height: targetH,
    byteSize,
    exif,
    sourceHash
  };
}

export function getLocalDateTimeNow() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return {
    dateStr: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    timeStr: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    timestamp: now.getTime()
  };
}

export function getCurrentPositionSafe(timeoutMs = 4500) {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return resolve(null);
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        lat: Math.round(pos.coords.latitude * 1000000) / 1000000,
        lng: Math.round(pos.coords.longitude * 1000000) / 1000000
      }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 120000 }
    );
  });
}

export async function reverseGeocode(lat, lng, cacheObj = null) {
  if (lat == null || lng == null) return '';
  const cacheKey = `${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}`;
  if (cacheObj && cacheObj[cacheKey]) return cacheObj[cacheKey];
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=17&accept-language=vi`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error('Geo HTTP ' + res.status);
    const data = await res.json();
    const addr = data.address || {};
    const parts = [
      data.name && data.name !== addr.road ? data.name : '',
      addr.road || addr.pedestrian || addr.suburb || '',
      addr.city_district || addr.district || addr.county || addr.town || '',
      addr.city || addr.state || ''
    ].filter(Boolean);
    // Giữ tối đa 3 phần gọn nhất (vd: "Nguyễn Thị Minh Khai, Quận 1, TP.HCM")
    const unique = [...new Set(parts)].slice(0, 3);
    const label = unique.join(', ') || data.display_name || '';
    if (label && cacheObj) cacheObj[cacheKey] = label;
    return label;
  } catch (_) {
    return `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
  }
}
