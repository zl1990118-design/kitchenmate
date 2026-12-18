/* 掌勺 Service Worker — 静态资源离线缓存，API 请求直连不缓存 */
const CACHE = 'kitchenmate-v5';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './dishes.js', './manifest.json', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // API 与跨域请求：完全不缓存，直接走网络（保证全家实时同步）
  if (url.pathname.indexOf('/api/') === 0 || e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // 静态资源：缓存优先
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
