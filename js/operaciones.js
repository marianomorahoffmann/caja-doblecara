/* OPERACIONES.JS — la cola de lo que hay que subir.

   Cada escritura que importa (venta, anulación, bitácora, inventario,
   packs, efectivo, vida del evento) deja una operación acá, en la misma transacción que el dato.
   Se manda qué se hizo, no cómo quedó. El 'id' es la clave de
   idempotencia del servidor; 'orden' (autoincremental) el orden de subida. */


import * as db from './db.js';
import { TIPOS } from './tipos-de-operacion.js';

const STORE = db.STORES.OUTBOX;

export { TIPOS };

function crear({ tipo, shiftId = null, payload }) {
  return {
    id: db.crearId(),
    tipo,
    shiftId,
    payload,
    createdAt: new Date().toISOString(),
  };
}

export const deVenta = (venta, items) => crear({
  tipo: TIPOS.VENTA,
  shiftId: venta.shiftId,
  payload: { venta, items },
});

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

export const deMovimiento = (movimiento) => crear({
  tipo: TIPOS.MOVIMIENTO,
  shiftId: movimiento.shiftId,
  payload: { movimiento },
});

// El inventario lleva el evento en 'shiftId': así el servidor puede crear la
// fila del evento si la banda llega primero.
export const deBanda = (banda) => crear({
  tipo: TIPOS.BANDA,
  shiftId: banda.shiftId,
  payload: { banda },
});

export const deBandaEliminada = (banda) => crear({
  tipo: TIPOS.BANDA_ELIMINADA,
  shiftId: banda.shiftId,
  payload: { bandId: banda.id },
});

export const deProducto = (producto, shiftId) => crear({
  tipo: TIPOS.PRODUCTO,
  shiftId,
  payload: { producto },
});

export const deProductoEliminado = (producto, shiftId) => crear({
  tipo: TIPOS.PRODUCTO_ELIMINADO,
  shiftId,
  payload: { productId: producto.id },
});

// Las variantes viajan en deltas de stock, que se suman del otro lado:
// dos cajas tocando la misma talla no se pisan.
export const deVariantes = ({ productId, altas, deltas }, shiftId) => crear({
  tipo: TIPOS.VARIANTES,
  shiftId,
  payload: { productId, altas, deltas },
});

export const dePack = (pack) => crear({
  tipo: TIPOS.PACK,
  shiftId: pack.shiftId,
  payload: { pack },
});

export const dePackEliminado = (pack) => crear({
  tipo: TIPOS.PACK_ELIMINADO,
  shiftId: pack.shiftId,
  payload: { packId: pack.id },
});

export const deMovimientoDeCaja = (movimiento) => crear({
  tipo: TIPOS.CAJA_MOVIMIENTO,
  shiftId: movimiento.shiftId,
  payload: { movimiento },
});

export const deCreacionDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_CREADO,
  shiftId: turno.id,
  payload: { turno },
});

export const deDatosDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_DATOS,
  shiftId: turno.id,
  payload: { title: turno.title, date: turno.date },
});

export const deAperturaDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_ABIERTO,
  shiftId: turno.id,
  payload: { turno },
});

export const deCierreDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_CERRADO,
  shiftId: turno.id,
  payload: {
    closedAt: turno.closedAt,
    countedCash: turno.countedCash,
    difference: turno.difference,
    closingStock: turno.closingStock,
    cardFeePct: turno.cardFeePct,
  },
});

export const deReaperturaDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_REABIERTO,
  shiftId: turno.id,
  payload: { reabiertoEn: new Date().toISOString() },
});

export const deEliminacionDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_ELIMINADO,
  shiftId: turno.id,
  payload: {},
});

export const deComisionDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_COMISION,
  shiftId: turno.id,
  payload: { cardFeePct: turno.cardFeePct, corregidoEn: new Date().toISOString() },
});

// Para meter en un db.escribirLote, junto al dato que la generó.
export const paraLote = (operaciones) => ({ store: STORE, guardar: operaciones });

export const pendientes = () => db.obtenerTodos(STORE);

export const cuantasPendientes = () => db.contar(STORE);

export const descartar = (ordenes) =>
  db.escribirLote([{ store: STORE, eliminar: ordenes }]);
