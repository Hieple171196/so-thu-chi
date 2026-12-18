// js/app.js — Bộ điều phối chính cho Sổ Thu Chi Nhà Mình (đơn giản, tối đa 2 chạm, offline-first)

import {
  getMeta, setMeta, getAllEntries, putEntry, putEntriesBatch, replaceAllEntries,
  deleteEntryLocal, savePhotoLocal, getPhotoLocal, deletePhotoLocal, pruneSyncedPhotos
} from './storage.js?v=4';
import {
  parseQuickNote, parseManualAmountInput, formatMoneyFull, formatMoneyCompact
} from './vn-parser.js?v=4';
import {
  processSelectedImage, getLocalDateTimeNow, getCurrentPositionSafe, reverseGeocode
} from './media.js?v=4';
import {
  pingServer, parseImageRemote, saveSettingsRemote, syncAllWithServer
} from './api.js?v=4';

const BUCKET_META = {
  giadinh: { icon: '🏠', label: 'Gia đình' },
  congviec: { icon: '💼', label: 'Công việc' },
  canhan: { icon: '👤', label: 'Cá nhân' }
};

const state = {
  cfg: {
    gasUrl: '',
    pin: '',
    person: 'Hiệp',
    demoMode: false,
    unlocked: false,
    theme: 'light',
    familyBudget: 0,
    jobTarget: 0,
    lastSyncAt: 0
  },
  geoCache: {},
  entries: [],
  photoPreviewCache: new Map(), // id -> dataUrl
  todayJobs: [],
  activeTab: 'today',
  todayFilter: 'all',
  calYear: new Date().getFullYear(),
  calMonth: new Date().getMonth(), // 0..11
  calSelectedDate: getLocalDateTimeNow().dateStr,
  statsPeriod: 'month',
  syncing: false,
  captureDraft: null,
  batchItems: [],
  detailEntryId: null,
  speechRec: null
};

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

let toastTimer = null;
function showToast(msg, duration = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

function formatViDateLabel(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const days = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const today = getLocalDateTimeNow().dateStr;
  const prefix = dateStr === today ? 'Hôm nay • ' : `${days[dt.getDay()]} • `;
  return `${prefix}${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

function visibleEntries() {
  return state.entries
    .filter((e) => !e.deleted && e.syncState !== 'pending_delete')
    .sort((a, b) => {
      const ka = `${a.date || ''} ${a.time || '00:00'} ${a.updatedAt || 0}`;
      const kb = `${b.date || ''} ${b.time || '00:00'} ${b.updatedAt || 0}`;
      return kb.localeCompare(ka);
    });
}

function applyTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const meta = $('metaThemeColor');
  if (meta) meta.setAttribute('content', dark ? '#0B1120' : '#F6F8FB');
  const sw = $('btnToggleDark');
  if (sw) sw.classList.toggle('on', dark);
}

async function persistConfig() {
  await setMeta('config', state.cfg);
}

function updateTopBar() {
  const isVo = state.cfg.person === 'Vợ';
  $('btnQuickPerson').textContent = isVo ? '👩 Vợ' : '👨 Hiệp';

  const titles = {
    today: 'Hôm nay',
    calendar: 'Lịch thu chi',
    stats: 'Thống kê',
    settings: 'Cài đặt'
  };
  $('headerTitle').textContent = titles[state.activeTab] || 'Sổ Thu Chi';

  const pendingCount = state.entries.filter((e) => e.syncState === 'pending' || e.syncState === 'pending_delete').length;
  const syncBtn = $('btnSyncNow');
  const syncText = $('syncText');

  syncBtn.classList.toggle('is-syncing', state.syncing);
  syncBtn.classList.toggle('is-pending', !state.syncing && pendingCount > 0);

  if (state.cfg.demoMode || !state.cfg.gasUrl) {
    $('headerSub').textContent = 'Chế độ lưu trên máy (chưa nối Google)';
    syncText.textContent = 'Trên máy';
  } else if (state.syncing) {
    $('headerSub').textContent = 'Đang đồng bộ Google Sheets & Lịch...';
    syncText.textContent = 'Đang đồng bộ';
  } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    $('headerSub').textContent = pendingCount ? `Đang offline • ${pendingCount} khoản chờ 4G` : 'Đang offline (lưu cục bộ)';
    syncText.textContent = pendingCount ? `Chờ 4G (${pendingCount})` : 'Offline';
  } else if (pendingCount > 0) {
    $('headerSub').textContent = `Còn ${pendingCount} khoản chờ đẩy lên Google`;
    syncText.textContent = `Đẩy (${pendingCount})`;
  } else {
    const syncTime = state.cfg.lastSyncAt
      ? new Date(state.cfg.lastSyncAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
      : '';
    $('headerSub').textContent = syncTime ? `Đã đồng bộ Google lúc ${syncTime}` : 'Sẵn sàng đồng bộ Google';
    syncText.textContent = 'Đồng bộ';
  }
}

// ===== LOAD THUMBNAIL AN TOÀN (ưu tiên local IndexedDB → fallback Google Drive thumbnail) =====
function getEntryThumbUrl(entry) {
  if (state.photoPreviewCache.has(entry.id)) {
    return state.photoPreviewCache.get(entry.id);
  }
  if (entry.photoFileId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(entry.photoFileId)}&sz=w600`;
  }
  if (entry.photoUrl && entry.photoUrl.startsWith('data:')) {
    return entry.photoUrl;
  }
  return '';
}

async function hydrateLocalPhotos(entries) {
  for (const e of entries) {
    if (e.hasLocalPhoto && !state.photoPreviewCache.has(e.id)) {
      const p = await getPhotoLocal(e.id);
      if (p && p.dataUrl) {
        state.photoPreviewCache.set(e.id, p.dataUrl);
      }
    }
  }
}

function renderEntryCardHtml(entry) {
  const b = BUCKET_META[entry.bucket] || BUCKET_META.giadinh;
  const thumb = getEntryThumbUrl(entry);
  const needsPrice = entry.status === 'needs_price' || !entry.amount;
  const amountHtml = needsPrice
    ? `<span class="entry-amount pending">⏳ Điền giá</span>`
    : `<span class="entry-amount ${entry.type === 'thu' ? 'income' : 'expense'}">${entry.type === 'thu' ? '+' : '-'}${formatMoneyFull(entry.amount)}</span>`;

  const badges = [];
  badges.push(`<span class="badge">${b.icon} ${b.label}</span>`);
  badges.push(`<span class="badge">${entry.person === 'Vợ' ? '👩' : '👨'} ${esc(entry.person || 'Hiệp')}</span>`);
  if (entry.aiAuto) badges.push(`<span class="badge ai">✨ AI tự ghi</span>`);
  if (entry.syncState === 'pending') badges.push(`<span class="badge offline">⏳ Chờ 4G</span>`);

  return `
    <button type="button" class="entry-card ${needsPrice ? 'needs-price' : ''}" data-open-entry="${esc(entry.id)}">
      <div class="entry-thumb">
        ${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" />` : (entry.type === 'thu' ? '💰' : b.icon)}
      </div>
      <div class="entry-body">
        <div class="entry-top">
          <div class="entry-title">${esc(entry.title || 'Khoản ghi')}</div>
          ${amountHtml}
        </div>
        <div class="entry-meta">
          <span>🕐 ${esc(entry.time || '--:--')}</span>
          ${badges.join('')}
        </div>
        ${entry.locationName ? `<div class="entry-loc">📍 ${esc(entry.locationName)}</div>` : ''}
      </div>
    </button>
  `;
}

// ===== RENDER TAB 1: HÔM NAY =====
function renderTodayTab() {
  const today = getLocalDateTimeNow().dateStr;
  $('todayDateLabel').textContent = formatViDateLabel(today);

  const all = visibleEntries();
  const todayItems = all.filter((e) => e.date === today);

  // Thẻ nhắc ảnh chưa có giá (tất cả ngày để không bỏ sót)
  const pendingPriceItems = all.filter((e) => e.status === 'needs_price' || !e.amount);
  const banner = $('pendingPriceBanner');
  if (pendingPriceItems.length > 0) {
    banner.classList.remove('hidden');
    $('pendingPriceText').textContent = `⏳ Có ${pendingPriceItems.length} ảnh chụp chưa điền giá`;
    $('btnOpenFirstPending').onclick = () => openDetailModal(pendingPriceItems[0].id);
  } else {
    banner.classList.add('hidden');
  }

  // Lọc theo chip đang chọn
  const filtered = todayItems.filter((e) => {
    if (state.todayFilter === 'all') return true;
    if (state.todayFilter === 'Hiệp' || state.todayFilter === 'Vợ') return e.person === state.todayFilter;
    return e.bucket === state.todayFilter;
  });

  const income = filtered.filter((e) => e.type === 'thu').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const expense = filtered.filter((e) => e.type !== 'thu').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const net = income - expense;

  $('todayCountLabel').textContent = `${filtered.length} khoản`;
  $('todayIncomeVal').textContent = '+' + formatMoneyFull(income);
  $('todayExpenseVal').textContent = '-' + formatMoneyFull(expense);
  const netEl = $('todayNetVal');
  netEl.textContent = (net >= 0 ? '+' : '-') + formatMoneyFull(Math.abs(net));
  netEl.className = net >= 0 ? 'net-pos' : 'net-neg';

  const listEl = $('todayList');
  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="empty-box">
        <div class="empty-icon">📷</div>
        <div class="empty-title">Hôm nay chưa có khoản nào</div>
        <div class="empty-sub">Bấm nút <strong>📷 màu xanh</strong> to ở giữa bên dưới để chụp hóa đơn hoặc ghi nhanh trong 2 giây!</div>
      </div>
    `;
  } else {
    listEl.innerHTML = filtered.map(renderEntryCardHtml).join('');
  }
}

