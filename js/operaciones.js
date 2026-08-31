/* ============================================================
   OPERACIONES.JS — La bandeja de salida
   ------------------------------------------------------------
   Todo lo que este equipo hace y que el servidor tiene que enterarse
   pasa por acá. Este archivo define QUÉ se manda; el motor de envío
   (que llega después) define cuándo y cómo.

   ------------------------------------------------------------
   Lo que viaja son OPERACIONES, no filas
   ------------------------------------------------------------
   La app no manda "cómo quedó el stock" sino "qué se hizo". Es la
   decisión de la que cuelga todo lo demás (SINCRONIZACION.md §4.2), y
   el motivo cabe en un ejemplo. Dos cajas offline toda la noche sobre
   diez poleras:

     A vende 4 y cree que quedan 6. B vende 5 y cree que quedan 5.
     En la caja hay 1.
     Al subir: 10 − 4 − 5 = 1. Correcto.

   Si viajaran filas, el último en subir pisaría al otro y se perdería
   media noche de ventas sin que nadie se entere. Los valores absolutos
   se pisan; los deltas se suman.

   No hubo que inventar un modelo nuevo: db.guardarVenta y
   db.escribirLote ya tienen exactamente esa forma. Lo único que faltaba
   era persistirla.

   ------------------------------------------------------------
   Tres tipos, no siete
   ------------------------------------------------------------
   El acuerdo escribía STOCK_DELTA y PRECIO como tipos propios. Acá van
   los dos —y el alta, la baja y el cambio de nombre— adentro de un solo
   tipo MOVIMIENTO, porque para el servidor son todos el mismo trabajo:
   guardar una línea de bitácora. El tipo real sigue estando, dentro del
   payload, que es donde lo lee quien lo necesita. Cinco tipos que se
   atienden con el mismo código son un solo tipo con un campo.

   ------------------------------------------------------------
   Por ahora la bitácora se archiva, no se aplica
   ------------------------------------------------------------
   Un Movement guarda snapshots (productName, bandName, talla) y ningún
   id, a propósito: el caso que más interesa auditar —se creó y se
   borró— dejaría ids apuntando a la nada. La consecuencia es que un
   movimiento de stock no dice a qué VARIANTE hay que aplicárselo.

   Hoy no importa: el catálogo todavía no vive en el servidor, así que
   lo único que se espera de estas operaciones es que no se pierdan. El
   día que el catálogo baje (Fase 3) va a hacer falta que el movimiento
   lleve también su variantId. Está anotado en SINCRONIZACION.md §10.
   ============================================================ */

import * as db from './db.js';

const STORE = db.STORES.OUTBOX;

/* Los tipos que el servidor sabe atender. Es una lista corta y tiene que
   serlo: cada valor nuevo es código nuevo del otro lado. */
export const TIPOS = {
  VENTA:      'VENTA',       // se registró una venta, con sus líneas
  ANULACION:  'ANULACION',   // una venta ya subida se anuló
  MOVIMIENTO: 'MOVIMIENTO',  // una línea de la bitácora del catálogo
};

/* ------------------------------------------------------------
   Armar una operación
   ------------------------------------------------------------
   Estas funciones NO escriben nada. Devuelven el objeto para que lo
   escriba la transacción que guarda el dato — que es justamente la
   condición que hace que no puedan quedar desparejos (§4.5).
   ------------------------------------------------------------ */

function crear({ tipo, shiftId = null, payload }) {
  return {
    /* La clave de idempotencia del servidor (§5.1): allá el insert es
       ON CONFLICT (id) DO NOTHING, así que reintentar una subida que se
       cortó a mitad no duplica nada.

       Es un UUID NUEVO por operación, no el id del dato. Si fuera el
       saleId, la anulación de una venta chocaría con la venta misma y el
       servidor descartaría una de las dos en silencio. */
    id: db.crearId(),
    tipo,
    /* El evento va afuera del payload además de adentro: el servidor lo
       necesita como columna para poder pedir "las operaciones de este
       evento" sin abrir el jsonb de cada fila. */
    shiftId,
    payload,
    /* El reloj de ESTE equipo, y no vale como orden. El orden oficial lo
       decide el servidor cuando recibe (§5.1). Esta fecha es para
       mostrar: el informe es cronológico. Dos relojes de dos equipos
       nunca van a coincidir y no hace falta que lo hagan. */
    createdAt: new Date().toISOString(),
  };
}

/* Una venta, con sus líneas adentro. Van juntas porque juntas se
   guardaron: mandarlas por separado abriría la posibilidad de una venta
   sin líneas del otro lado, que es el mismo agujero que db.guardarVenta
   cierra de este lado.

   Se manda la venta entera, sin recortar. Los SaleItem ya llevan sus
   snapshots (productName, bandName, unitPrice, productType), así que la
   operación es autosuficiente: el servidor puede materializarla sin
   tener el catálogo, que hoy no tiene. */
export const deVenta = (venta, items) => crear({
  tipo: TIPOS.VENTA,
  shiftId: venta.shiftId,
  payload: { venta, items },
});

/* Una anulación manda SOLO los campos que cambian, no la venta corregida.
   Es la misma regla de arriba: si mandara la venta entera y otro equipo
   hubiera tocado algo, la pisaría. Así el servidor marca lo que hay que
   marcar y no toca nada más. */
export const deAnulacion = (venta) => crear({
  tipo: TIPOS.ANULACION,
  shiftId: venta.shiftId,
  payload: {
    saleId: venta.id,
    voidedAt: venta.voidedAt,
    voidReason: venta.voidReason,
    refunds: venta.refunds,
  },
});

// Una línea de bitácora, tal cual se guardó.
export const deMovimiento = (movimiento) => crear({
  tipo: TIPOS.MOVIMIENTO,
  shiftId: movimiento.shiftId,
  payload: { movimiento },
});

/* Envuelve operaciones para meterlas en un db.escribirLote. Existe para
   que los módulos que la usan no tengan que nombrar el almacén: si un día
   la bandeja cambia de forma, cambia acá y en ningún otro lado. */
export const paraLote = (operaciones) => ({ store: STORE, guardar: operaciones });

/* ------------------------------------------------------------
   Lectura
   ------------------------------------------------------------ */

/* Las que faltan subir, en el orden en que se hicieron. getAll() sobre un
   almacén con clave autoincremental ya devuelve en orden de clave, que es
   el orden de la cola. */
export const pendientes = () => db.obtenerTodos(STORE);

// Cuántas faltan. Es el número que el panel muestra como "sin subir".
export const cuantasPendientes = () => db.contar(STORE);

/* Saca de la bandeja las que ya están en el servidor.

   Se llama DESPUÉS de que el servidor confirmó, nunca antes. Si el
   proceso muere entre una cosa y la otra, esas operaciones se vuelven a
   mandar en la próxima pasada y allá se descartan por id (§5.1). El
   orden es ese porque el error tolerable es subir dos veces; perder una
   venta no lo es.

   Van todas en una transacción, no de a una: media bandeja borrada
   dejaría al equipo reenviando un pedazo del lote sin razón. */
export const descartar = (ordenes) =>
  db.escribirLote([{ store: STORE, eliminar: ordenes }]);
