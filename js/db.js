/* DB.JS — la única puerta a IndexedDB.

   Guarda la copia de la cuenta (eventos con su inventario, ventas,
   bitácora, packs y movimientos de efectivo), la
   cola de operaciones sin subir y la configuración de este equipo. Toda
   escritura que deja una operación en la cola la deja en la MISMA
   transacción que el dato: o entran los dos o ninguno. */

const DB_NOMBRE = 'caja-doblecara';
const DB_VERSION = 6;

export const STORES = {
  BANDAS:      'bands',       // cada una de un evento (shiftId)
  PRODUCTOS:   'products',
  VARIANTES:   'variants',
  PACKS:       'packs',
  TURNOS:      'shifts',      // los eventos
  VENTAS:      'sales',
  ITEMS:       'saleItems',
  MOVIMIENTOS: 'movements',   // la bitácora
  CAJA:        'cashMovements', // efectivo que entra o sale sin ser venta
  CONFIG:      'config',      // clave/valor de este equipo: sesión, id, ajustes
  OUTBOX:      'outbox',      // la cola de operaciones sin subir
};

// La copia de la cuenta: lo que se reemplaza al sincronizar.
export const ALMACENES_DATOS = [
  STORES.BANDAS, STORES.PRODUCTOS, STORES.VARIANTES, STORES.PACKS,
  STORES.TURNOS, STORES.VENTAS, STORES.ITEMS, STORES.MOVIMIENTOS, STORES.CAJA,
];

export function crearId() {
  return crypto.randomUUID();
}

let _promesaDB = null;

export function abrir() {
  if (_promesaDB) return _promesaDB;

  _promesaDB = new Promise((resolve, reject) => {
    const solicitud = indexedDB.open(DB_NOMBRE, DB_VERSION);

    solicitud.onupgradeneeded = (evento) => {
      migrar(solicitud.result, evento.oldVersion, solicitud.transaction);
    };

    solicitud.onsuccess = () => {
      const db = solicitud.result;
      // Otra pestaña con una versión nueva necesita que esta suelte la base.
      db.onversionchange = () => db.close();
      resolve(db);
    };

    solicitud.onerror = () => reject(solicitud.error);
    solicitud.onblocked = () => {
      console.warn('Apertura bloqueada: hay otra pestaña con una versión anterior abierta.');
    };
  });

  return _promesaDB;
}

// Sin break a propósito: una base vieja pasa por todos los pasos que le faltan.
function migrar(db, versionVieja, tx) {
  switch (versionVieja) {
    case 0: {
      const bandas = db.createObjectStore(STORES.BANDAS, { keyPath: 'id' });
      bandas.createIndex('slug', 'slug', { unique: true });

      const productos = db.createObjectStore(STORES.PRODUCTOS, { keyPath: 'id' });
      productos.createIndex('bandId', 'bandId', { unique: false });
      productos.createIndex('slug', 'slug', { unique: true });

      const variantes = db.createObjectStore(STORES.VARIANTES, { keyPath: 'id' });
      variantes.createIndex('productId', 'productId', { unique: false });

      const turnos = db.createObjectStore(STORES.TURNOS, { keyPath: 'id' });
      turnos.createIndex('openedAt', 'openedAt', { unique: false });

      const ventas = db.createObjectStore(STORES.VENTAS, { keyPath: 'id' });
      ventas.createIndex('shiftId', 'shiftId', { unique: false });
      ventas.createIndex('createdAt', 'createdAt', { unique: false });

      const items = db.createObjectStore(STORES.ITEMS, { keyPath: 'id' });
      items.createIndex('saleId', 'saleId', { unique: false });
      items.createIndex('productId', 'productId', { unique: false });
      items.createIndex('bandId', 'bandId', { unique: false });
    }

    case 1: {
      db.createObjectStore(STORES.CONFIG, { keyPath: 'clave' });
    }

    case 2: {
      const movimientos = db.createObjectStore(STORES.MOVIMIENTOS, { keyPath: 'id' });
      movimientos.createIndex('shiftId', 'shiftId', { unique: false });
      movimientos.createIndex('createdAt', 'createdAt', { unique: false });
    }

    case 3: {
      // Autoincremental a propósito: la cola necesita un orden, no un id.
      db.createObjectStore(STORES.OUTBOX, { keyPath: 'orden', autoIncrement: true });
    }

    case 4: {
      // Los slugs dejan de ser únicos: dos equipos sin señal pueden crear la
      // misma banda, y un índice único haría fallar el reemplazo de la copia.
      // La unicidad la sigue revisando el dominio (bandas.js, productos.js).
      for (const nombre of [STORES.BANDAS, STORES.PRODUCTOS]) {
        const almacen = tx.objectStore(nombre);
        almacen.deleteIndex('slug');
        almacen.createIndex('slug', 'slug', { unique: false });
      }
    }

    case 5: {
      // El inventario pasa a ser de cada evento. El catálogo de antes no es
      // de ninguno: se vacía, y la próxima sincronización trae lo que hay.
      const bandas = tx.objectStore(STORES.BANDAS);
      bandas.createIndex('shiftId', 'shiftId', { unique: false });
      bandas.clear();
      tx.objectStore(STORES.PRODUCTOS).clear();
      tx.objectStore(STORES.VARIANTES).clear();

      const packs = db.createObjectStore(STORES.PACKS, { keyPath: 'id' });
      packs.createIndex('shiftId', 'shiftId', { unique: false });

      const caja = db.createObjectStore(STORES.CAJA, { keyPath: 'id' });
      caja.createIndex('shiftId', 'shiftId', { unique: false });
    }
  }
}