// ===== RENDER TAB 2: LỊCH THÁNG =====
function renderCalendarTab() {
  const y = state.calYear;
  const m = state.calMonth;
  $('calMonthTitle').textContent = `Tháng ${m + 1} / ${y}`;

  const all = visibleEntries();
  const byDate = new Map();
  for (const e of all) {
    if (!e.date) continue;
    const rec = byDate.get(e.date) || { inc: 0, exp: 0, count: 0 };
    if (e.type === 'thu') rec.inc += Number(e.amount) || 0;
    else rec.exp += Number(e.amount) || 0;
    rec.count += 1;
    byDate.set(e.date, rec);
  }

  const firstDay = new Date(y, m, 1);
  // T2 = 0 .. CN = 6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const today = getLocalDateTimeNow().dateStr;

  let html = '';
  for (let i = 0; i < startOffset; i++) {
    html += `<div class="cal-cell empty"></div>`;
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const info = byDate.get(ds);
    const cls = ['cal-cell'];
    if (ds === today) cls.push('today');
    if (ds === state.calSelectedDate) cls.push('selected');
    html += `
      <button type="button" class="${cls.join(' ')}" data-cal-date="${ds}">
        <span class="cal-day-num">${d}</span>
        ${info && info.inc > 0 ? `<span class="cal-val inc">+${formatMoneyCompact(info.inc)}</span>` : ''}
        ${info && info.exp > 0 ? `<span class="cal-val exp">-${formatMoneyCompact(info.exp)}</span>` : ''}
      </button>
    `;
  }
  $('calGrid').innerHTML = html;

  $('calSelectedTitle').textContent = formatViDateLabel(state.calSelectedDate);
  const dayItems = all.filter((e) => e.date === state.calSelectedDate);
  const dayListEl = $('calDayList');
  if (dayItems.length === 0) {
    dayListEl.innerHTML = `
      <div class="empty-box">
        <div class="empty-icon">📅</div>
        <div class="empty-title">Ngày này chưa có khoản thu chi</div>
        <div class="empty-sub">Bấm nút <strong>+ Ghi ngày này</strong> ở trên để thêm bổ sung nhé.</div>
      </div>
    `;
  } else {
    dayListEl.innerHTML = dayItems.map(renderEntryCardHtml).join('');
  }
}

// ===== RENDER TAB 3: THỐNG KÊ =====
function getStatsPeriodItems() {
  const now = new Date();
  const today = getLocalDateTimeNow().dateStr;
  const all = visibleEntries();

  if (state.statsPeriod === 'day') {
    return { label: formatViDateLabel(today), items: all.filter((e) => e.date === today) };
  }
  if (state.statsPeriod === 'week') {
    const dow = (now.getDay() + 6) % 7; // T2 = 0
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow);
    const pad = (n) => String(n).padStart(2, '0');
    const startStr = `${monday.getFullYear()}-${pad(monday.getMonth() + 1)}-${pad(monday.getDate())}`;
    return {
      label: `Tuần này (từ ${pad(monday.getDate())}/${pad(monday.getMonth() + 1)})`,
      items: all.filter((e) => e.date >= startStr && e.date <= today)
    };
  }
  const monthPrefix = today.slice(0, 7);
  return {
    label: `Tháng ${now.getMonth() + 1} / ${now.getFullYear()}`,
    items: all.filter((e) => (e.date || '').startsWith(monthPrefix))
  };
}

function renderBarRow(label, rightText, pct, fillClass = '') {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  return `
    <div class="bar-row">
      <div class="bar-head">
        <span>${label}</span>
        <span>${rightText}</span>
      </div>
      <div class="bar-track">
        <div class="bar-fill ${fillClass}" style="width:${clamped}%"></div>
      </div>
    </div>
  `;
}

