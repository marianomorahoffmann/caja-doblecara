/* OPERACIONES.JS — la cola de lo que hay que subir.

   Cada escritura que importa (venta, anulación, bitácora, catálogo, vida
   del evento) deja una operación acá, en la misma transacción que el dato.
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

export const deBanda = (banda) => crear({
  tipo: TIPOS.BANDA,
  payload: { banda },
});

export const deProducto = (producto) => crear({
  tipo: TIPOS.PRODUCTO,
  payload: { producto },
});

// Las variantes viajan en deltas de stock, que se suman del otro lado:
// dos cajas tocando la misma talla no se pisan.
export const deVariantes = ({ productId, altas, deltas }) => crear({
  tipo: TIPOS.VARIANTES,
  payload: { productId, altas, deltas },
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

export const deVisiblesDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_VISIBLES,
  shiftId: turno.id,
  payload: {
    hiddenBands: turno.hiddenBands ?? [],
    hiddenProducts: turno.hiddenProducts ?? [],
  },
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
