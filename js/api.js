// js/api.js — Giao tiếp với Google Apps Script (POST text/plain không lỗi CORS trên iPhone Safari) & hàng đợi đồng bộ offline

async function postGas(gasUrl, payload, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!res.ok) {
      throw new Error(`Lỗi kết nối máy chủ (${res.status})`);
    }
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (_) {
      throw new Error('Phản hồi máy chủ không đúng định dạng JSON. Hãy kiểm tra quyền Web App = "Anyone".');
    }
    if (json && json.ok === false) {
      throw new Error(json.error || 'Yêu cầu bị từ chối');
    }
    return json;
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      throw new Error('Mạng quá chậm, đã lưu cục bộ trên máy để đồng bộ sau.');
    }
    throw err;
  }
}

export async function pingServer(gasUrl, pin) {
  return postGas(gasUrl, { action: 'ping', pin }, 12000);
}

export async function parseImageRemote(cfg, { base64, mimeType, note }) {
  if (!cfg || !cfg.gasUrl || cfg.demoMode) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  return postGas(cfg.gasUrl, {
    action: 'parseImage',
    pin: cfg.pin,
    base64,
    mimeType: mimeType || 'image/jpeg',
    note: note || ''
  }, 28000);
}

export async function saveSettingsRemote(cfg, settings) {
  if (!cfg || !cfg.gasUrl || cfg.demoMode) return { ok: true, offline: true };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: true, offline: true };
  return postGas(cfg.gasUrl, {
    action: 'saveSettings',
    pin: cfg.pin,
    settings
  }, 12000);
}

export async function syncAllWithServer({ cfg, localEntries, getPhotoLocal, putEntry, deleteEntryLocal, todayStr }) {
  if (!cfg || !cfg.gasUrl || cfg.demoMode) {
    return { skipped: true, entries: localEntries, todayJobs: [] };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { offline: true, entries: localEntries, todayJobs: [] };
  }

  let pushed = 0;
  const pushedIds = new Set();

  // 1. Đẩy các khoản mới/sửa đang chờ đồng bộ
  const pendingUpserts = (localEntries || []).filter((e) => e.syncState === 'pending');
  for (const item of pendingUpserts) {
    let photoBase64 = '';
    let photoMimeType = 'image/jpeg';
    if (item.hasLocalPhoto && !item.photoFileId) {
      const p = await getPhotoLocal(item.id);
      if (p && p.base64) {
        photoBase64 = p.base64;
        photoMimeType = p.mimeType || 'image/jpeg';
      }
    }
    const res = await postGas(cfg.gasUrl, {
      action: 'upsertEntry',
      pin: cfg.pin,
      entry: item,
      photoBase64,
      photoMimeType,
      autoParseIfMissingAmount: !!(photoBase64 && (!item.amount || item.status === 'needs_price'))
    }, 30000);

    if (res && res.entry) {
      await putEntry({
        ...item,
        ...res.entry,
        syncState: 'synced'
      });
      pushedIds.add(item.id);
      pushed += 1;
    }
  }

  // 2. Đẩy các khoản đã xóa lúc mất mạng
  const pendingDeletes = (localEntries || []).filter((e) => e.syncState === 'pending_delete');
  for (const item of pendingDeletes) {
    await postGas(cfg.gasUrl, {
      action: 'deleteEntry',
      pin: cfg.pin,
      id: item.id,
      date: item.date
    }, 15000);
    await deleteEntryLocal(item.id);
    pushedIds.add(item.id);
    pushed += 1;
  }

  // 3. Kéo danh sách mới nhất (cả 2 vợ chồng + AI Shortcuts) + gợi ý lịch quay hôm nay
  const pull = await postGas(cfg.gasUrl, {
    action: 'sync',
    pin: cfg.pin,
    today: todayStr
  }, 18000);

  const serverList = Array.isArray(pull.entries) ? pull.entries : [];
  const mergedMap = new Map();

  for (const s of serverList) {
    if (!s || !s.id || s.deleted) continue;
    mergedMap.set(s.id, { ...s, syncState: 'synced' });
  }

  // Giữ lại các mục local chưa đồng bộ kịp (bỏ qua các mục vừa đẩy xong ở bước 1/2 để tránh đồng hồ lệch ghi đè ngược)
  for (const loc of localEntries || []) {
    if (pushedIds.has(loc.id)) continue;
    if (loc.syncState === 'pending') {
      const srv = mergedMap.get(loc.id);
      if (!srv || (loc.updatedAt || 0) >= (srv.updatedAt || 0)) {
        mergedMap.set(loc.id, loc);
      }
    } else if (loc.syncState === 'pending_delete') {
      mergedMap.delete(loc.id);
    }
  }

  const merged = Array.from(mergedMap.values());
  return {
    ok: true,
    pushed,
    entries: merged,
    settings: pull.settings || null,
    todayJobs: Array.isArray(pull.todayJobs) ? pull.todayJobs : []
  };
}