function renderStatsTab() {
  const { label, items } = getStatsPeriodItems();
  $('statsRangeLabel').textContent = label;
  $('statsCountLabel').textContent = `${items.length} khoản`;

  const income = items.filter((e) => e.type === 'thu').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const expense = items.filter((e) => e.type !== 'thu').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const net = income - expense;

  $('statsIncomeVal').textContent = '+' + formatMoneyFull(income);
  $('statsExpenseVal').textContent = '-' + formatMoneyFull(expense);
  const netEl = $('statsNetVal');
  netEl.textContent = (net >= 0 ? '+' : '-') + formatMoneyFull(Math.abs(net));
  netEl.className = net >= 0 ? 'net-pos' : 'net-neg';

  // Thanh tiến độ Hạn mức & Mục tiêu tháng (luôn tính trên dữ liệu tháng hiện tại)
  const monthPrefix = getLocalDateTimeNow().dateStr.slice(0, 7);
  const monthItems = visibleEntries().filter((e) => (e.date || '').startsWith(monthPrefix));
  const famExpMonth = monthItems.filter((e) => e.type !== 'thu' && e.bucket === 'giadinh').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const jobIncMonth = monthItems.filter((e) => e.type === 'thu' && e.bucket === 'congviec').reduce((s, e) => s + (Number(e.amount) || 0), 0);

  const goalBars = [];
  if (state.cfg.familyBudget > 0) {
    const pct = (famExpMonth / state.cfg.familyBudget) * 100;
    const cls = pct >= 100 ? 'expense' : pct >= 80 ? 'warn' : 'income';
    goalBars.push(renderBarRow(
      `🏠 Chi Gia đình (${Math.round(pct)}%)`,
      `${formatMoneyCompact(famExpMonth)} / ${formatMoneyCompact(state.cfg.familyBudget)}`,
      pct,
      cls
    ));
  }
  if (state.cfg.jobTarget > 0) {
    const pct = (jobIncMonth / state.cfg.jobTarget) * 100;
    goalBars.push(renderBarRow(
      `💼 Thu Công việc (${Math.round(pct)}%)`,
      `${formatMoneyCompact(jobIncMonth)} / ${formatMoneyCompact(state.cfg.jobTarget)}`,
      pct,
      'income'
    ));
  }
  $('statsGoalCard').classList.toggle('hidden', goalBars.length === 0);
  $('statsGoalBars').innerHTML = goalBars.join('');

  // Chia theo 3 ngăn
  const totalVol = Math.max(1, income + expense);
  const bucketHtml = ['giadinh', 'congviec', 'canhan'].map((key) => {
    const m = BUCKET_META[key];
    const bInc = items.filter((e) => e.bucket === key && e.type === 'thu').reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const bExp = items.filter((e) => e.bucket === key && e.type !== 'thu').reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const parts = [];
    if (bInc > 0) parts.push(`+${formatMoneyCompact(bInc)}`);
    if (bExp > 0) parts.push(`-${formatMoneyCompact(bExp)}`);
    const right = parts.length ? parts.join(' | ') : '0đ';
    const pct = ((bInc + bExp) / totalVol) * 100;
    return renderBarRow(`${m.icon} ${m.label}`, right, pct, bInc > bExp ? 'income' : 'expense');
  }).join('');
  $('statsBucketBars').innerHTML = bucketHtml;

  // Hiệp vs Vợ (tổng chi)
  const hiepExp = items.filter((e) => e.type !== 'thu' && (e.person || 'Hiệp') === 'Hiệp').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const voExp = items.filter((e) => e.type !== 'thu' && e.person === 'Vợ').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const expBase = Math.max(1, hiepExp + voExp);
  $('statsPersonBars').innerHTML = [
    renderBarRow(`👨 Hiệp (${Math.round((hiepExp / expBase) * 100)}%)`, formatMoneyFull(hiepExp), (hiepExp / expBase) * 100, ''),
    renderBarRow(`👩 Vợ (${Math.round((voExp / expBase) * 100)}%)`, formatMoneyFull(voExp), (voExp / expBase) * 100, 'warn')
  ].join('');

  // Danh mục chi nhiều nhất
  const catMap = new Map();
  for (const e of items.filter((x) => x.type !== 'thu' && Number(x.amount) > 0)) {
    const cat = e.category || 'Khác';
    catMap.set(cat, (catMap.get(cat) || 0) + Number(e.amount));
  }
  const topCats = Array.from(catMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxCat = topCats.length ? topCats[0][1] : 1;
  $('statsCategoryBars').innerHTML = topCats.length
    ? topCats.map(([cat, val]) => renderBarRow(esc(cat), formatMoneyFull(val), (val / maxCat) * 100, 'expense')).join('')
    : '<div class="top-sub">Chưa có khoản chi nào trong kỳ này.</div>';
}

// ===== RENDER TAB 4: CÀI ĐẶT =====
function renderSettingsTab() {
  $('setPersonHiep').classList.toggle('selected', state.cfg.person !== 'Vợ');
  $('setPersonVo').classList.toggle('selected', state.cfg.person === 'Vợ');
  $('inputFamilyBudget').value = state.cfg.familyBudget ? formatMoneyCompact(state.cfg.familyBudget) : '';
  $('inputJobTarget').value = state.cfg.jobTarget ? formatMoneyCompact(state.cfg.jobTarget) : '';
  $('inputGasUrl').value = state.cfg.gasUrl || '';
  $('inputPinSetting').value = state.cfg.pin || '';
  applyTheme(state.cfg.theme);

  const pending = state.entries.filter((e) => e.syncState === 'pending' || e.syncState === 'pending_delete').length;
  const total = visibleEntries().length;
  $('syncStatusBox').innerHTML = `
    <strong>Tổng số khoản đã lưu:</strong> ${total} khoản<br/>
    <strong>Đang chờ đẩy lên Google:</strong> ${pending} khoản<br/>
    <strong>Chế độ:</strong> ${state.cfg.gasUrl && !state.cfg.demoMode ? '☁️ Đang nối Google Sheets + Drive + Calendar' : '📱 Lưu cục bộ trên máy (Chế độ dùng thử)'}
  `;
}

function renderAll() {
  updateTopBar();
  if (state.activeTab === 'today') renderTodayTab();
  else if (state.activeTab === 'calendar') renderCalendarTab();
  else if (state.activeTab === 'stats') renderStatsTab();
  else if (state.activeTab === 'settings') renderSettingsTab();
}

function switchTab(tab) {
  state.activeTab = tab;
  ['today', 'calendar', 'stats', 'settings'].forEach((t) => {
    $(`view-${t}`).classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  $('mainScroll').scrollTop = 0;
  renderAll();
}

// ===== ĐỒNG BỘ GOOGLE =====
async function runSync(silent = false) {
  if (state.syncing) return;
  if (!state.cfg.gasUrl || state.cfg.demoMode) {
    if (!silent) showToast('Đang ở chế độ lưu trên máy. Vào Cài đặt để nối Google nhé!');
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (!silent) showToast('Đang mất mạng — mọi khoản đã an toàn trên máy, có 4G tự đẩy!');
    updateTopBar();
    return;
  }

  state.syncing = true;
  updateTopBar();
  try {
    const todayStr = getLocalDateTimeNow().dateStr;
    const res = await syncAllWithServer({
      cfg: state.cfg,
      localEntries: state.entries,
      getPhotoLocal,
      putEntry,
      deleteEntryLocal,
      todayStr
    });

    if (res && res.ok) {
      // Hợp nhất bảo toàn mọi khoản người dùng vừa lưu trong lúc đang chờ mạng đồng bộ
      const mergedMap = new Map();
      for (const s of res.entries || []) {
        if (s && s.id) mergedMap.set(s.id, s);
      }
      for (const cur of state.entries || []) {
        if (cur.syncState === 'pending') {
          const hit = mergedMap.get(cur.id);
          if (!hit || (cur.updatedAt || 0) > (hit.updatedAt || 0)) {
            mergedMap.set(cur.id, cur);
          }
        } else if (cur.syncState === 'pending_delete') {
          mergedMap.delete(cur.id);
        }
      }
      state.entries = Array.from(mergedMap.values());
      for (const cachedId of Array.from(state.photoPreviewCache.keys())) {
        if (!mergedMap.has(cachedId)) state.photoPreviewCache.delete(cachedId);
      }
      await replaceAllEntries(state.entries);
      await hydrateLocalPhotos(state.entries);
      await pruneSyncedPhotos(state.entries, 60);

      if (res.settings) {
        if (res.settings.familyBudget != null) state.cfg.familyBudget = Number(res.settings.familyBudget) || 0;
        if (res.settings.jobTarget != null) state.cfg.jobTarget = Number(res.settings.jobTarget) || 0;
      }
      if (Array.isArray(res.todayJobs)) {
        state.todayJobs = res.todayJobs;
        await setMeta('todayJobs', state.todayJobs);
      }
      state.cfg.lastSyncAt = Date.now();
      await persistConfig();
      if (!silent) showToast('✅ Đã đồng bộ Google Sheets & Lịch!');
    }
  } catch (err) {
    if (!silent) showToast('⚠️ ' + (err.message || 'Chưa đồng bộ được, đã giữ trên máy'));
  } finally {
    state.syncing = false;
    renderAll();
  }
}

// ===== LUỒNG CHỤP ẢNH / GHI NHANH =====
function resetCaptureDraft(defaultDate = null) {
  const now = getLocalDateTimeNow();
  state.captureDraft = {
    id: makeUuid(),
    date: defaultDate || now.dateStr,
    time: now.timeStr,
    timestamp: now.timestamp,
    type: 'chi',
    amount: null,
    bucket: 'giadinh',
    category: 'Khác',
    title: '',
    locationName: '',
    lat: null,
    lng: null,
    photo: null,
    sourceHash: '',
    aiAuto: false,
    userPickedType: false,
    userPickedBucket: false
  };
}

function openCaptureSheet(defaultDate = null) {
  resetCaptureDraft(defaultDate);
  $('captureSheetTitle').textContent = 'Ghi thu chi mới';
  $('captureChooser').classList.remove('hidden');
  $('captureForm').classList.add('hidden');
  $('capturePhotoWrap').classList.add('hidden');
  $('captureAiPill').classList.add('hidden');
  $('capMetaEdit').classList.add('hidden');
  $('captureBackdrop').classList.remove('hidden');
}

function closeCaptureSheet() {
  stopVoiceInput();
  $('captureBackdrop').classList.add('hidden');
}

function showCaptureFormUI() {
  const d = state.captureDraft;
  $('captureChooser').classList.add('hidden');
  $('captureForm').classList.remove('hidden');

  if (d.photo && d.photo.dataUrl) {
    $('capturePhotoImg').src = d.photo.dataUrl;
    $('capturePhotoWrap').classList.remove('hidden');
  } else {
    $('capturePhotoWrap').classList.add('hidden');
  }

  $('capAmount').value = d.amount ? d.amount.toLocaleString('vi-VN') : '';
  $('capNote').value = d.title || '';
  $('capDate').value = d.date;
  $('capTime').value = d.time;
  $('capLocation').value = d.locationName || '';
  $('capCategory').value = d.category || '';

  updateCaptureTypeUI();
  updateCaptureBucketUI();
  updateCaptureMetaStrip();
  updateCaptureAmountHint();
}

function updateCaptureAmountHint() {
  const hint = $('capAmountHint');
  if (!hint) return;
  const rawAmt = $('capAmount').value.trim();
  const rawNote = $('capNote').value.trim();
  const parsedAmt = parseManualAmountInput(rawAmt);
  const parsedNote = rawNote ? parseQuickNote(rawNote) : null;

  if (rawAmt && parsedAmt) {
    const extra = !rawNote ? parseQuickNote(rawAmt) : null;
    const extraTitle = extra && extra.cleanText && !/^[\d.,\s+-]+$/.test(extra.cleanText) ? ` • ${extra.cleanText}` : '';
    hint.textContent = `= ${formatMoneyFull(parsedAmt)}${extraTitle}`;
    hint.classList.remove('hidden');
  } else if (!rawAmt && parsedNote && parsedNote.amount) {
    hint.textContent = `✨ Tự nhận: ${formatMoneyFull(parsedNote.amount)}`;
    hint.classList.remove('hidden');
  } else {
    hint.textContent = '';
    hint.classList.add('hidden');
  }
}

function updateCaptureTypeUI() {
  const isThu = state.captureDraft.type === 'thu';
  $('btnTypeChi').className = 'type-btn' + (!isThu ? ' active-chi' : '');
  $('btnTypeThu').className = 'type-btn' + (isThu ? ' active-thu' : '');
  renderJobSuggestionsInCapture();
}

function updateCaptureBucketUI() {
  document.querySelectorAll('#capBucketGrid .bucket-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.bucket === state.captureDraft.bucket);
  });
  renderJobSuggestionsInCapture();
}

function renderJobSuggestionsInCapture() {
  const wrap = $('capJobsWrap');
  const d = state.captureDraft;
  if (!d || d.type !== 'thu' || d.bucket !== 'congviec' || !state.todayJobs.length) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  $('capJobsChips').innerHTML = state.todayJobs
    .map((j) => `<button type="button" class="job-chip" data-pick-job="${esc(j.title)}">📅 ${esc(j.title)}</button>`)
    .join('');
}

function updateCaptureMetaStrip() {
  const d = state.captureDraft;
  const loc = d.locationName || (d.lat != null ? `${d.lat.toFixed(4)}, ${d.lng.toFixed(4)}` : 'Chưa có địa điểm');
  $('capMetaText').textContent = `🕐 ${d.time} (${d.date.slice(5).split('-').reverse().join('/')}) • 📍 ${loc}`;
}

async function fillGpsAndLocationForDraft(draft, exif) {
  let lat = exif && exif.lat != null ? exif.lat : null;
  let lng = exif && exif.lng != null ? exif.lng : null;

  if (lat == null || lng == null) {
    const pos = await getCurrentPositionSafe(4000);
    if (pos) {
      lat = pos.lat;
      lng = pos.lng;
    }
  }
  if (lat != null && lng != null) {
    draft.lat = lat;
    draft.lng = lng;
    const addr = await reverseGeocode(lat, lng, state.geoCache);
    if (addr) {
      draft.locationName = addr;
      await setMeta('geoCache', state.geoCache);
    }
  }
  if (state.captureDraft && state.captureDraft.id === draft.id) {
    $('capLocation').value = draft.locationName || '';
    updateCaptureMetaStrip();
  }
}

async function handleSinglePhotoFile(file) {
  const draft = state.captureDraft;
  showCaptureFormUI();
  $('captureAiPill').textContent = '📷 Đang nén ảnh & đọc giờ/GPS gốc...';
  $('captureAiPill').classList.remove('hidden');

  try {
    const processed = await processSelectedImage(file, 1400, 0.82);
    draft.photo = processed;
    draft.sourceHash = processed.sourceHash;

    // Ưu tiên ngày giờ chụp gốc từ EXIF nếu chọn ảnh cũ trong Thư viện
    if (processed.exif && processed.exif.dateStr) {
      draft.date = processed.exif.dateStr;
      draft.time = processed.exif.timeStr || draft.time;
      draft.timestamp = processed.exif.timestamp || draft.timestamp;
    }

    showCaptureFormUI();
    fillGpsAndLocationForDraft(draft, processed.exif);

    // Gọi AI đọc hóa đơn / chuyển khoản nếu đang online và đã nối Google
    if (state.cfg.gasUrl && !state.cfg.demoMode && navigator.onLine !== false) {
      $('captureAiPill').textContent = '✨ AI đang đọc số tiền & quán...';
      $('captureAiPill').classList.remove('hidden');
      try {
        const ai = await parseImageRemote(state.cfg, {
          base64: processed.base64,
          mimeType: processed.mimeType,
          note: $('capNote').value
        });
        if (ai && ai.parsed && state.captureDraft && state.captureDraft.id === draft.id) {
          const p = ai.parsed;
          if (p.amount && !parseManualAmountInput($('capAmount').value)) {
            draft.amount = Number(p.amount);
            $('capAmount').value = draft.amount.toLocaleString('vi-VN');
          }
          if (p.title && !$('capNote').value.trim()) {
            draft.title = p.title;
            $('capNote').value = p.title;
          }
          if ((p.type === 'thu' || p.type === 'chi') && !draft.userPickedType) {
            draft.type = p.type;
            updateCaptureTypeUI();
          }
          if (p.bucket && BUCKET_META[p.bucket] && !draft.userPickedBucket) {
            draft.bucket = p.bucket;
            updateCaptureBucketUI();
          }
          if (p.category) {
            draft.category = p.category;
            $('capCategory').value = p.category;
          }
          if (p.dateFromImage && !processed.exif.dateStr) {
            draft.date = p.dateFromImage;
            $('capDate').value = draft.date;
          }
          if (p.timeFromImage && !processed.exif.timeStr) {
            draft.time = p.timeFromImage;
            $('capTime').value = draft.time;
          }
          updateCaptureMetaStrip();
          updateCaptureAmountHint();
          $('captureAiPill').textContent = p.amount
            ? `✨ AI đọc xong: ${formatMoneyFull(p.amount)} — bấm Lưu là xong!`
            : '📷 Ảnh không thấy giá — gõ nhanh số tiền hoặc bấm Lưu để điền sau';
        } else {
          $('captureAiPill').classList.add('hidden');
        }
      } catch (_) {
        $('captureAiPill').textContent = '📱 Mạng yếu — bấm Lưu ngay, có 4G AI sẽ đọc bù!';
      }
    } else {
      $('captureAiPill').textContent = '📷 Đã lưu ảnh nét rõ — gõ nhanh số tiền (vd: 85k) rồi bấm Lưu';
    }
  } catch (err) {
    $('captureAiPill').classList.add('hidden');
    showToast('Không đọc được ảnh này, thử chụp lại nhé!');
  }
}

async function handleBatchPhotoFiles(files) {
  closeCaptureSheet();
  state.batchItems = [];
  $('batchTitle').textContent = `Đang đọc ${files.length} ảnh...`;
  $('batchList').innerHTML = '<div class="hint-box">⏳ Đang nén gọn ảnh và đọc giờ chụp / GPS gốc...</div>';
  $('batchBackdrop').classList.remove('hidden');

  const now = getLocalDateTimeNow();
  for (let i = 0; i < files.length; i++) {
    $('batchTitle').textContent = `Đang xử lý ảnh ${i + 1}/${files.length}...`;
    try {
      const processed = await processSelectedImage(files[i], 1400, 0.82);
      const item = {
        id: makeUuid(),
        photo: processed,
        sourceHash: processed.sourceHash,
        date: (processed.exif && processed.exif.dateStr) || now.dateStr,
        time: (processed.exif && processed.exif.timeStr) || now.timeStr,
        timestamp: (processed.exif && processed.exif.timestamp) || now.timestamp,
        lat: processed.exif ? processed.exif.lat : null,
        lng: processed.exif ? processed.exif.lng : null,
        locationName: '',
        type: 'chi',
        amount: null,
        title: '',
        bucket: 'giadinh',
        category: 'Khác'
      };
      if (item.lat != null && item.lng != null) {
        item.locationName = await reverseGeocode(item.lat, item.lng, state.geoCache);
      }
      if (state.cfg.gasUrl && !state.cfg.demoMode && navigator.onLine !== false) {
        try {
          const ai = await parseImageRemote(state.cfg, { base64: processed.base64, mimeType: processed.mimeType });
          if (ai && ai.parsed) {
            if (ai.parsed.amount) item.amount = Number(ai.parsed.amount);
            if (ai.parsed.title) item.title = ai.parsed.title;
            if (ai.parsed.type === 'thu' || ai.parsed.type === 'chi') item.type = ai.parsed.type;
            if (ai.parsed.bucket && BUCKET_META[ai.parsed.bucket]) item.bucket = ai.parsed.bucket;
            if (ai.parsed.category) item.category = ai.parsed.category;
          }
        } catch (_) { /* lưu sau */ }
      }
      state.batchItems.push(item);
      renderBatchList();
    } catch (_) { /* bỏ ảnh lỗi */ }
  }
  $('batchTitle').textContent = `Đã sẵn sàng ${state.batchItems.length} ảnh`;
  await setMeta('geoCache', state.geoCache);
}

function renderBatchList() {
  $('batchList').innerHTML = state.batchItems.map((it, idx) => `
    <div class="batch-item">
      <img src="${esc(it.photo.dataUrl)}" class="batch-thumb" alt="" />
      <div class="batch-fields">
        <div class="batch-row">
          <input type="text" enterkeyhint="done" class="input-sm" data-batch-amount="${idx}" value="${it.amount ? it.amount.toLocaleString('vi-VN') : ''}" placeholder="Số tiền (vd 85k)" />
          <select class="input-sm" data-batch-bucket="${idx}">
            <option value="giadinh" ${it.bucket === 'giadinh' ? 'selected' : ''}>🏠 Gia đình</option>
            <option value="congviec" ${it.bucket === 'congviec' ? 'selected' : ''}>💼 Công việc</option>
            <option value="canhan" ${it.bucket === 'canhan' ? 'selected' : ''}>👤 Cá nhân</option>
          </select>
        </div>
        <input type="text" class="input-sm" data-batch-title="${idx}" value="${esc(it.title)}" placeholder="Nội dung (vd: ăn trưa, xăng...)" />
        <div class="top-sub">🕐 ${esc(it.date)} ${esc(it.time)}${it.locationName ? ' • 📍 ' + esc(it.locationName) : ''}</div>
      </div>
    </div>
  `).join('');
  $('btnSaveBatchAll').textContent = `✅ Lưu tất cả (${state.batchItems.length} khoản)`;
}

async function saveBatchAll() {
  if (!state.batchItems.length) return;
  const btn = $('btnSaveBatchAll');
  btn.disabled = true;
  try {
    const savedEntries = [];
    for (let i = 0; i < state.batchItems.length; i++) {
      const it = state.batchItems[i];
      const amtEl = document.querySelector(`[data-batch-amount="${i}"]`);
      const titleEl = document.querySelector(`[data-batch-title="${i}"]`);
      const bucketEl = document.querySelector(`[data-batch-bucket="${i}"]`);

      const noteVal = titleEl ? titleEl.value.trim() : it.title;
      const parsedNote = parseQuickNote(noteVal);
      const amount = parseManualAmountInput(amtEl ? amtEl.value : '') || parsedNote.amount || it.amount || 0;

      const entry = {
        id: it.id,
        date: it.date,
        time: it.time,
        timestamp: it.timestamp,
        type: it.type || parsedNote.type || 'chi',
        amount,
        bucket: (bucketEl && bucketEl.value) || it.bucket || 'giadinh',
        category: it.category || parsedNote.category || 'Khác',
        title: parsedNote.title || noteVal || (amount ? 'Hóa đơn ảnh' : 'Ảnh chưa điền giá'),
        note: noteVal,
        person: state.cfg.person || 'Hiệp',
        locationName: it.locationName || '',
        lat: it.lat,
        lng: it.lng,
        photoFileId: '',
        photoUrl: '',
        hasLocalPhoto: true,
        source: 'app',
        sourceHash: it.sourceHash,
        aiAuto: false,
        status: amount > 0 ? 'done' : 'needs_price',
        updatedAt: Date.now(),
        syncState: (state.cfg.gasUrl && !state.cfg.demoMode) ? 'pending' : 'synced',
        deleted: false
      };

      await savePhotoLocal(entry.id, it.photo);
      state.photoPreviewCache.set(entry.id, it.photo.dataUrl);
      savedEntries.push(entry);
      state.entries.unshift(entry);
    }
    await putEntriesBatch(savedEntries);
    $('batchBackdrop').classList.add('hidden');
    showToast(`✅ Đã lưu ${savedEntries.length} khoản!`);
    renderAll();
    runSync(true);
  } catch (err) {
    showToast('⚠️ Chưa lưu được: ' + (err && err.message ? err.message : 'Lỗi bộ nhớ trình duyệt'));
  } finally {
    btn.disabled = false;
  }
}

async function saveSingleCapture() {
  const d = state.captureDraft;
  if (!d) return;

  const btn = $('btnSaveCapture');
  if (btn.disabled) return;

  const rawAmt = $('capAmount').value.trim();
  const rawNote = $('capNote').value.trim();
  const parsedNote = parseQuickNote(rawNote);
  const parsedFromAmt = !rawNote && rawAmt ? parseQuickNote(rawAmt) : null;
  let amount = parseManualAmountInput(rawAmt);
  if (!amount && parsedNote.amount) amount = parsedNote.amount;

  // Nếu người dùng gõ luôn cả ghi chú vào ô Số tiền (vd: "cơm tấm 85k" hoặc "gửi xe 5k")
  const inferredNoteText = rawNote || (parsedFromAmt && parsedFromAmt.cleanText && !/^[\d.,\s+-]+$/.test(parsedFromAmt.cleanText) ? rawAmt : '');
  const activeParsed = rawNote ? parsedNote : (parsedFromAmt || parsedNote);

  // Tự áp dụng Thu/Chi & Ngăn nếu người dùng chưa bấm đổi tay (kể cả khi bấm Lưu/Enter ngay không qua blur)
  let finalType = d.type;
  if (!d.userPickedType && activeParsed.type === 'thu' && inferredNoteText && /^\s*\+|khách|khach|nhận|nhan|thu |cọc|coc|lương|luong|thưởng|thuong/i.test(inferredNoteText)) {
    finalType = 'thu';
  }
  let finalBucket = d.bucket || 'giadinh';
  if (!d.userPickedBucket) {
    if (finalType === 'thu' && finalBucket === 'giadinh') finalBucket = 'congviec';
    else if (activeParsed.bucket && activeParsed.bucket !== 'giadinh') finalBucket = activeParsed.bucket;
  }

  // Nếu không có ảnh AND không có tiền AND không có ghi chú thì nhắc nhẹ
  if (!d.photo && !amount && !inferredNoteText) {
    showToast('Nhập số tiền hoặc ghi chú ngắn rồi bấm Lưu nhé!');
    $('capAmount').focus();
    return;
  }

  btn.disabled = true;
  try {
    const entryDate = $('capDate').value || d.date;
    const entry = {
      id: d.id,
      date: entryDate,
      time: $('capTime').value || d.time,
      timestamp: d.timestamp || Date.now(),
      type: finalType,
      amount: amount || 0,
      bucket: finalBucket,
      category: $('capCategory').value.trim() || activeParsed.category || (finalType === 'thu' ? 'Thu nhập Job' : 'Khác'),
      title: inferredNoteText
        ? (activeParsed.title || inferredNoteText)
        : (d.title || (amount ? (finalType === 'thu' ? 'Thu nhập' : 'Chi tiêu') : 'Ảnh chưa điền giá')),
      note: inferredNoteText,
      person: state.cfg.person || 'Hiệp',
      locationName: $('capLocation').value.trim() || d.locationName || '',
      lat: d.lat,
      lng: d.lng,
      photoFileId: '',
      photoUrl: '',
      hasLocalPhoto: !!d.photo,
      source: 'app',
      sourceHash: d.sourceHash || '',
      aiAuto: false,
      status: amount > 0 ? 'done' : 'needs_price',
      updatedAt: Date.now(),
      syncState: (state.cfg.gasUrl && !state.cfg.demoMode) ? 'pending' : 'synced',
      deleted: false
    };

    if (d.photo) {
      await savePhotoLocal(entry.id, d.photo);
      state.photoPreviewCache.set(entry.id, d.photo.dataUrl);
    }

    await putEntry(entry);
    state.entries.unshift(entry);

    // Đảm bảo khoản vừa lưu luôn nhìn thấy ngay nếu đang bật bộ lọc chip ở tab Hôm nay
    const today = getLocalDateTimeNow().dateStr;
    if (state.activeTab === 'today' && entry.date === today && state.todayFilter !== 'all') {
      const hiddenByFilter = (state.todayFilter === 'Hiệp' || state.todayFilter === 'Vợ')
        ? entry.person !== state.todayFilter
        : entry.bucket !== state.todayFilter;
      if (hiddenByFilter) {
        state.todayFilter = 'all';
        document.querySelectorAll('#todayFilterRow .chip').forEach((c) => {
          c.classList.toggle('active', c.dataset.filter === 'all');
        });
      }
    }
    if (entry.date && entry.date !== today) {
      state.calSelectedDate = entry.date;
      const [cy, cm] = entry.date.split('-').map(Number);
      if (cy && cm) {
        state.calYear = cy;
        state.calMonth = cm - 1;
      }
    }

    closeCaptureSheet();
    const shortDate = entry.date && entry.date !== today
      ? ` vào ngày ${entry.date.slice(5).split('-').reverse().join('/')} (xem ở tab Lịch)`
      : '';
    showToast(
      entry.status === 'needs_price'
        ? `✅ Đã lưu ảnh${shortDate} (chờ điền giá sau)!`
        : `✅ Đã lưu ${formatMoneyFull(entry.amount)}${shortDate}!`
    );
    renderAll();
    runSync(true);
  } catch (err) {
    showToast('⚠️ Chưa lưu được: ' + (err && err.message ? err.message : 'Lỗi bộ nhớ trình duyệt'));
  } finally {
    btn.disabled = false;
  }
}

// ===== NHẬN DIỆN GIỌNG NÓI TIẾNG VIỆT =====
function stopVoiceInput() {
  if (state.speechRec) {
    try { state.speechRec.stop(); } catch (_) {}
    state.speechRec = null;
  }
  $('btnVoiceMic').classList.remove('listening');
}

function toggleVoiceInput() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showToast('Bấm nút micro 🎙 ngay trên bàn phím iPhone để nói tiếng Việt nhé!');
    $('capNote').focus();
    return;
  }
  if (state.speechRec) {
    stopVoiceInput();
    return;
  }
  const rec = new SpeechRecognition();
  rec.lang = 'vi-VN';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  state.speechRec = rec;
  $('btnVoiceMic').classList.add('listening');
  showToast('🎙 Đang nghe... hãy nói (vd: "cơm tấm 85 ngàn")');

  rec.onresult = (ev) => {
    const transcript = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : '';
    if (transcript) {
      $('capNote').value = transcript;
      applyQuickNoteToCaptureForm(transcript);
      showToast(`🎙 Đã nghe: "${transcript}"`);
    }
  };
  rec.onerror = () => showToast('Không nghe rõ — thử bấm micro trên bàn phím iPhone nhé!');
  rec.onend = () => stopVoiceInput();
  try { rec.start(); } catch (_) { stopVoiceInput(); }
}

