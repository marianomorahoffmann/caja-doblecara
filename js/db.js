/* ============================================================
   DB.JS — Capa de datos (IndexedDB)
   ------------------------------------------------------------
   Este modulo es la unica puerta a la base de datos. El resto de
   la app nunca habla con IndexedDB directamente: le pide cosas a
   este archivo. Concentrar el acceso en un solo lugar significa
   que si algo del almacenamiento cambia, se cambia aca y en ningun
   otro lado.

   ¿Que es IndexedDB? Una base de datos que vive DENTRO del
   navegador, en el disco del usuario. No es SQL: no hay tablas ni
   filas, hay "object stores" (almacenes) que guardan objetos
   JavaScript tal cual, cada uno identificado por una clave. Es
   asincrona y transaccional, y funciona 100% sin internet — por
   eso es el corazon de esta caja.

   El modelo replica los nombres de campo de la tienda online
   (../pagina_merch/prisma/schema.prisma) para las entidades que
   ambas comparten (Band, Product, ProductVariant), asi las ventas
   del evento y las de la tienda se cruzan sin traducir nada.
   Sale, SaleItem y Shift son propios de la caja.
   ============================================================ */

/* ------------------------------------------------------------
   0. CONSTANTES
   ------------------------------------------------------------ */

// Nombre del archivo de base de datos en el disco del navegador.
const DB_NOMBRE = 'caja-doblecara';

/* Version del ESQUEMA. Ojo: es distinta del CACHE_VERSION del
   service worker. Aquella versiona los ARCHIVOS de la app; esta
   versiona la FORMA de la base de datos (que almacenes e indices
   existen). Subir este numero es lo que dispara una "migracion"
   (ver la funcion migrar mas abajo).
     v1 — los seis almacenes de datos.
     v2 — se suma 'config' (clave/valor) para guardar la carpeta del
          respaldo automatico (y hoy tambien la ultima comision de
          tarjeta usada; al ser clave/valor, un dato nuevo no pide
          migracion).
     v3 — se suma 'movements': la bitacora de cambios de stock y precio
          hechos durante un evento.
     v4 — se suma 'outbox': la bandeja de salida de la sincronizacion.
          Cada venta, anulacion y movimiento deja ahi la OPERACION que
          le corresponde, escrita en la misma transaccion que el dato
          (ver operaciones.js y SINCRONIZACION.md §4.5). */
const DB_VERSION = 4;

/* Nombres de los almacenes, centralizados. Se exportan para que el
   resto del codigo escriba STORES.BANDAS en vez de la cadena
   'bands' suelta: si un nombre se escribe mal, es un error de
   propiedad inexistente (ruidoso, facil de ver) y no una cadena
   silenciosamente equivocada. */
export const STORES = {
  BANDAS:    'bands',       // model Band     (compartido con la tienda)
  PRODUCTOS: 'products',    // model Product  (compartido)
  VARIANTES: 'variants',    // model ProductVariant (compartido)
  TURNOS:    'shifts',      // propio de la caja
  VENTAS:    'sales',       // propio de la caja (~ Order de la tienda)
  ITEMS:     'saleItems',   // propio de la caja (~ OrderItem de la tienda)
  MOVIMIENTOS: 'movements', // bitacora de cambios al catalogo durante un evento
  CONFIG:    'config',      // ajustes de la app, no datos del evento
  OUTBOX:    'outbox',      // operaciones esperando subir al servidor
};

/* Los almacenes que contienen DATOS DEL EVENTO. Es a proposito que
   'config' quede afuera: ahi vive el permiso a la carpeta de respaldo,
   que es de este navegador y esta maquina. Si entrara al respaldo,
   restaurar en otro equipo arrastraria una carpeta que no existe, y
   —peor— restaurar acá borraria la carpeta ya configurada. Ademas un
   handle de carpeta no se puede convertir a JSON.

   El precio de dejarlo afuera es que en un equipo nuevo se pierde la
   ultima comision de tarjeta usada (ajustes.js), o sea el valor con el
   que llega precargado el proximo evento. No es grave: el porcentaje de
   cada evento se fotografia al cerrarlo (Shift.cardFeePct) y eso SI
   entra al respaldo. Lo que no se puede perder es el informe de un
   evento ya cerrado, no un valor por defecto.

   'outbox' queda afuera por una razon distinta y mas fuerte. Es la cola de
   este equipo, no un dato del evento: los datos que describe ya estan en los
   otros almacenes, y lo unico que agrega es "esto todavia no se subio", que
   solo vale para la maquina que lo escribio. Meterla al respaldo convertiria
   restaurar un .json en una forma de EMPUJAR operaciones viejas al servidor,
   que es exactamente lo que el acuerdo prohibe (SINCRONIZACION.md §4.22:
   restaurar significa "este equipo esta roto", nunca "subi esto").

   Al quedar fuera de esta lista tampoco aparece en el contador del panel de
   configuracion, que la recorre igual (exportar.resumenDatos). Eso es lo
   correcto: la bandeja no es "lo que hay guardado". */