function promesa(solicitud) {
  return new Promise((resolve, reject) => {
    solicitud.onsuccess = () => resolve(solicitud.result);
    solicitud.onerror = () => reject(solicitud.error);
  });
}

// Avisa cuando una transacción que escribió en la cola terminó, para que la
// sincronización suba enseguida en vez de esperar su próxima pasada.
const oyentesCola = new Set();
export function alEscribirCola(fn) { oyentesCola.add(fn); }
const avisarCola = () => oyentesCola.forEach((fn) => fn());

function terminar(tx, resolve, reject, valor, { tocaCola = false, motivo = () => null } = {}) {
  tx.oncomplete = () => {
    resolve(valor);
    if (tocaCola) avisarCola();
  };
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => {
    const m = motivo();
    reject(m ? new Error(m) : tx.error);
  };
}

export async function obtener(store, id) {
  const db = await abrir();
  return promesa(db.transaction(store, 'readonly').objectStore(store).get(id));
}

export async function obtenerTodos(store) {
  const db = await abrir();
  return promesa(db.transaction(store, 'readonly').objectStore(store).getAll());
}

export async function buscarPorIndice(store, indice, valor) {
  const db = await abrir();
  return promesa(db.transaction(store, 'readonly').objectStore(store).index(indice).getAll(valor));
}

export async function contar(store) {
  const db = await abrir();
  return promesa(db.transaction(store, 'readonly').objectStore(store).count());
}

export async function guardar(store, objeto) {
  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(objeto);
    terminar(tx, resolve, reject, objeto);
  });
}

/* Varias escrituras en una sola transacción. 'operaciones' es una lista de
   { store, guardar: [objetos], eliminar: [ids] }. */
export async function escribirLote(operaciones) {
  const nombres = [...new Set(operaciones.map((o) => o.store))];
  if (nombres.length === 0) return;

  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(nombres, 'readwrite');
    for (const { store, guardar = [], eliminar = [] } of operaciones) {
      const almacen = tx.objectStore(store);
      for (const objeto of guardar) almacen.put(objeto);
      for (const id of eliminar) almacen.delete(id);
    }
    terminar(tx, resolve, reject, undefined, {
      tocaCola: operaciones.some((o) => o.store === STORES.OUTBOX && o.guardar?.length),
    });
  });
}