function applyQuickNoteToCaptureForm(text) {
  if (!state.captureDraft) return;
  const p = parseQuickNote(text);
  if (p.amount && !parseManualAmountInput($('capAmount').value)) {
    $('capAmount').value = p.amount.toLocaleString('vi-VN');
  }
  if (!state.captureDraft.userPickedType && p.type === 'thu' && /^\s*\+|khách|khach|nhận|nhan|thu |cọc|coc/i.test(text)) {
    state.captureDraft.type = 'thu';
    updateCaptureTypeUI();
  }
  if (!state.captureDraft.userPickedBucket && p.bucket && p.bucket !== 'giadinh') {
    state.captureDraft.bucket = p.bucket;
    updateCaptureBucketUI();
  }
  if (p.category && p.category !== 'Khác') {
    state.captureDraft.category = p.category;
    $('capCategory').value = p.category;
  }
  updateCaptureAmountHint();
}

// ===== CHI TIẾT / SỬA / XÓA =====
function openDetailModal(entryId) {
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) return;
  state.detailEntryId = entryId;

  const thumb = getEntryThumbUrl(entry);
  const imgEl = $('detPhoto');
  if (thumb) {
    imgEl.src = thumb;
    imgEl.classList.remove('hidden');
  } else {
    imgEl.classList.add('hidden');
  }

  const driveLink = $('detDriveLink');
  if (entry.photoUrl && entry.photoUrl.startsWith('http')) {
    driveLink.href = entry.photoUrl;
    driveLink.classList.remove('hidden');
  } else {
    driveLink.classList.add('hidden');
  }

  $('detAmount').value = entry.amount ? Number(entry.amount).toLocaleString('vi-VN') : '';
  $('detTitle').value = entry.title || '';
  $('detDate').value = entry.date || getLocalDateTimeNow().dateStr;
  $('detTime').value = entry.time || '12:00';
  $('detLocation').value = entry.locationName || '';
  $('detCategory').value = entry.category || '';

  setDetailType(entry.type || 'chi');
  setDetailBucket(entry.bucket || 'giadinh');

  const sourceLabel = entry.source === 'auto_screenshot'
    ? 'Tự động quét Chụp màn hình'
    : entry.source === 'shortcut'
      ? 'Chia sẻ 1 chạm từ iPhone'
      : 'Nhập trực tiếp trong App';
  $('detInfoText').innerHTML = `
    Người ghi: <strong>${esc(entry.person || 'Hiệp')}</strong> • Nguồn: ${esc(sourceLabel)}<br/>
    Trạng thái: ${entry.syncState === 'pending' ? '⏳ Đang chờ đồng bộ lên Google' : '✅ Đã lưu an toàn'}
  `;

  $('detailBackdrop').classList.remove('hidden');
  if (!entry.amount) {
    setTimeout(() => $('detAmount').focus(), 200);
  }
}