export const ALMACENES_DATOS = [
  STORES.BANDAS, STORES.PRODUCTOS, STORES.VARIANTES,
  STORES.TURNOS, STORES.VENTAS, STORES.ITEMS, STORES.MOVIMIENTOS,
];

/* ------------------------------------------------------------
   1. IDENTIFICADORES
   ------------------------------------------------------------
   Cada registro necesita una clave unica. En vez de dejar que
   IndexedDB autoincremente un numero (1, 2, 3...), generamos un
   UUID nosotros.

   ¿Por que? Porque las ventas se hacen OFFLINE, en varias cajas
   distintas, y algun dia podrian juntarse con la base de la
   tienda. Dos cajas que empiezan en "1" chocarian. Un UUID es
   unico en todo el mundo sin coordinar con nadie: cada caja puede
   crear ventas por su cuenta sin riesgo de colision.

   crypto.randomUUID viene en el navegador (en contexto seguro:
   https o localhost), asi que no agregamos ninguna dependencia. */
export function crearId() {
  return crypto.randomUUID();
}

/* ------------------------------------------------------------
   2. APERTURA Y ESQUEMA
   ------------------------------------------------------------ */

/* Guardamos la promesa de apertura una sola vez (patron singleton).
   La primera llamada abre la conexion; las siguientes reutilizan la
   misma. Abrir IndexedDB muchas veces funciona, pero es tirar
   trabajo a la basura: una conexion viva alcanza para toda la app. */
let _promesaDB = null;

export function abrir() {
  if (_promesaDB) return _promesaDB;

  _promesaDB = new Promise((resolve, reject) => {
    const solicitud = indexedDB.open(DB_NOMBRE, DB_VERSION);

    /* onupgradeneeded es el UNICO lugar donde se pueden crear o
       modificar almacenes e indices. Se dispara solo cuando la
       version pedida es mayor a la que hay en disco (o cuando la
       base no existe todavia, que cuenta como version 0). */
    solicitud.onupgradeneeded = (evento) => {
      migrar(solicitud.result, evento.oldVersion);
    };

    solicitud.onsuccess = () => {
      const db = solicitud.result;

      /* Si en el futuro otra pestaña abre una version mas nueva,
         necesita que esta conexion se cierre para poder migrar. Sin
         esto, la otra pestaña se quedaria "bloqueada" esperando. En
         una caja casi siempre hay una sola pestaña, pero cerrar
         limpio cuesta una linea y evita un cuelgue raro. */
      db.onversionchange = () => db.close();

      resolve(db);
    };

    solicitud.onerror = () => reject(solicitud.error);

    /* onblocked: pedimos abrir una version nueva pero hay OTRA
       pestaña con la vieja todavia abierta, y no se dejo cerrar.
       No es fatal; avisamos por consola para poder diagnosticarlo. */
    solicitud.onblocked = () => {
      console.warn('Apertura bloqueada: hay otra pestaña con una versión anterior abierta.');
    };
  });

  return _promesaDB;
}

/* ------------------------------------------------------------
   MIGRACIONES
   ------------------------------------------------------------
   Esta funcion construye el esquema. El patron es un switch SIN
   'break': cada 'case' aplica los cambios de esa version y "cae"
   al siguiente, de modo que un usuario que venia de una version
   vieja recorre todas las migraciones intermedias en orden.

   Ejemplo del futuro: si un usuario tiene la v1 y publicamos la
   v3, entra por 'case 0'? No — entra por 'case 1' (su oldVersion),
   aplica lo de la v2 y sigue a lo de la v3. El que instala de cero
   entra por 'case 0' y las recorre todas. Un solo camino de codigo
   cubre las dos situaciones.
   ------------------------------------------------------------ */
