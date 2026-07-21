/* ============================================================
   TURNOS.JS — Dominio: turnos (shifts)
   ------------------------------------------------------------
   Un turno agrupa las ventas de una jornada; es lo que se liquida
   al cierre (Etapa 5). Por ahora la caja solo necesita una cosa de
   acá: saber a qué turno pegarle cada venta.

   Versión mínima a propósito. La apertura con fondo de caja, el
   cierre y la liquidación por banda son de la Etapa 5. Acá alcanza
   con "dame el turno abierto, y si no hay ninguno, abrí uno".
   ============================================================ */

import * as db from './db.js';

const STORE = db.STORES.TURNOS;

// Abre un turno nuevo. openingFloat es el fondo de caja inicial (la
// plata con la que se arranca para dar vuelto); por ahora 0.
export async function abrirTurno({ openingFloat = 0 } = {}) {
  const turno = {
    id: db.crearId(),
    openedAt: new Date().toISOString(),
    closedAt: null,       // null = abierto
    openingFloat,
    notes: null,
  };
  await db.guardar(STORE, turno);
  return turno;
}

/* Devuelve el turno abierto (el que tiene closedAt en null). Si no hay
   ninguno, abre uno. Así la caja puede vender sin obligar todavía a
   "abrir turno" a mano: eso llega, con su fondo de caja, en la Etapa 5. */
export async function turnoActual() {
  const turnos = await db.obtenerTodos(STORE);
  const abierto = turnos.find((t) => t.closedAt == null);
  return abierto ?? abrirTurno();
}
