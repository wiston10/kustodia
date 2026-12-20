// Service worker de Kustodia: permite instalarla como app y abrirla sin conexión.
// La API (/api) nunca se guarda en caché: las operaciones sin conexión las maneja la cola del escáner.
// Al compilar, vite.config.ts cambia estas dos constantes por la versión y la lista real de archivos.
const VERSION = 'dev';
const PRECACHE = [];
const CACHE = `kustodia-${VERSION}`;
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', ...PRECACHE];

self.addEventListener('install', (e) => {
  // 'reload' evita que el caché del navegador cuele un index.html viejo en la versión nueva
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Páginas: primero la red (para tener siempre la última versión); sin red o con el servidor caído, la copia
  // guardada. Esa copia no se toca aquí: debe ser la de la misma versión que los archivos guardados.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => (res.status >= 500 ? caches.match('/index.html').then((hit) => hit || res) : res))
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Archivos estáticos: primero la caché. Se ignora Vary: el mismo archivo se pide a veces con cabecera Origin y
  // a veces sin ella, y sin esto la copia guardada no serviría.
  e.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req)));
});
