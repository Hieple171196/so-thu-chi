// js/storage.js — Lưu trữ cục bộ IndexedDB an toàn cho iPhone Safari + tự fallback localStorage/RAM trên Zalo WebView

const DB_NAME = 'so-thu-chi-db';
const DB_VERSION = 1;
const STORE_ENTRIES = 'entries';
const STORE_PHOTOS = 'photos';
const STORE_META = 'meta';

const LS_PREFIX = 'stc_fb_v1_';
const memMeta = new Map();
const memEntries = new Map();
const memPhotos = new Map();

let dbPromise = null;
let useFallback = false;

function lsRead(key, fallback = null) {
  try {
    const raw = window.localStorage.getItem(LS_PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function lsWrite(key, value) {
  try {
    window.localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
    return true;
  } catch (_) {
    return false;
  }
}

function loadFallbackEntriesMap() {
  if (memEntries.size > 0) return memEntries;
  const saved = lsRead('entries', []);
  if (Array.isArray(saved)) {
    for (const item of saved) {
      if (item && item.id) memEntries.set(item.id, item);
    }
  }
  return memEntries;
}

function saveFallbackEntriesMap() {
  lsWrite('entries', Array.from(memEntries.values()));
}

function openDB() {
  if (useFallback) return Promise.resolve(null);
  if (typeof indexedDB === 'undefined') {
    useFallback = true;
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (db) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!db) {
        useFallback = true;
        dbPromise = null;
      }
      resolve(db);
    };

    // Chống treo vĩnh viễn trên iOS WKWebView (Zalo / Messenger in-app browser)
    const timer = setTimeout(() => finish(null), 1800);

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_ENTRIES)) {
            db.createObjectStore(STORE_ENTRIES, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
            db.createObjectStore(STORE_PHOTOS, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORE_META)) {
            db.createObjectStore(STORE_META, { keyPath: 'key' });
          }
        } catch (_) {}
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch (_) {
      finish(null);
    }
  });
  return dbPromise;
}

export function isUsingFallbackStorage() {
  return useFallback;
}

export async function getMeta(key, fallback = null) {
  const db = await openDB();
  if (!db) {
    if (memMeta.has(key)) return memMeta.get(key);
    const val = lsRead('meta_' + key, fallback);
    if (val !== fallback) memMeta.set(key, val);
    return val;
  }
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
      req.onerror = () => resolve(lsRead('meta_' + key, fallback));
    });
  } catch (_) {
    return lsRead('meta_' + key, fallback);
  }
}

export async function setMeta(key, value) {
  memMeta.set(key, value);
  lsWrite('meta_' + key, value);
  const db = await openDB();
  if (!db) return true;
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({ key, value, updatedAt: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => { useFallback = true; resolve(true); };
      tx.onabort = () => { useFallback = true; resolve(true); };
    });
  } catch (_) {
    useFallback = true;
    return true;
  }
}

export async function getAllEntries() {
  const db = await openDB();
  if (!db) {
    return Array.from(loadFallbackEntriesMap().values());
  }
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_ENTRIES, 'readonly');
      const req = tx.objectStore(STORE_ENTRIES).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        resolve(list.length ? list : Array.from(loadFallbackEntriesMap().values()));
      };
      req.onerror = () => resolve(Array.from(loadFallbackEntriesMap().values()));
    });
  } catch (_) {
    return Array.from(loadFallbackEntriesMap().values());
  }
}

export async function putEntry(entry) {
  if (!entry || !entry.id) return false;
  loadFallbackEntriesMap().set(entry.id, entry);
  saveFallbackEntriesMap();

  const db = await openDB();
  if (!db) return true;
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_ENTRIES, 'readwrite');
      tx.objectStore(STORE_ENTRIES).put(entry);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => { useFallback = true; resolve(true); };
      tx.onabort = () => { useFallback = true; resolve(true); };
    });
  } catch (_) {
    useFallback = true;
    return true;
  }
}

// Ghi lô nhỏ <= 8 bản ghi/transaction để iOS Safari không bao giờ abort
export async function putEntriesBatch(entries, chunkSize = 8) {
  if (!entries || !entries.length) return 0;
  const map = loadFallbackEntriesMap();
  for (const item of entries) {
    if (item && item.id) map.set(item.id, item);
  }
  saveFallbackEntriesMap();

  const db = await openDB();
  if (!db) return entries.length;
  let written = 0;
  try {
    for (let i = 0; i < entries.length; i += chunkSize) {
      const chunk = entries.slice(i, i + chunkSize).filter((e) => e && e.id);
      if (!chunk.length) continue;
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_ENTRIES, 'readwrite');
        const st = tx.objectStore(STORE_ENTRIES);
        chunk.forEach((item) => st.put(item));
        tx.oncomplete = () => {
          written += chunk.length;
          resolve();
        };
        tx.onerror = () => { useFallback = true; resolve(); };
        tx.onabort = () => { useFallback = true; resolve(); };
      });
    }
    return written || entries.length;
  } catch (_) {
    useFallback = true;
    return entries.length;
  }
}

