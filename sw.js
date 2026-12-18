const CACHE_NAME = 'so-thu-chi-v3';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=3',
  './manifest.json',
  './icon.svg',
  './icon-180.png',
  './icon-512.png',
  './js/storage.js?v=3',
  './js/vn-parser.js?v=3',
  './js/media.js?v=3',
  './js/api.js?v=3',
  './js/app.js?v=3'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-First: có mạng luôn lấy bản mới nhất; mất sóng trả ngay bản lưu offline
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || caches.match('./index.html')))
  );
});
