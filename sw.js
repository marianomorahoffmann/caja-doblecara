/* ============================================================
   SERVICE WORKER
   ------------------------------------------------------------
   Este es el archivo que hace que la aplicacion funcione sin internet.

   Un service worker es un script que el navegador ejecuta APARTE
   de la pagina, en su propio hilo. No tiene acceso al DOM. Su
   trabajo aca es actuar como un proxy: cada vez que la pagina pide
   un archivo, el service worker intercepta la peticion y decide si
   la responde desde el cache local o si la deja pasar a la red.

   Ciclo de vida: install -> activate -> fetch (fetch se repite
   por cada peticion, durante toda la vida de la app).
   ============================================================ */

/* El nombre del cache lleva version. Cambiar este numero es la forma
   de forzar que los usuarios reciban archivos nuevos: al cambiar,
   se crea un cache distinto y el viejo se borra en 'activate'.
   REGLA: subir esta version cada vez que se modifique cualquier
   archivo de PRECACHE. Si no, la gente sigue viendo la version vieja. */
const CACHE_VERSION = 'caja-doblecara-v2';

/* Lista de archivos que se guardan en el momento de instalar.
   Todo lo que la app necesita para arrancar debe estar aca. */
const PRECACHE = [
  '.',                        // la raiz, equivale a index.html
  'index.html',
  'css/tokens.css',
  'css/app.css',
  'js/app.js',
  'manifest.webmanifest',
  'img/logo-blanco.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-512-maskable.png',
];

/* ------------------------------------------------------------
   INSTALL: se dispara una sola vez, cuando el navegador detecta
   un service worker nuevo o distinto al que ya tenia.
   ------------------------------------------------------------ */
self.addEventListener('install', (event) => {
  // waitUntil le dice al navegador "no des por terminada la instalacion
  // hasta que esta promesa se resuelva". Sin esto, el navegador podria
  // matar el service worker a mitad de la descarga.
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE))
      // skipWaiting activa este service worker de inmediato en vez de
      // esperar a que se cierren todas las pestañas con la version vieja.
      .then(() => self.skipWaiting())
  );
});

/* ------------------------------------------------------------
   ACTIVATE: se dispara cuando el service worker nuevo toma control.
   Es el momento de limpiar caches de versiones anteriores.
   ------------------------------------------------------------ */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((nombres) => Promise.all(
        nombres
          .filter((nombre) => nombre !== CACHE_VERSION)
          .map((nombre) => caches.delete(nombre))
      ))
      // clients.claim hace que las pestañas ya abiertas pasen a ser
      // controladas por este service worker sin necesidad de recargar.
      .then(() => self.clients.claim())
  );
});

/* ------------------------------------------------------------
   FETCH: se dispara en CADA peticion de red que hace la pagina.
   Aca aplicamos la estrategia "cache first".
   ------------------------------------------------------------ */
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Solo interceptamos GET. Un POST nunca deberia responderse desde cache.
  if (req.method !== 'GET') return;

  // Ignoramos peticiones a otros dominios. Esta app es autocontenida,
  // pero si algun dia se agrega algo externo, que no lo cachee sin querer.
  if (new URL(req.url).origin !== self.location.origin) return;

  /* ESTRATEGIA CACHE FIRST:
     1. Busca en el cache. Si esta, responde de inmediato (rapidisimo,
        y funciona sin señal).
     2. Si no esta, va a la red y guarda una copia para la proxima.
     3. Si la red tambien falla y era una navegacion, devuelve index.html
        para que la app igual abra.

     Elegi cache first (en vez de network first) porque los archivos de
     esta app cambian solo cuando yo publico una version nueva, y la
     prioridad absoluta es que funcione sin internet en el evento. */
  event.respondWith(
    caches.match(req).then((cacheado) => {
      if (cacheado) return cacheado;

      return fetch(req)
        .then((respuesta) => {
          // Solo guardamos respuestas exitosas y del mismo origen.
          // 'basic' significa same-origin en la terminologia de fetch.
          if (respuesta.ok && respuesta.type === 'basic') {
            // La respuesta solo se puede leer una vez, asi que hay que
            // clonarla: una copia al cache, la otra al navegador.
            const copia = respuesta.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copia));
          }
          return respuesta;
        })
        .catch(() => {
          // Sin red y sin cache. Si el usuario estaba navegando,
          // al menos devolvemos la app.
          if (req.mode === 'navigate') return caches.match('index.html');
          // Para otros recursos, dejamos que falle de forma explicita.
          return new Response('Sin conexión y sin copia local.', {
            status: 503,
            statusText: 'Service Unavailable',
          });
        });
    })
  );
});