// Đồng bộ thay thế toàn bộ danh sách khoản ghi cục bộ (ghi lô <= 8 + dọn sạch các khoản đã bị người kia xóa trên server)
export async function replaceAllEntries(entries, chunkSize = 8) {
  const list = Array.isArray(entries) ? entries.filter((e) => e && e.id) : [];
  const keepIds = new Set(list.map((e) => e.id));

  memEntries.clear();
  for (const item of list) {
    memEntries.set(item.id, item);
  }
  saveFallbackEntriesMap();

  const db = await openDB();
  if (!db) return list.length;

  try {
    // 1. Ghi các bản ghi còn sống theo lô nhỏ <= 8
    for (let i = 0; i < list.length; i += chunkSize) {
      const chunk = list.slice(i, i + chunkSize);
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_ENTRIES, 'readwrite');
        const st = tx.objectStore(STORE_ENTRIES);
        chunk.forEach((item) => st.put(item));
        tx.oncomplete = () => resolve();
        tx.onerror = () => { useFallback = true; resolve(); };
        tx.onabort = () => { useFallback = true; resolve(); };
      });
    }

    // 2. Xóa các bản ghi đã bị xóa trên server khỏi IndexedDB để không hiện lại khi mở offline/reload
    const existingKeys = await new Promise((resolve) => {
      const tx = db.transaction(STORE_ENTRIES, 'readonly');
      const req = tx.objectStore(STORE_ENTRIES).getAllKeys();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    });
    const staleKeys = existingKeys.filter((k) => !keepIds.has(k));
    for (let i = 0; i < staleKeys.length; i += chunkSize) {
      const chunk = staleKeys.slice(i, i + chunkSize);
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_ENTRIES, 'readwrite');
        const st = tx.objectStore(STORE_ENTRIES);
        chunk.forEach((k) => st.delete(k));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    }
    return list.length;
  } catch (_) {
    useFallback = true;
    return list.length;
  }
}

export async function deleteEntryLocal(id) {
  if (!id) return false;
  loadFallbackEntriesMap().delete(id);
  saveFallbackEntriesMap();

  const db = await openDB();
  if (!db) return true;
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_ENTRIES, 'readwrite');
      tx.objectStore(STORE_ENTRIES).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(true);
    });
  } catch (_) {
    return true;
  }
}

export async function savePhotoLocal(id, photoObj) {
  if (!id || !photoObj) return false;
  const rec = {
    id,
    dataUrl: photoObj.dataUrl || '',
    base64: photoObj.base64 || '',
    mimeType: photoObj.mimeType || 'image/jpeg',
    byteSize: photoObj.byteSize || 0,
    savedAt: Date.now()
  };
  memPhotos.set(id, rec);

  const db = await openDB();
  if (!db) return true;
  try {
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_PHOTOS, 'readwrite');
      tx.objectStore(STORE_PHOTOS).put(rec);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => { useFallback = true; resolve(false); };
      tx.onabort = () => { useFallback = true; resolve(false); };
    });
    const verify = await getPhotoLocal(id);
    return !!(verify && verify.dataUrl);
  } catch (_) {
    useFallback = true;
    return true;
  }
}

export async function getPhotoLocal(id) {
  if (!id) return null;
  if (memPhotos.has(id)) return memPhotos.get(id);
  const db = await openDB();
  if (!db) return null;
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_PHOTOS, 'readonly');
      const req = tx.objectStore(STORE_PHOTOS).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

export async function deletePhotoLocal(id) {
  if (!id) return false;
  memPhotos.delete(id);
  const db = await openDB();
  if (!db) return true;
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_PHOTOS, 'readwrite');
      tx.objectStore(STORE_PHOTOS).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(true);
    });
  } catch (_) {
    return true;
  }
}

// Dọn bớt ảnh cache cũ đã đồng bộ lên Drive, luôn giữ lại ảnh chờ đồng bộ và 60 ảnh gần nhất
export async function pruneSyncedPhotos(entries, keepRecent = 60) {
  const db = await openDB();
  if (!db) return 0;
  const pendingIds = new Set(
    (entries || [])
      .filter((e) => e.syncState && e.syncState !== 'synced')
      .map((e) => e.id)
  );
  try {
    const allPhotos = await new Promise((resolve) => {
      const tx = db.transaction(STORE_PHOTOS, 'readonly');
      const req = tx.objectStore(STORE_PHOTOS).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });

    const syncedPhotos = allPhotos
      .filter((p) => !pendingIds.has(p.id))
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));

    const toDrop = syncedPhotos.slice(keepRecent);
    for (const p of toDrop) {
      await deletePhotoLocal(p.id);
    }
    return toDrop.length;
  } catch (_) {
    return 0;
  }
}
