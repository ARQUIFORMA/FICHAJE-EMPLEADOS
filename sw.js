/* Service worker: la "carcasa" de la app se sirve al instante desde la caché y se actualiza por detrás.
   Las llamadas a la API NUNCA se cachean: un fichaje siempre va al servidor en el momento. */
var VERSION = 'fichaje-app-20b';
var CARCASA = ['./', './index.html', './app.js?v=20b', './geo.js?v=20b', './config.js', './manifest.webmanifest',
               './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(CARCASA); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // API y terceros: directo a red
  if (/version\.json$/.test(url.pathname)) return; // la versión publicada siempre se consulta en la red
  var clave = e.request.mode === 'navigate' ? './index.html' : e.request;
  // cache:'no-cache' obliga a preguntar a GitHub si el archivo cambió (así nunca se queda una versión vieja)
  var red = fetch(e.request.mode === 'navigate' ? e.request.url : e.request, { cache: 'no-cache' }).then(function (r) {
    if (r && r.ok) { var copia = r.clone(); caches.open(VERSION).then(function (c) { c.put(clave, copia); }); }
    return r;
  });
  e.respondWith(caches.match(clave).then(function (enCache) {
    if (enCache) { e.waitUntil(red.catch(function () {})); return enCache; } // al instante; la red actualiza para la próxima vez
    return red.catch(function () { return caches.match('./index.html'); });
  }));
});

/* Recordatorios de fichaje (notificaciones enviadas por el servidor a través de Firebase) */
self.addEventListener('push', function (e) {
  var j = {};
  try { j = e.data ? e.data.json() : {}; } catch (x) { j = { data: { cuerpo: e.data ? e.data.text() : '' } }; }
  var d = j.data || (j.notification ? { titulo: j.notification.title, cuerpo: j.notification.body } : j);
  e.waitUntil(self.registration.showNotification(d.titulo || 'Fichaje', {
    body: d.cuerpo || '', icon: './icon-192.png', badge: './icon-192.png', tag: d.etiqueta || 'fichaje', renotify: true,
    data: { url: d.url || './' }
  }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var destino = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (lista) {
    for (var i = 0; i < lista.length; i++) if ('focus' in lista[i]) return lista[i].focus();
    return self.clients.openWindow(destino);
  }));
});