function setDetailType(type) {
  $('detTypeChi').dataset.selected = type === 'chi' ? '1' : '0';
  $('detTypeThu').dataset.selected = type === 'thu' ? '1' : '0';
  $('detTypeChi').className = 'type-btn' + (type === 'chi' ? ' active-chi' : '');
  $('detTypeThu').className = 'type-btn' + (type === 'thu' ? ' active-thu' : '');
}

function setDetailBucket(bucket) {
  document.querySelectorAll('#detBucketGrid .bucket-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.detBucket === bucket);
  });
}

async function saveDetailChanges() {
  const entry = state.entries.find((e) => e.id === state.detailEntryId);
  if (!entry) return;

  const btn = $('btnUpdateDetail');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const amount = parseManualAmountInput($('detAmount').value) || 0;
    const type = $('detTypeThu').dataset.selected === '1' ? 'thu' : 'chi';
    const activeBucketBtn = document.querySelector('#detBucketGrid .bucket-btn.active');
    const bucket = activeBucketBtn ? activeBucketBtn.dataset.detBucket : entry.bucket;

    const updated = {
      ...entry,
      type,
      amount,
      bucket,
      title: $('detTitle').value.trim() || entry.title,
      date: $('detDate').value || entry.date,
      time: $('detTime').value || entry.time,
      locationName: $('detLocation').value.trim(),
      category: $('detCategory').value.trim() || 'Khác',
      status: amount > 0 ? 'done' : 'needs_price',
      updatedAt: Date.now(),
      syncState: (state.cfg.gasUrl && !state.cfg.demoMode) ? 'pending' : 'synced'
    };

    await putEntry(updated);
    const idx = state.entries.findIndex((e) => e.id === entry.id);
    if (idx >= 0) state.entries[idx] = updated;

    $('detailBackdrop').classList.add('hidden');
    showToast('✅ Đã lưu thay đổi & cập nhật Lịch!');
    renderAll();
    runSync(true);
  } catch (err) {
    showToast('⚠️ Chưa lưu được: ' + (err && err.message ? err.message : 'Lỗi bộ nhớ trình duyệt'));
  } finally {
    btn.disabled = false;
  }
}