function migrar(db, versionVieja) {
  switch (versionVieja) {
    case 0: {
      /* --- Bandas ---
         keyPath: 'id' le dice a IndexedDB que la clave de cada
         objeto es su propia propiedad .id (no una externa). */
      const bandas = db.createObjectStore(STORES.BANDAS, { keyPath: 'id' });
      // slug unico: dos bandas no pueden compartir el mismo. El
      // indice, ademas de acelerar la busqueda, IMPONE esa unicidad.
      bandas.createIndex('slug', 'slug', { unique: true });

      /* --- Productos --- */
      const productos = db.createObjectStore(STORES.PRODUCTOS, { keyPath: 'id' });
      // Para listar "los productos de esta banda" sin recorrer todo.
      productos.createIndex('bandId', 'bandId', { unique: false });
      productos.createIndex('slug', 'slug', { unique: true });

      /* --- Variantes (tallas / colores) ---
         Un producto de ropa tiene varias variantes (S, M, L...).
         Lo que no es ropa lleva UNA variante con size = null y se
         comporta igual. El precio de la variante es priceOverride
         si esta definido, o el basePrice del producto si no. */
      const variantes = db.createObjectStore(STORES.VARIANTES, { keyPath: 'id' });
      variantes.createIndex('productId', 'productId', { unique: false });

      /* --- Turnos ---
         Un turno agrupa las ventas de una jornada y es lo que se
         liquida al cierre. openedAt como indice para poder listarlos
         en orden cronologico. */
      const turnos = db.createObjectStore(STORES.TURNOS, { keyPath: 'id' });
      turnos.createIndex('openedAt', 'openedAt', { unique: false });

      /* --- Ventas --- */
      const ventas = db.createObjectStore(STORES.VENTAS, { keyPath: 'id' });
      // Para juntar todas las ventas de un turno en la liquidacion.
      ventas.createIndex('shiftId', 'shiftId', { unique: false });
      ventas.createIndex('createdAt', 'createdAt', { unique: false });

      /* --- Items de venta ---
         Cada linea de una venta. Guarda snapshots (productName,
         bandName, unitPrice) para que la historia no cambie si
         despues se edita o se borra el producto. */
      const items = db.createObjectStore(STORES.ITEMS, { keyPath: 'id' });
      items.createIndex('saleId', 'saleId', { unique: false });   // items de una venta
      items.createIndex('productId', 'productId', { unique: false }); // reportes por producto
      items.createIndex('bandId', 'bandId', { unique: false });   // reportes por banda
    }
    // Sin 'break': quien venia de la v1 entra directamente acá, y quien
    // instala de cero pasa por el case 0 y sigue de largo hasta acá.

    case 1: {
      /* --- v2: Configuracion ---
         Almacen clave/valor para ajustes de la app (hoy: la carpeta del
         respaldo automatico). Guarda objetos { clave, valor }; el valor
         puede ser cualquier cosa que IndexedDB sepa clonar, incluido un
         FileSystemDirectoryHandle, que es justamente lo que permite
         recordar la carpeta elegida entre sesiones. */
      db.createObjectStore(STORES.CONFIG, { keyPath: 'clave' });
    }

    case 2: {
      /* --- v3: Movimientos ---
         Durante un evento se puede reponer stock, corregir un conteo o
         cambiar un precio. Esos cambios pisan el dato anterior, asi que
         sin bitacora serian invisibles: alguien podria "cuadrar" un
         faltante bajando el stock y nadie lo notaria. Cada cambio deja
         aca una linea con el antes, el despues y el motivo.

         El indice por shiftId es el que permite mostrar los movimientos
         de un evento sin recorrer todos los que hubo en la historia. */
      const movimientos = db.createObjectStore(STORES.MOVIMIENTOS, { keyPath: 'id' });
      movimientos.createIndex('shiftId', 'shiftId', { unique: false });
      movimientos.createIndex('createdAt', 'createdAt', { unique: false });
    }

    case 3: {
      /* --- v4: Bandeja de salida ---
         La cola de operaciones que faltan subir. Cada venta, anulacion y
         movimiento escribe la suya DENTRO de la misma transaccion que el
         dato, asi no puede quedar una venta registrada que nunca se vaya
         a subir (SINCRONIZACION.md §4.5).

         Es el UNICO almacen con clave autoincremental, y rompe a proposito
         la regla de los UUID de mas arriba. Aquella regla existe porque los
         datos de dos cajas podrian juntarse algun dia, y dos secuencias que
         arrancan en 1 chocarian. La bandeja nunca se junta con nada: es de
         esta maquina y se vacia sola a medida que sube. Lo que si necesita
         —y un UUID no da— es un ORDEN: una venta y su anulacion tienen que
         subir en ese orden, y ordenar por createdAt seria confiar en que
         dos escrituras nunca caigan en el mismo milisegundo.

         Ojo: la clave de idempotencia del servidor NO es esta, es el campo
         'id' de cada operacion, que sigue siendo un UUID (§5.1). 'orden' es
         la posicion en la cola de este equipo y no viaja a ningun lado. */
      db.createObjectStore(STORES.OUTBOX, { keyPath: 'orden', autoIncrement: true });
    }
  }
}

