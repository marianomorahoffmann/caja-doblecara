/* SW.JS — el service worker: copia la app entera para que arranque sin
   señal, y la sirve desde esa copia (cache-first).

   CACHE_VERSION no se toca a mano: publicar.py y servidor-local.mjs la
   reemplazan por un hash del contenido de PRECACHE. Cada cambio a un archivo
   es una versión nueva, y los equipos ven «Hay una versión nueva».

   Excepciones a cache-first: /api/* (una respuesta guardada mentiría sobre
   el servidor) y /panel/ (el panel del operador no es la app). */

const CACHE_VERSION = 'caja-doblecara-dev';

const PRECACHE = [
  '.',
  'index.html',
  'manifest.webmanifest',
  'css/tokens.css',
  'css/app.css',
  'css/informe.css',
  'js/app.js',
  'js/ajustes.js',
  'js/bandas.js',
  'js/catalogo.js',
  'js/conteo-efectivo.js',
  'js/db.js',
  'js/diagnostico.js',
  'js/efectivo.js',
  'js/dispositivo.js',
  'js/informe.js',
  'js/instalar.js',
  'js/movimientos.js',
  'js/operaciones.js',
  'js/packs.js',
  'js/piezas-evento.js',
  'js/productos.js',
  'js/red.js',
  'js/sesion.js',
  'js/sincronizar.js',
  'js/tipos-de-operacion.js',
  'js/turnos.js',
  'js/ui.js',
  'js/variantes.js',
  'js/ventas.js',
  'js/vista-apertura.js',
  'js/vista-armado.js',
  'js/vista-caja.js',
  'js/vista-cierre.js',
  'js/vista-datos.js',
  'js/vista-eventos.js',
  'js/vista-login.js',
  'js/vista-productos.js',
  'js/vista-promos.js',
  'js/vista-ventas.js',
  'img/logo-apaisado.png',
  'img/logo-recuadro.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-512-maskable.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => {
      // 'reload' saltea el caché HTTP: si no, podría copiar un archivo viejo.
      const frescos = PRECACHE.map((url) => new Request(url, { cache: 'reload' }));
      return cache.addAll(frescos);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((nombres) => Promise.all(
        nombres.filter((n) => n !== CACHE_VERSION).map((n) => caches.delete(n))
      ))
      .then(() => self.clients.claim())
  );
});

// Sin skipWaiting automático: la versión nueva entra cuando alguien aprieta
// "Actualizar", nunca a mitad de una venta.
self.addEventListener('message', (event) => {
  if (event.data?.tipo === 'ACTIVAR_ACTUALIZACION') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (url.origin !== self.location.origin || req.method !== 'GET') return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/panel/')) return;

  event.respondWith(
    caches.match(req).then((cacheado) => {
      if (cacheado) return cacheado;

      return fetch(req)
        .then((respuesta) => {
          if (respuesta.ok && respuesta.type === 'basic') {
            const copia = respuesta.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copia));
          }
          return respuesta;
        })
        .catch(() => {
          if (req.mode === 'navigate') return caches.match('index.html');
          return new Response('Sin conexión y sin copia local.', { status: 503 });
        });
    })
  );
});
