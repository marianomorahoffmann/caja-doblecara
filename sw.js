/* ============================================================
   SERVICE WORKER
   ------------------------------------------------------------
   Este es el archivo que hace que la aplicacion funcione sin internet.

   Un service worker es un script que el navegador ejecuta APARTE
   de la pagina, en su propio hilo. No tiene acceso al DOM. Su
   trabajo aca es actuar como un proxy: cada vez que la pagina pide
   un archivo, el service worker intercepta la peticion y decide si
   la responde desde el cache local o si la deja pasar a la red.

   Ciclo de vida: install -> (waiting) -> activate -> fetch
   El "waiting" del medio es importante y esta explicado abajo.
   ============================================================ */

/* El nombre del cache lleva version. Cambiar este numero es la forma
   de forzar que los usuarios reciban archivos nuevos: al cambiar,
   se crea un cache distinto y el viejo se borra en 'activate'.
   REGLA: subir esta version cada vez que se modifique cualquier
   archivo de PRECACHE. Si no, la gente sigue viendo la version vieja. */
const CACHE_VERSION = 'caja-doblecara-v83';

/* Lista de archivos que se guardan en el momento de instalar.
   Todo lo que la app necesita para arrancar debe estar aca.

   sw.js NO va en esta lista, a proposito: el navegador lo busca
   siempre por su cuenta, comparandolo byte a byte con el que ya
   tiene, y esas peticiones ni siquiera pasan por el handler 'fetch'
   de mas abajo. Cachearlo solo serviria para que una version rota
   se vuelva imposible de reemplazar. */
const PRECACHE = [
  '.',                        // la raiz, equivale a index.html
  'index.html',
  'css/tokens.css',
  'css/app.css',
  'css/informe.css',
  'js/app.js',
  'js/db.js',
  'js/ui.js',
  'js/bandas.js',
  'js/productos.js',
  'js/variantes.js',
  'js/turnos.js',
  'js/ventas.js',
  'js/movimientos.js',
  'js/equipo.js',
  'js/operaciones.js',
  'js/tipos-de-operacion.js',
  'js/red.js',
  'js/dispositivo.js',
  'js/sesion.js',
  'js/cuenta.js',
  'js/envio.js',
  'js/refresco.js',
  'js/historial.js',
  'js/latido.js',
  'js/diagnostico.js',
  'js/ajustes.js',
  'js/instalar.js',
  'js/exportar.js',
  'js/informe.js',
  'js/respaldo-auto.js',
  'js/vista-productos.js',
  'js/vista-caja.js',
  'js/piezas-evento.js',
  'js/catalogo.js',
  'js/catalogo-remoto.js',
  'js/eventos-remotos.js',
  'js/vista-login.js',
  'js/vista-eventos.js',
  'js/vista-apertura.js',
  'js/vista-ventas.js',
  'js/vista-cierre.js',
  'js/vista-datos.js',
  'manifest.webmanifest',
  'img/logo-apaisado.png',
  'img/logo-recuadro.png',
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
    caches.open(CACHE_VERSION).then((cache) => {
      /* {cache: 'reload'} obliga a traer cada archivo de la RED, sin
         pasar por el HTTP cache del navegador.

         Sin esto hay una trampa sutil: el navegador puede tener copias
         viejas de nuestros .js/.css guardadas en SU propio cache (sobre
         todo si el servidor no manda cabeceras de expiracion), y el
         addAll se las lleva a nuestro cache tal cual. Resultado: subiste
         CACHE_VERSION, el service worker se "actualizo"... y el usuario
         sigue viendo la version anterior. 'reload' lo evita: cada release
         entra fresco y completo. */
      const frescos = PRECACHE.map((url) => new Request(url, { cache: 'reload' }));
      return cache.addAll(frescos);
    })
  );

  /* Aca NO llamamos a skipWaiting(), y esa omision es deliberada.

     Por defecto, cuando ya hay una version vieja controlando pestañas
     abiertas, el service worker nuevo queda "esperando" (waiting) y no
     toma el control hasta que esas pestañas se cierren. skipWaiting()
     saltea esa espera.

     Saltearla es peligroso aca: la pestaña abierta ya tiene en memoria
     el HTML y el JS viejos, pero a partir de ese momento cualquier
     archivo que pida lo recibe del cache nuevo. Quedan dos versiones
     mezcladas en la misma sesion. Esta app tiene un esquema de IndexedDB
     versionado (ver DB_VERSION en js/db.js), y codigo viejo escribiendo
     sobre un esquema nuevo es exactamente como se corrompe una venta.

     Peor todavia: eso pasaria sin aviso, en medio de un evento.

     En vez de eso esperamos, y le damos al usuario un boton para
     decidir cuando actualizar (ver el listener de 'message' abajo). */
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
      /* clients.claim hace que las pestañas ya abiertas pasen a ser
         controladas por este service worker sin necesidad de recargar.

         Este SI se queda, y no contradice lo de arriba. La diferencia
         es CUANDO se llega a 'activate':
         - Primera instalacion: no hay version vieja con la que
           mezclarse, asi que tomar el control de inmediato es lo que
           queremos (si no, la primera visita se quedaria sin modo
           offline hasta la proxima recarga).
         - Actualizacion: solo se llega aca despues de que el usuario
           apreto "Actualizar", y la pagina se recarga acto seguido. */
      .then(() => self.clients.claim())
  );
});

