// js/api.js — Giao tiếp với Google Apps Script (POST text/plain không lỗi CORS trên iPhone Safari) & hàng đợi đồng bộ offline

async function postGas(gasUrl, payload, timeoutMs = 25000, externalSignal = null) {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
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
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    if (err && err.name === 'AbortError') {
      if (externalSignal && externalSignal.aborted) {
        const cancelled = new Error('Cancelled');
        cancelled.cancelled = true;
        throw cancelled;
      }
      throw new Error('Mạng quá chậm, đã lưu cục bộ trên máy để đồng bộ sau.');
    }
    throw err;
  }
}

export async function pingServer(gasUrl, pin) {
  return postGas(gasUrl, { action: 'ping', pin }, 12000);
}

export async function parseImageRemote(cfg, { base64, mimeType, note, signal }) {
  if (!cfg || !cfg.gasUrl || cfg.demoMode) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  return postGas(cfg.gasUrl, {
    action: 'parseImage',
    pin: cfg.pin,
    base64,
    mimeType: mimeType || 'image/jpeg',
    note: note || ''
  }, 28000, signal);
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

export async function learnMerchantRemote(cfg, { title, bucket, category }) {
  if (!cfg || !cfg.gasUrl || cfg.demoMode || !title) return { ok: true, offline: true };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: true, offline: true };
  return postGas(cfg.gasUrl, {
    action: 'learnMerchant',
    pin: cfg.pin,
    title,
    bucket,
    category: category || ''
  }, 10000);
}

export async function syncAllWithServer({
  cfg, localEntries, getPhotoLocal, putEntry, deleteEntryLocal, todayStr, onItemSynced, onProgress
}) {
  if (!cfg || !cfg.gasUrl || cfg.demoMode) {
    return { skipped: true, entries: localEntries, todayJobs: [] };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { offline: true, entries: localEntries, todayJobs: [] };
  }

  let pushed = 0;
  const pushedIds = new Set();
  const touchedDates = new Set();

  // 1. Đẩy các khoản mới/sửa đang chờ đồng bộ (chạy song song 2 ảnh/lượt, cập nhật giao diện NGAY từng ảnh xong!)
  const pendingUpserts = (localEntries || []).filter((e) => e.syncState === 'pending');
  const totalUpserts = pendingUpserts.length;
  let doneUpserts = 0;

  if (totalUpserts > 0 && typeof onProgress === 'function') {
    onProgress({ done: 0, total: totalUpserts });
  }

  const concurrency = Math.min(3, Math.max(1, totalUpserts));
  let cursor = 0;
  let firstError = null;

  const worker = async () => {
    while (cursor < totalUpserts) {
      const idx = cursor++;
      const item = pendingUpserts[idx];
      try {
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
          autoParseIfMissingAmount: !!(photoBase64 && (!item.amount || item.status === 'needs_price')),
          skipCalendarRebuild: totalUpserts > 1
        }, 35000);

        if (res && res.entry) {
          const syncedItem = {
            ...item,
            ...res.entry,
            syncState: 'synced'
          };
          await putEntry(syncedItem);
          pushedIds.add(item.id);
          if (syncedItem.date) touchedDates.add(syncedItem.date);
          if (item.date) touchedDates.add(item.date);
          pushed += 1;
          doneUpserts += 1;
          if (typeof onItemSynced === 'function') onItemSynced(syncedItem, { done: doneUpserts, total: totalUpserts });
        }
      } catch (err) {
        if (!firstError) firstError = err;
        doneUpserts += 1;
        if (typeof onProgress === 'function') onProgress({ done: doneUpserts, total: totalUpserts });
      }
    }
  };

  if (totalUpserts > 0) {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  // Nếu vừa đẩy lô nhiều ảnh (skipCalendarRebuild=true) → rebuild Google Calendar ĐÚNG 1 LẦN cho các ngày thay đổi
  if (totalUpserts > 1 && touchedDates.size > 0) {
    try {
      await postGas(cfg.gasUrl, {
        action: 'rebuildCalendar',
        pin: cfg.pin,
        dates: Array.from(touchedDates)
      }, 18000);
    } catch (_) { /* không làm gián đoạn nếu backend cũ chưa có action rebuildCalendar */ }
  }

  // 2. Đẩy các khoản đã xóa lúc mất mạng
  const pendingDeletes = (localEntries || []).filter((e) => e.syncState === 'pending_delete');
  for (const item of pendingDeletes) {
    try {
      await postGas(cfg.gasUrl, {
        action: 'deleteEntry',
        pin: cfg.pin,
        id: item.id,
        date: item.date
      }, 15000);
      await deleteEntryLocal(item.id);
      pushedIds.add(item.id);
      pushed += 1;
    } catch (err) {
      if (!firstError) firstError = err;
    }
  }

  if (firstError && pushed === 0 && (totalUpserts > 0 || pendingDeletes.length > 0)) {
    throw firstError;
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
