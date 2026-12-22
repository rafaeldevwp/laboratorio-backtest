/* Service worker: app shell em cache; dados com stale-while-revalidate. */
var CACHE = 'lab-backtest-v4';
var SHELL = [
  '.', 'index.html', 'css/style.css', 'manifest.json',
  'js/indicators.js', 'js/strategies.js', 'js/engine.js',
  'js/profit.js', 'js/visuals.js', 'js/app.js', 'icons/icon.svg',
  'matriz-calor-quant.html'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); })
    .then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (url.origin === self.location.origin) {
    e.respondWith(caches.open(CACHE).then(function (cache) {
      return cache.match(e.request).then(function (cached) {
        var network = fetch(e.request).then(function (resp) {
          if (resp.ok) cache.put(e.request, resp.clone());
          return resp;
        }).catch(function () { return cached; });
        return cached || network;
      });
    }));
    return;
  }
});