/* ------------------------------------------------------------
   MESSAGE: canal para que la pagina le hable al service worker.
   ------------------------------------------------------------
   La pagina detecta que hay una version esperando, muestra el banner,
   y si el usuario aprieta "Actualizar" manda este mensaje. Recien ahi
   salteamos la espera. El control queda del lado de quien esta
   atendiendo la caja, que es el unico que sabe si es buen momento.
   ------------------------------------------------------------ */
self.addEventListener('message', (event) => {
  if (event.data?.tipo === 'ACTIVAR_ACTUALIZACION') {
    self.skipWaiting();
  }
});

/* ------------------------------------------------------------
   FETCH: se dispara en CADA peticion de red que hace la pagina.
   Aca aplicamos la estrategia "cache first".
   ------------------------------------------------------------ */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  /* LA API NO PASA POR ACA. NUNCA.
     ------------------------------------------------------------
     Es la unica excepcion a "cache first" de todo el archivo, y va
     primero para que se lea antes que cualquier otra regla.

     Devolver sin llamar a respondWith() deja pasar la peticion tal
     cual, como si el service worker no existiera. Eso importa por dos
     razones distintas:

     1. Una respuesta del servidor guardada es una mentira con fecha de
        vencimiento. La primera contestacion quedaria congelada para
        siempre: el diagnostico diria "el servidor responde" con el
        servidor caido, y una subida de ventas se daria por hecha sin
        haber salido del equipo.
     2. Sin señal, la peticion falla como falla la red de verdad. Si en
        cambio devolvieramos el 503 de mas abajo, quien haga la llamada
        veria una respuesta del servidor —una respuesta INVENTADA por
        nosotros— en vez de un error de conexion, que es justo lo que
        la cola de envio necesita distinguir para saber si reintentar.

     No hace falta filtrar por metodo: pasan el GET y el POST, que es lo
     que corresponde para una API. */
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) return;

  /* EL PANEL DEL OPERADOR TAMPOCO. Es la segunda excepcion, por razones
     distintas de las de arriba.
     ------------------------------------------------------------
     /panel/ es una pagina aparte de este mismo sitio (ver
     panel/panel.js): se lee en un telefono para mirar como va la noche.
     No es la app y no es parte de este cache.

     Sin esta linea pasarian dos cosas, las dos malas:

     1. Cache first se la guardaria en el cache de la CAJA. A partir de
        ahi el panel solo se actualizaria cuando alguien apriete
        "Actualizar" en la app de la caja — o sea, en otro dispositivo,
        en otro momento. Un panel que no se puede actualizar desde donde
        se lo lee es un panel congelado.
     2. Sin señal, el catch de mas abajo devuelve index.html a cualquier
        navegacion. Pedir /panel/ en el subte abriria el punto de venta:
        no un error, una app equivocada.

     Y no hay nada que ganar del otro lado. La caja existe para funcionar
     sin internet; el panel no tiene NADA que mostrar sin internet,
     porque todo lo que muestra vive en el servidor. */
  if (url.origin === self.location.origin && url.pathname.startsWith('/panel/')) return;

  // Solo interceptamos GET. Un POST nunca deberia responderse desde cache.
  if (req.method !== 'GET') return;

  // Ignoramos peticiones a otros dominios. Esta app es autocontenida,
  // pero si algun dia se agrega algo externo, que no lo cachee sin querer.
  if (url.origin !== self.location.origin) return;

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