/* ------------------------------------------------------------
   3. PUENTE PROMESA
   ------------------------------------------------------------
   IndexedDB es de la epoca de los callbacks: cada operacion
   devuelve un objeto con .onsuccess y .onerror en vez de una
   promesa. Este helper envuelve una de esas solicitudes en una
   promesa, para poder usar async/await en todo el resto del
   archivo y que se lea como codigo moderno.
   ------------------------------------------------------------ */
function promesa(solicitud) {
  return new Promise((resolve, reject) => {
    solicitud.onsuccess = () => resolve(solicitud.result);
    solicitud.onerror = () => reject(solicitud.error);
  });
}

/* ------------------------------------------------------------
   4. CRUD GENERICO
   ------------------------------------------------------------
   Operaciones que sirven para cualquier almacen. Todas reciben el
   nombre del store como primer argumento.

   Nota sobre transacciones: en IndexedDB toda operacion ocurre
   dentro de una "transaction". Una transaccion se auto-cierra sola
   apenas el navegador se queda sin trabajo pendiente que hacerle,
   asi que hay que emitir las operaciones de inmediato, sin poner un
   await en el medio que la deje "vacia" y la cierre antes de tiempo.
   Por eso en las escrituras resolvemos con tx.oncomplete: es el
   momento en que el navegador confirma que los datos quedaron
   realmente guardados en disco (commit), no solo aceptados.
   ------------------------------------------------------------ */

// LECTURA — resolvemos apenas la solicitud responde.
export async function obtener(store, id) {
  const db = await abrir();
  const tx = db.transaction(store, 'readonly');
  return promesa(tx.objectStore(store).get(id));
}

export async function obtenerTodos(store) {
  const db = await abrir();
  const tx = db.transaction(store, 'readonly');
  return promesa(tx.objectStore(store).getAll());
}

// Trae todos los registros cuyo indice coincide con 'valor'.
// Ej: buscarPorIndice(STORES.PRODUCTOS, 'bandId', idBanda).
export async function buscarPorIndice(store, indice, valor) {
  const db = await abrir();
  const tx = db.transaction(store, 'readonly');
  return promesa(tx.objectStore(store).index(indice).getAll(valor));
}

export async function contar(store) {
  const db = await abrir();
  const tx = db.transaction(store, 'readonly');
  return promesa(tx.objectStore(store).count());
}

