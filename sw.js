/* Service Worker — كاش قشرة التطبيق للعمل دون اتصال (M6)
   الطلبات POST (نقطة API) تمر مباشرة — التعامل مع انقطاعها في طبقة الطابور داخل التطبيق. */
var CACHE = 'erp-shell-v1';
var SHELL = ['./', './index.html', './manifest.json', './icon.svg'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return; // نقطة API (POST) تمر كما هي
  var url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // حسابات Google والأطراف الأخرى تمر
  e.respondWith(
    caches.open(CACHE).then(function (cache) {
      return cache.match(e.request).then(function (hit) {
        var net = fetch(e.request).then(function (res) {
          if (res && res.status === 200) cache.put(e.request, res.clone());
          return res;
        }).catch(function () { return hit; });
        return hit || net;
      });
    })
  );
});