export const bandasDeTurno       = (shiftId)   => buscarPorIndice(STORES.BANDAS, 'shiftId', shiftId);
export const productosDeBanda    = (bandId)    => buscarPorIndice(STORES.PRODUCTOS, 'bandId', bandId);
export const variantesDeProducto = (productId) => buscarPorIndice(STORES.VARIANTES, 'productId', productId);
export const ventasDeTurno       = (shiftId)   => buscarPorIndice(STORES.VENTAS, 'shiftId', shiftId);
export const itemsDeVenta        = (saleId)    => buscarPorIndice(STORES.ITEMS, 'saleId', saleId);
export const movimientosDeTurno  = (shiftId)   => buscarPorIndice(STORES.MOVIMIENTOS, 'shiftId', shiftId);
export const packsDeTurno        = (shiftId)   => buscarPorIndice(STORES.PACKS, 'shiftId', shiftId);
export const cajaDeTurno         = (shiftId)   => buscarPorIndice(STORES.CAJA, 'shiftId', shiftId);

export async function guardarConfig(clave, valor) {
  await guardar(STORES.CONFIG, { clave, valor });
  return valor;
}

export async function leerConfig(clave) {
  return (await obtener(STORES.CONFIG, clave))?.valor;
}

/* Reemplaza la copia de la cuenta con lo que bajó del servidor.

   Solo si la cola está vacía, y lo revisa adentro de la misma transacción:
   así ninguna venta puede colarse entre la revisión y el reemplazo. Si la
   cola tiene algo, no toca nada y devuelve false. */
export async function reemplazarCopia(porStore) {
  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...ALMACENES_DATOS, STORES.OUTBOX], 'readwrite');
    let reemplazada = false;

    const cuenta = tx.objectStore(STORES.OUTBOX).count();
    cuenta.onsuccess = () => {
      if (cuenta.result > 0) return;
      for (const nombre of ALMACENES_DATOS) {
        const almacen = tx.objectStore(nombre);
        almacen.clear();
        for (const registro of porStore[nombre] ?? []) almacen.put(registro);
      }
      reemplazada = true;
    };

    tx.oncomplete = () => resolve(reemplazada);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Al cerrar sesión: la copia y la cola se van, la configuración se queda.
export async function borrarCopia() {
  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...ALMACENES_DATOS, STORES.OUTBOX], 'readwrite');
    for (const nombre of [...ALMACENES_DATOS, STORES.OUTBOX]) tx.objectStore(nombre).clear();
    terminar(tx, resolve, reject);
  });
}

/* Una venta (o su anulación) entera: cabecera, líneas, stock y operación.

   'movimientos' son deltas de stock ({ variantId, delta, nombre }) que se
   leen y escriben adentro de la transacción: con la lectura afuera, dos
   cobros casi simultáneos leían el mismo stock y descontaban uno solo.
   Si el stock no alcanza y no se pidió permitirNegativo, no entra nada. */
export async function guardarVenta(venta, items, movimientos = [], bandeja = [], { permitirNegativo = false } = {}) {
  const db = await abrir();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [STORES.VENTAS, STORES.ITEMS, STORES.VARIANTES, STORES.OUTBOX],
      'readwrite'
    );
    let motivoAborto = null;

    tx.objectStore(STORES.VENTAS).put(venta);
    const storeItems = tx.objectStore(STORES.ITEMS);
    for (const item of items) storeItems.put(item);
    const storeBandeja = tx.objectStore(STORES.OUTBOX);
    for (const operacion of bandeja) storeBandeja.put(operacion);

    const storeVariantes = tx.objectStore(STORES.VARIANTES);
    for (const { variantId, delta, nombre } of movimientos) {
      const lectura = storeVariantes.get(variantId);
      lectura.onsuccess = () => {
        const variante = lectura.result;
        if (!variante) return;

        const stock = variante.stock + delta;
        if (stock < 0 && !permitirNegativo) {
          motivoAborto = `Stock insuficiente de ${nombre ?? 'un producto'}: quedan ${variante.stock}.`;
          tx.abort();
          return;
        }
        storeVariantes.put({ ...variante, stock });
      };
    }

    terminar(tx, resolve, reject, venta, { tocaCola: bandeja.length > 0, motivo: () => motivoAborto });
  });
}
