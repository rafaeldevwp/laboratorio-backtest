/* Service worker compartilhado: Laboratório + Matriz de Calor Quant.
   App shell em cache versionado (stale-while-revalidate: serve o cache e
   atualiza em segundo plano, então a versão nova entra na visita seguinte);
   fontes do Google em cache próprio, para a matriz abrir offline. */
var CACHE = 'lab-backtest-v31';
var FONT_CACHE = 'lab-fonts-v1';
var SHELL = [
  '.', 'index.html', 'css/style.css', 'manifest.json',
  'js/indicators.js', 'js/strategies.js', 'js/engine.js',
  'js/profit.js', 'js/visuals.js', 'js/app.js', 'icons/icon.svg',
  'matriz-calor-quant.html', 'manifest-matriz.json', 'icons/icon-matriz.svg',
  'prototipo-grafico-pro.html', 'data-pro/index.json',
  'radar.html', 'js/radar-core.js', 'data-radar/radar.json'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); })
    .then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      return k !== CACHE && k !== FONT_CACHE;
    }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);

  /* Fontes (Inter/JetBrains Mono): cache-first; sem rede e sem cache,
     a página cai para as fontes do sistema definidas no CSS. */
  if (url.hostname === 'fonts.googleapis.com' ||
      url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONT_CACHE).then(function (cache) {
      return cache.match(e.request).then(function (cached) {
        if (cached) return cached;
        return fetch(e.request).then(function (resp) {
          if (resp.ok || resp.type === 'opaque') {
            cache.put(e.request, resp.clone());
          }
          return resp;
        });
      });
    }));
    return;
  }

  if (url.origin === self.location.origin) {
    var isHtml = e.request.mode === 'navigate' ||
      url.pathname.endsWith('.html') || url.pathname.endsWith('/');
    e.respondWith(caches.open(CACHE).then(function (cache) {
      return cache.match(e.request).then(function (cached) {
        var network = fetch(e.request).then(function (resp) {
          if (resp.ok) cache.put(e.request, resp.clone());
          return resp;
        }).catch(function () { return cached; });
        /* HTML: rede primeiro (versão nova entra na hora), cache só offline.
           Demais arquivos: cache primeiro, atualizando em segundo plano. */
        return isHtml ? network.then(function (r) { return r || cached; }) : (cached || network);
      });
    }));
  }
});