// ESCRITURA — resolvemos con tx.oncomplete (commit confirmado).
// put() inserta si el id no existe y reemplaza si ya existe: sirve
// de alta y de edicion con la misma llamada.
export async function guardar(store, objeto) {
  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(objeto);
    tx.oncomplete = () => resolve(objeto);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function eliminar(store, id) {
  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/* Aplica un LOTE de altas, ediciones y bajas en UNA sola transaccion.
   ------------------------------------------------------------
   operaciones: [{ store, guardar: [objeto...], eliminar: [id...] }]

   Existe porque guardar() y eliminar() abren una transaccion CADA UNA. Un
   bucle que las llama N veces son N transacciones independientes: si la
   tercera falla, las dos primeras ya se confirmaron y quedan aplicadas.

   Donde eso duele de verdad es al sincronizar las tallas de un producto.
   La bitacora de movimientos se escribe DESPUES de guardar, asi que un
   guardado a medias dejaba unas tallas cambiadas, otras no, y ninguna
   linea en la bitacora — que es exactamente el cambio de stock invisible
   que movimientos.js existe para impedir.

   Acepta varios almacenes porque borrar un producto toca dos (el producto
   y sus variantes) y tampoco puede quedar por la mitad.

   Es tambien lo que usa el cierre de un evento: el evento con su conteo y
   el stock de cada variante en lo que se conto, todo junto. Hubo para eso
   una guardarConVariantes(store, registro, variantes) con su propia
   transaccion, que era este mismo lote con la forma fija — un registro
   aca, variantes alla, nada que borrar— y un solo llamador. */
export async function escribirLote(operaciones) {
  const nombres = [...new Set(operaciones.map((o) => o.store))];
  // Sin almacenes no hay nada que hacer, y db.transaction([]) es un error.
  if (nombres.length === 0) return;

  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(nombres, 'readwrite');

    for (const { store, guardar = [], eliminar = [] } of operaciones) {
      const almacen = tx.objectStore(store);
      for (const objeto of guardar) almacen.put(objeto);
      for (const id of eliminar) almacen.delete(id);
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/* Aplica lo que hicieron los OTROS equipos, en una sola transaccion.
   ------------------------------------------------------------
   escrituras: [{ store, guardar: [objeto...] }]  — igual que escribirLote
   deltas:     [{ variantId, delta }]             — el stock, que se SUMA
   cursor:     { clave, valor }                   — hasta donde se aplico

   Las tres cosas juntas y no en tres pasos, y el cursor es la razon. Lo
   que baja del servidor son operaciones (js/refresco.js): una venta de
   la otra caja es un delta, y sumar dos veces el mismo delta da otro
   numero. Lo unico que impide que eso pase es que el "ya apliqué hasta
   acá" se escriba en la MISMA transaccion que lo aplicado — si se
   escribiera despues, un corte de luz entremedio dejaria el stock
   movido y el cursor sin mover, y la proxima pasada volveria a moverlo.

   Es la misma jugada que el 'aplicada_en' del servidor, que tambien va
   adentro de la transaccion que aplica (servidor/aplicar.mjs).

   EL STOCK PUEDE QUEDAR NEGATIVO, y es a proposito (§4.16). Si esta caja
   vendio tres poleras que la app creia que no estaban, el numero real es
   -3 hasta que alguien cuente. Abortar acá seria negarse a registrar
   algo que ya paso en la otra caja — y lo que se perderia no es un
   numero incomodo sino la venta entera. La diferencia cae donde el
   proyecto ya decidio que las diferencias se ven: el conteo del cierre.

   Una variante que no esta se saltea: el delta habla de algo que este
   equipo todavia no tiene (un producto creado en la otra caja cuya
   operacion viene mas atras en el mismo lote, o que se omitio). Sin
   fila no hay stock que mover, y la fila va a llegar. */
export async function aplicarBajada({ escrituras = [], deltas = [], cursor = null } = {}) {
  const nombres = [...new Set([
    ...escrituras.map((e) => e.store),
    ...(deltas.length ? [STORES.VARIANTES] : []),
    ...(cursor ? [STORES.CONFIG] : []),
  ])];
  if (nombres.length === 0) return;

  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(nombres, 'readwrite');

    for (const { store, guardar = [] } of escrituras) {
      const almacen = tx.objectStore(store);
      for (const objeto of guardar) almacen.put(objeto);
    }

    if (deltas.length) {
      const storeVariantes = tx.objectStore(STORES.VARIANTES);
      for (const { variantId, delta } of deltas) {
        // Leer y escribir encadenados adentro de la transaccion, igual
        // que en guardarVenta: es lo que la mantiene viva y lo que hace
        // que dos deltas sobre la misma variante se sumen en vez de
        // pisarse.
        const lectura = storeVariantes.get(variantId);
        lectura.onsuccess = () => {
          const variante = lectura.result;
          if (!variante) return;
          storeVariantes.put({ ...variante, stock: variante.stock + delta });
        };
      }
    }

    if (cursor) tx.objectStore(STORES.CONFIG).put(cursor);

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/* ------------------------------------------------------------
   5. OPERACIONES DE DOMINIO
   ------------------------------------------------------------
   Consultas y escrituras que ya conocen la forma de nuestros datos.
   Son atajos legibles por encima del CRUD generico.
   ------------------------------------------------------------ */

// Relaciones "uno a muchos", resueltas via los indices de arriba.
export const productosDeBanda    = (bandId)   => buscarPorIndice(STORES.PRODUCTOS, 'bandId', bandId);
export const variantesDeProducto = (productId) => buscarPorIndice(STORES.VARIANTES, 'productId', productId);
export const ventasDeTurno       = (shiftId)  => buscarPorIndice(STORES.VENTAS, 'shiftId', shiftId);
export const itemsDeVenta        = (saleId)   => buscarPorIndice(STORES.ITEMS, 'saleId', saleId);
export const movimientosDeTurno  = (shiftId)  => buscarPorIndice(STORES.MOVIMIENTOS, 'shiftId', shiftId);

/* La bitacora de lo que se toco FUERA de un evento (SINCRONIZACION.md
   §11.3.d). Desde que el registro se escribe siempre —tambien editando
   el catalogo entre tocatas— esas lineas llevan shiftId en null.

   Y va por recorrido y no por indice, que es lo unico interesante de
   esta linea: un indice de IndexedDB SE SALTEA las filas cuya clave es
   null, porque null no es una clave valida. O sea que
   buscarPorIndice(..., 'shiftId', null) no devuelve nada y nunca podria:
   la consulta que uno escribiria primero es la unica que no funciona.

   Las alternativas eran peores. Guardar un shiftId de mentira —una
   cadena centinela tipo 'sin-evento'— metería un id inventado en el
   payload que sube al servidor, donde esa columna es un uuid con
   foreign key. Y un indice aparte sobre un campo derivado seria un
   campo mas que mantener sincronizado para acelerar una lista que tiene
   decenas de filas, no millones. */
export async function movimientosSinTurno() {
  const todos = await obtenerTodos(STORES.MOVIMIENTOS);
  return todos.filter((m) => m.shiftId == null);
}

/* ------------------------------------------------------------
   CONFIGURACION (clave/valor)
   ------------------------------------------------------------
   Ajustes de la app, no datos del evento. Se guardan en su propio
   almacen para que no se mezclen con las ventas ni entren al respaldo.
   ------------------------------------------------------------ */

export async function guardarConfig(clave, valor) {
  await guardar(STORES.CONFIG, { clave, valor });
  return valor;
}

export async function leerConfig(clave) {
  const registro = await obtener(STORES.CONFIG, clave);
  return registro?.valor;
}

/* Reemplaza TODO el contenido de la base por el de un respaldo.
   ------------------------------------------------------------
   Vacia cada almacen y vuelve a llenarlo, todo en UNA transaccion que
   abarca los seis. Es la misma idea de la venta atomica, pero aplicada
   a la restauracion: si algo falla a mitad, la base queda como estaba.

   Sin esto, un respaldo corrupto o un corte de luz a mitad podrian
   dejar la base con la mitad de los datos viejos y la mitad nuevos, que
   es peor que cualquiera de los dos estados completos. */
export async function reemplazarTodo(porStore) {
  const db = await abrir();
  // Solo los almacenes de datos: 'config' no se toca, para no perder la
  // carpeta del respaldo automático al restaurar.
  const nombres = ALMACENES_DATOS;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(nombres, 'readwrite');

    for (const nombre of nombres) {
      const store = tx.objectStore(nombre);
      store.clear();
      for (const registro of porStore[nombre] ?? []) store.put(registro);
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/* Guarda una venta COMPLETA de forma atomica: la cabecera, todas sus
   lineas, Y el movimiento de stock de cada variante, en UNA sola
   transaccion sobre tres almacenes.

   Esta es la operacion mas importante de la caja. La atomicidad
   significa que si algo falla a mitad de camino (la app se cierra,
   el disco se llena, se corta la luz del notebook), IndexedDB
   descarta TODO el bloque. Nunca queda una venta sin sus items, ni
   items sueltos, ni —lo mas importante— stock descontado por una
   venta que no se registro. O entra todo, o no entra nada.

   ------------------------------------------------------------
   Por que 'movimientos' son DELTAS y no variantes ya calculadas:

   Antes ventas.js leia el stock, le restaba, y pasaba la variante
   entera para guardar. El problema es que la lectura ocurria en OTRA
   transaccion, asi que entre leer y escribir cabia otra venta. Dos
   cobros casi simultaneos leian los mismos 5, los dos escribian 4, y
   se perdia un descuento: la app registraba dos ventas y el stock
   bajaba una sola unidad. Al cerrar, el dinero faltaba y el inventario
   cuadraba — un descuadre sin ninguna pista que lo explicara.

   Pasando el delta (−2, +1) la lectura y la escritura ocurren las dos
   ACA ADENTRO, en la misma transaccion. IndexedDB serializa las
   transacciones readwrite sobre un mismo almacen, asi que la segunda
   lee lo que dejo la primera. El stock no se puede perder.

   movimientos: [{ variantId, delta, nombre }]. El signo hace el
   trabajo: negativo al vender, positivo al anular. 'nombre' es solo
   para poder redactar el error si no alcanza el stock.

   ------------------------------------------------------------
   El cuarto argumento, 'bandeja', son las operaciones que hay que subir
   (ver operaciones.js). Entran en ESTA transaccion y no en una aparte a
   proposito: es el mismo argumento que ya justifica la atomicidad de la
   venta, corrido un casillero. Si la venta se confirmara y la operacion
   no, la venta existiria en este equipo y no se subiria NUNCA — y nadie
   se enteraria, porque en pantalla se veria perfecta. Un fallo entre las
   dos escrituras no puede dejarlas desparejas (SINCRONIZACION.md §4.5).
   ------------------------------------------------------------ */
export async function guardarVenta(venta, items, movimientos = [], bandeja = [], { permitirNegativo = false } = {}) {
  const db = await abrir();
  return new Promise((resolve, reject) => {
    // La transaccion abarca los cuatro almacenes a la vez: esa es la
    // condicion para que todos se confirmen o se descarten juntos.
    const tx = db.transaction(
      [STORES.VENTAS, STORES.ITEMS, STORES.VARIANTES, STORES.OUTBOX],
      'readwrite'
    );

    /* Si el stock no alcanza abortamos la transaccion entera, y con ella
       la venta. Guardamos el motivo en una variable porque tx.error queda
       en null cuando el abort lo pedimos nosotros: sin esto, el error que
       le llega a la pantalla seria un null sin explicacion. */
    let motivoAborto = null;

    tx.objectStore(STORES.VENTAS).put(venta);

    const storeItems = tx.objectStore(STORES.ITEMS);
    for (const item of items) storeItems.put(item);

    /* Sin 'orden' en el objeto, el generador de claves del almacen le pone
       el siguiente numero y lo escribe adentro. Por eso las operaciones se
       encolan solas, en el orden en que se emiten. */
    const storeBandeja = tx.objectStore(STORES.OUTBOX);
    for (const operacion of bandeja) storeBandeja.put(operacion);

    /* Leer y escribir encadenados dentro de la transaccion. Encadenar una
       escritura desde el onsuccess de una lectura es justamente lo que
       mantiene viva la transaccion: solo se cierra cuando no le queda
       trabajo pendiente. */
    const storeVariantes = tx.objectStore(STORES.VARIANTES);
    for (const { variantId, delta, nombre } of movimientos) {
      const lectura = storeVariantes.get(variantId);
      lectura.onsuccess = () => {
        const variante = lectura.result;
        // La variante se borro (se elimino el producto): no hay stock que
        // mover, pero la venta o la anulacion igual valen.
        if (!variante) return;

        const stock = variante.stock + delta;
        /* Sin stock ya no se bloquea: se pregunta (§4.16), y quien
           contesta que si llega hasta aca con permitirNegativo. Con dos
           cajas sobre la misma pila el numero de la app deja de ser la
           verdad —la verdad es la pila que la persona tiene delante— y
           negarse a cobrar algo que esta fisicamente ahi, con gente
           esperando, es peor que un numero negativo. La diferencia cae
           en el conteo del cierre, que es donde este proyecto ya decidio
           que las diferencias se ven en vez de taparse.

           La guarda se queda para el camino que NO paso por esa
           pregunta: registrarVenta la revisa antes y esto es la ultima
           red, la que atrapa dos cobros casi simultaneos de la misma
           talla (la lectura de arriba vive adentro de la transaccion
           justamente por eso). */
        if (stock < 0 && !permitirNegativo) {
          motivoAborto = `Stock insuficiente de ${nombre ?? 'un producto'}: quedan ${variante.stock}.`;
          tx.abort();
          return;
        }
        storeVariantes.put({ ...variante, stock });
      };
    }

    tx.oncomplete = () => resolve(venta);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(motivoAborto ? new Error(motivoAborto) : tx.error);
  });
}