async function deleteDetailEntry() {
  const entry = state.entries.find((e) => e.id === state.detailEntryId);
  if (!entry) return;
  if (!confirm(`Xóa khoản "${entry.title}" (${formatMoneyFull(entry.amount)})?`)) return;

  if (state.cfg.gasUrl && !state.cfg.demoMode && entry.syncState === 'synced') {
    const marked = { ...entry, deleted: true, syncState: 'pending_delete', updatedAt: Date.now() };
    await putEntry(marked);
    const idx = state.entries.findIndex((e) => e.id === entry.id);
    if (idx >= 0) state.entries[idx] = marked;
  } else {
    await deleteEntryLocal(entry.id);
    await deletePhotoLocal(entry.id);
    state.entries = state.entries.filter((e) => e.id !== entry.id);
  }
  state.photoPreviewCache.delete(entry.id);
  $('detailBackdrop').classList.add('hidden');
  showToast('🗑 Đã xóa khoản ghi!');
  renderAll();
  runSync(true);
}

// ===== XUẤT EXCEL (CSV UTF-8 BOM CHO MAC) =====
function exportCsvFile() {
  const rows = visibleEntries();
  if (!rows.length) {
    showToast('Chưa có dữ liệu để xuất Excel!');
    return;
  }
  const headers = ['Ngày', 'Giờ', 'Loại', 'Số tiền (VND)', 'Ngăn', 'Danh mục', 'Nội dung', 'Người ghi', 'Địa điểm', 'Link ảnh Drive', 'Nguồn'];
  const csvEscape = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = [headers.map(csvEscape).join(',')];
  for (const e of rows) {
    const b = BUCKET_META[e.bucket] ? BUCKET_META[e.bucket].label : e.bucket;
    lines.push([
      e.date, e.time, e.type === 'thu' ? 'Thu' : 'Chi', e.amount || 0,
      b, e.category || '', e.title || '', e.person || '',
      e.locationName || '', e.photoUrl || '', e.source || 'app'
    ].map(csvEscape).join(','));
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `SoThuChi_${getLocalDateTimeNow().dateStr}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast(`📥 Đã tải file Excel (${rows.length} khoản)!`);
}

// ===== MÀN HÌNH KHÓA / CÀI LẦN ĐẦU =====
function showGate(isRelock = false) {
  $('gateOverlay').classList.remove('hidden');
  $('gateError').classList.add('hidden');
  $('gateGasUrl').value = state.cfg.gasUrl || '';
  $('gatePin').value = '';

  const selectGatePerson = (p) => {
    $('gatePersonHiep').classList.toggle('selected', p !== 'Vợ');
    $('gatePersonVo').classList.toggle('selected', p === 'Vợ');
  };
  selectGatePerson(state.cfg.person || 'Hiệp');

  // Nếu mở từ Link mời (?setup=... [&who=Hiep|Vo]) hoặc khóa lại thì ẩn ô URL cho gọn
  const params = new URLSearchParams(window.location.search);
  const setupParam = params.get('setup');
  const whoParam = String(params.get('who') || '').trim().toLowerCase();
  if (setupParam) {
    try {
      const decodedUrl = decodeURIComponent(atob(setupParam));
      $('gateGasUrl').value = decodedUrl;
      $('gateUrlGroup').classList.add('hidden');
      const targetPerson = (whoParam === 'hiep' || whoParam === 'hiệp') ? 'Hiệp' : 'Vợ';
      selectGatePerson(targetPerson);
      $('gateSubtitle').textContent = 'Đã tự điền link kết nối Google! Chỉ cần gõ Mã PIN gia đình là vào luôn';
    } catch (_) {}
  } else if (isRelock && state.cfg.gasUrl) {
    $('gateUrlGroup').classList.add('hidden');
    $('gateSubtitle').textContent = 'Nhập lại Mã PIN gia đình để mở khóa';
  } else {
    $('gateUrlGroup').classList.remove('hidden');
  }
}

async function handleGateLogin() {
  const errEl = $('gateError');
  errEl.classList.add('hidden');

  const gasUrl = $('gateGasUrl').value.trim();
  const pin = $('gatePin').value.trim();
  const person = $('gatePersonVo').classList.contains('selected') ? 'Vợ' : 'Hiệp';

  if (!gasUrl) {
    errEl.textContent = 'Hãy dán Link Google Apps Script (hoặc bấm "Dùng thử ngay trên máy" ở dưới).';
    errEl.classList.remove('hidden');
    return;
  }
  if (!pin) {
    errEl.textContent = 'Hãy nhập Mã PIN gia đình nhé!';
    errEl.classList.remove('hidden');
    return;
  }

  $('btnGateLogin').disabled = true;
  $('btnGateLogin').textContent = '⏳ Đang kiểm tra Mã PIN...';
  try {
    await pingServer(gasUrl, pin);
    state.cfg.gasUrl = gasUrl;
    state.cfg.pin = pin;
    state.cfg.person = person;
    state.cfg.demoMode = false;
    state.cfg.unlocked = true;
    $('gateOverlay').classList.add('hidden');
    // Dọn query ?setup= khỏi thanh địa chỉ
    if (window.location.search) {
      try { window.history.replaceState({}, '', window.location.pathname); } catch (_) {}
    }
    showToast(`🎉 Chào mừng ${person}! Đang đồng bộ sổ...`);
    renderAll();
    try { await persistConfig(); } catch (_) {}
    await runSync(true);
  } catch (err) {
    errEl.textContent = err.message || 'Mã PIN chưa đúng hoặc chưa nối được Google.';
    errEl.classList.remove('hidden');
  } finally {
    $('btnGateLogin').disabled = false;
    $('btnGateLogin').textContent = '🔓 Mở Sổ Thu Chi';
  }
}

async function handleGateDemo() {
  const person = $('gatePersonVo').classList.contains('selected') ? 'Vợ' : 'Hiệp';
  state.cfg.person = person;
  state.cfg.demoMode = true;
  state.cfg.unlocked = true;
  // Ẩn màn hình khóa & vào app ngay lập tức (không bao giờ kẹt vì IndexedDB trên Zalo/iOS WebView)
  $('gateOverlay').classList.add('hidden');
  renderAll();
  showToast(`✨ Đang dùng chế độ lưu trên máy (${person})`);
  try { await persistConfig(); } catch (_) {}
}

// ===== GẮN SỰ KIỆN =====
function bindEvents() {
  // Gate events
  $('gatePersonHiep').onclick = () => {
    $('gatePersonHiep').classList.add('selected');
    $('gatePersonVo').classList.remove('selected');
  };
  $('gatePersonVo').onclick = () => {
    $('gatePersonVo').classList.add('selected');
    $('gatePersonHiep').classList.remove('selected');
  };
  $('btnGateLogin').onclick = handleGateLogin;
  $('btnGateDemo').onclick = handleGateDemo;
  $('gatePin').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleGateLogin();
  });

  // Top bar
  $('btnQuickPerson').onclick = async () => {
    state.cfg.person = state.cfg.person === 'Vợ' ? 'Hiệp' : 'Vợ';
    await persistConfig();
    showToast(`Đã đổi người ghi sang: ${state.cfg.person}`);
    renderAll();
  };
  $('btnSyncNow').onclick = () => runSync(false);

  // Bottom nav
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });
  $('btnOpenCapture').onclick = () => openCaptureSheet();

  // Today filters
  $('todayFilterRow').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    state.todayFilter = btn.dataset.filter;
    document.querySelectorAll('#todayFilterRow .chip').forEach((c) => c.classList.toggle('active', c === btn));
    renderTodayTab();
  });

  // Delegate mở chi tiết từ cả Today và Calendar
  $('mainScroll').addEventListener('click', (e) => {
    const card = e.target.closest('[data-open-entry]');
    if (card) {
      openDetailModal(card.dataset.openEntry);
      return;
    }
    const calCell = e.target.closest('[data-cal-date]');
    if (calCell) {
      state.calSelectedDate = calCell.dataset.calDate;
      renderCalendarTab();
    }
  });

  // Calendar nav
  $('btnCalPrev').onclick = () => {
    state.calMonth -= 1;
    if (state.calMonth < 0) { state.calMonth = 11; state.calYear -= 1; }
    renderCalendarTab();
  };
  $('btnCalNext').onclick = () => {
    state.calMonth += 1;
    if (state.calMonth > 11) { state.calMonth = 0; state.calYear += 1; }
    renderCalendarTab();
  };
  $('btnAddForSelectedDate').onclick = () => openCaptureSheet(state.calSelectedDate);

  // Stats period
  $('statsPeriodControl').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-period]');
    if (!btn) return;
    state.statsPeriod = btn.dataset.period;
    document.querySelectorAll('#statsPeriodControl .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderStatsTab();
  });
  $('btnExportCsv').onclick = exportCsvFile;

  // Settings
  $('setPersonHiep').onclick = async () => {
    state.cfg.person = 'Hiệp';
    await persistConfig();
    renderAll();
    showToast('Đã chọn người ghi: 👨 Hiệp');
  };
  $('setPersonVo').onclick = async () => {
    state.cfg.person = 'Vợ';
    await persistConfig();
    renderAll();
    showToast('Đã chọn người ghi: 👩 Vợ');
  };
  $('btnToggleDark').onclick = async () => {
    state.cfg.theme = state.cfg.theme === 'dark' ? 'light' : 'dark';
    applyTheme(state.cfg.theme);
    await persistConfig();
  };
  $('btnSaveGoals').onclick = async () => {
    state.cfg.familyBudget = parseManualAmountInput($('inputFamilyBudget').value) || 0;
    state.cfg.jobTarget = parseManualAmountInput($('inputJobTarget').value) || 0;
    await persistConfig();
    try {
      await saveSettingsRemote(state.cfg, {
        familyBudget: state.cfg.familyBudget,
        jobTarget: state.cfg.jobTarget
      });
    } catch (_) {}
    showToast('✅ Đã lưu hạn mức & mục tiêu!');
    renderSettingsTab();
  };
  $('btnSaveConnection').onclick = async () => {
    const gasUrl = $('inputGasUrl').value.trim();
    const pin = $('inputPinSetting').value.trim();
    if (!gasUrl || !pin) {
      showToast('Hãy điền đủ Link Google Apps Script và Mã PIN nhé!');
      return;
    }
    try {
      await pingServer(gasUrl, pin);
      state.cfg.gasUrl = gasUrl;
      state.cfg.pin = pin;
      state.cfg.demoMode = false;
      await persistConfig();
      showToast('✅ Kết nối Google thành công! Đang đồng bộ...');
      await runSync(true);
    } catch (err) {
      showToast('⚠️ ' + (err.message || 'Chưa kết nối được Google'));
    }
  };
  $('btnCopyWifeLink').onclick = async () => {
    if (!state.cfg.gasUrl) {
      showToast('Hãy kết nối Link Google ở trên trước rồi copy gửi cho Vợ nhé!');
      return;
    }
    const base = window.location.origin + window.location.pathname;
    const invite = `${base}?setup=${encodeURIComponent(btoa(encodeURIComponent(state.cfg.gasUrl)))}`;
    try {
      await navigator.clipboard.writeText(invite);
      showToast('📲 Đã copy link cài nhanh — dán gửi Zalo/iMessage cho Vợ nhé!');
    } catch (_) {
      prompt('Copy đường link dưới đây gửi cho Vợ:', invite);
    }
  };
  $('btnLockApp').onclick = async () => {
    state.cfg.unlocked = false;
    await persistConfig();
    showGate(true);
  };

  // Capture sheet
  $('btnCloseCapture').onclick = closeCaptureSheet;
  $('captureBackdrop').addEventListener('click', (e) => {
    if (e.target === $('captureBackdrop')) closeCaptureSheet();
  });
  $('btnChoiceCamera').onclick = () => {
    $('cameraInput').value = '';
    $('cameraInput').click();
  };
  $('btnChoiceLibrary').onclick = () => {
    $('libraryInput').value = '';
    $('libraryInput').click();
  };
  $('btnChoiceText').onclick = () => {
    showCaptureFormUI();
    fillGpsAndLocationForDraft(state.captureDraft, null);
    setTimeout(() => $('capAmount').focus(), 150);
  };

  $('cameraInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) handleSinglePhotoFile(file);
  });
  $('libraryInput').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 1) handleSinglePhotoFile(files[0]);
    else if (files.length > 1) handleBatchPhotoFiles(files);
  });

  $('btnTypeChi').onclick = () => {
    state.captureDraft.type = 'chi';
    state.captureDraft.userPickedType = true;
    updateCaptureTypeUI();
  };
  $('btnTypeThu').onclick = () => {
    state.captureDraft.type = 'thu';
    state.captureDraft.userPickedType = true;
    if (state.captureDraft.bucket === 'giadinh') {
      state.captureDraft.bucket = 'congviec';
      updateCaptureBucketUI();
    }
    updateCaptureTypeUI();
  };
  $('capBucketGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bucket]');
    if (!btn) return;
    state.captureDraft.bucket = btn.dataset.bucket;
    state.captureDraft.userPickedBucket = true;
    updateCaptureBucketUI();
  });
  $('capJobsChips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-pick-job]');
    if (!chip) return;
    $('capNote').value = chip.dataset.pickJob;
    showToast('📅 Đã điền tên lịch quay!');
  });
  $('capAmount').addEventListener('input', updateCaptureAmountHint);
  $('capNote').addEventListener('input', updateCaptureAmountHint);
  $('capNote').addEventListener('blur', () => {
    if ($('capNote').value.trim()) applyQuickNoteToCaptureForm($('capNote').value.trim());
  });
  const onCaptureEnter = (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      saveSingleCapture();
    }
  };
  $('capAmount').addEventListener('keydown', onCaptureEnter);
  $('capNote').addEventListener('keydown', onCaptureEnter);
  $('btnVoiceMic').onclick = toggleVoiceInput;
  $('btnToggleMetaEdit').onclick = () => $('capMetaEdit').classList.toggle('hidden');
  $('btnSaveCapture').onclick = saveSingleCapture;

  // Batch sheet
  $('btnCloseBatch').onclick = () => $('batchBackdrop').classList.add('hidden');
  $('btnSaveBatchAll').onclick = saveBatchAll;

  // Detail sheet
  $('btnCloseDetail').onclick = () => $('detailBackdrop').classList.add('hidden');
  $('detailBackdrop').addEventListener('click', (e) => {
    if (e.target === $('detailBackdrop')) $('detailBackdrop').classList.add('hidden');
  });
  $('detTypeChi').onclick = () => setDetailType('chi');
  $('detTypeThu').onclick = () => setDetailType('thu');
  $('detBucketGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-det-bucket]');
    if (btn) setDetailBucket(btn.dataset.detBucket);
  });
  const onDetailEnter = (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      saveDetailChanges();
    }
  };
  $('detAmount').addEventListener('keydown', onDetailEnter);
  $('detTitle').addEventListener('keydown', onDetailEnter);
  $('inputFamilyBudget').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('btnSaveGoals').click(); }
  });
  $('inputJobTarget').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('btnSaveGoals').click(); }
  });
  $('inputPinSetting').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('btnSaveConnection').click(); }
  });
  $('btnUpdateDetail').onclick = saveDetailChanges;
  $('btnDeleteDetail').onclick = deleteDetailEntry;

  // Tự đồng bộ khi có mạng lại hoặc quay lại app
  window.addEventListener('online', () => {
    showToast('📶 Có mạng lại — đang tự đồng bộ Google...');
    runSync(true);
  });
  window.addEventListener('offline', () => updateTopBar());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.cfg.unlocked) {
      runSync(true);
    }
  });
}

// ===== KHỞI ĐỘNG APP =====
async function init() {
  // Gắn toàn bộ sự kiện NGAY LẬP TỨC trước khi đọc DB để không bao giờ xảy ra nút bấm bị đơ
  bindEvents();

  const btnDismiss = $('btnDismissInApp');
  if (btnDismiss) {
    btnDismiss.onclick = () => $('inAppBrowserBanner').classList.add('hidden');
  }
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
  if (/Zalo|FBAN|FBAV|Line\/|Instagram/i.test(ua)) {
    const banner = $('inAppBrowserBanner');
    if (banner) banner.classList.remove('hidden');
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  try {
    const savedCfg = await getMeta('config', null);
    if (savedCfg) state.cfg = { ...state.cfg, ...savedCfg };
    state.geoCache = (await getMeta('geoCache', {})) || {};
    state.todayJobs = (await getMeta('todayJobs', [])) || [];
    state.entries = await getAllEntries();
    await hydrateLocalPhotos(state.entries);
  } catch (_) {
    // Vẫn mở app an toàn kể cả khi trình duyệt trong Zalo chặn IndexedDB
  }

  applyTheme(state.cfg.theme);

  const params = new URLSearchParams(window.location.search);
  const setupParam = params.get('setup');
  let setupUrlDifferent = false;
  if (setupParam) {
    try {
      const decodedUrl = decodeURIComponent(atob(setupParam));
      if (decodedUrl && decodedUrl !== state.cfg.gasUrl) {
        setupUrlDifferent = true;
      }
    } catch (_) {}
  }

  if (!state.cfg.unlocked || setupUrlDifferent) {
    showGate(!!state.cfg.gasUrl && !setupParam);
  }
  renderAll();

  if (state.cfg.unlocked && state.cfg.gasUrl && !state.cfg.demoMode) {
    runSync(true);
  }
}

init();
