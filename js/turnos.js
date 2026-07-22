/* ============================================================
   TURNOS.JS — Dominio: turnos (shifts)
   ------------------------------------------------------------
   Un turno agrupa las ventas de una jornada. Sirve para dos cosas:

   1. Saber qué se vendió y cuándo (el detalle fino se revisa después
      en el Excel; acá solo se registra).
   2. Cuadrar el efectivo: se declara cuánta plata hay al abrir, y al
      cerrar se calcula cuánta debería haber y se compara con lo
      contado.

   El cálculo del efectivo es lo único con algo de sutileza:

     esperado = inicial + cobrado en efectivo − devuelto en efectivo

   Ojo con "cobrado en efectivo": suma TODAS las ventas, incluidas las
   que después se anularon, porque esa plata sí entró físicamente al
   cajón. Lo que salió se descuenta aparte, según con qué medio se hizo
   cada devolución. Por eso una venta cobrada en efectivo y devuelta por
   transferencia deja la plata en la caja, y el número igual cuadra.
   ============================================================ */

import * as db from './db.js';

const STORE = db.STORES.TURNOS;

/* ------------------------------------------------------------
   Apertura y cierre
   ------------------------------------------------------------ */

// Abre un turno declarando cuánto efectivo hay en la caja al empezar
// (la plata para dar vuelto).
export async function abrirTurno({ openingFloat = 0 } = {}) {
  const monto = Number(openingFloat);
  if (!Number.isFinite(monto) || monto < 0) {
    throw new Error('El efectivo inicial debe ser un número mayor o igual a 0.');
  }

  const turno = {
    id: db.crearId(),
    openedAt: new Date().toISOString(),
    closedAt: null,        // null = abierto
    openingFloat: monto,
    countedCash: null,     // lo que se contó al cerrar
    difference: null,      // contado − esperado
    notes: null,
  };
  await db.guardar(STORE, turno);
  return turno;
}

/* Todos los eventos, del más reciente al más viejo. Es lo que se lista en
   la primera pantalla para poder revisar un evento pasado. */
export async function listarTurnos() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

export const obtenerTurno = (id) => db.obtener(STORE, id);

/* Devuelve el turno abierto, o null si no hay ninguno.
   A diferencia de la Etapa 4, esto ya NO abre un turno solo: la apertura
   es un acto deliberado, porque es donde se declara el efectivo inicial. */
export async function turnoAbierto() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.find((t) => t.closedAt == null) ?? null;
}

/* Igual que turnoAbierto, pero si no hay ninguno abre uno con efectivo
   inicial 0. Lo usa la caja para no bloquear una venta si alguien se
   olvidó de abrir el turno: en pleno evento, con gente esperando, negarse
   a vender sería peor. El efectivo inicial se puede corregir después
   desde la pantalla de Turno, mientras siga abierto. */
export async function turnoActual() {
  return (await turnoAbierto()) ?? abrirTurno({ openingFloat: 0 });
}

// Corrige el efectivo inicial de un turno todavía abierto.
export async function ajustarEfectivoInicial(id, openingFloat) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El turno ya no existe.');
  if (turno.closedAt) throw new Error('El turno ya está cerrado.');

  const monto = Number(openingFloat);
  if (!Number.isFinite(monto) || monto < 0) {
    throw new Error('El efectivo inicial debe ser un número mayor o igual a 0.');
  }

  const actualizado = { ...turno, openingFloat: monto };
  await db.guardar(STORE, actualizado);
  return actualizado;
}

/* Cierra el turno guardando cuánto efectivo se contó y la diferencia
   contra lo esperado. Guardar la diferencia (y no recalcularla después)
   deja constancia de cómo cerró la caja ese día. */
export async function cerrarTurno(id, { countedCash }) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El turno ya no existe.');
  if (turno.closedAt) throw new Error('El turno ya está cerrado.');

  const contado = Number(countedCash);
  if (!Number.isFinite(contado) || contado < 0) {
    throw new Error('El efectivo contado debe ser un número mayor o igual a 0.');
  }

  const resumen = await resumenTurno(turno);

  const cerrado = {
    ...turno,
    closedAt: new Date().toISOString(),
    countedCash: contado,
    difference: contado - resumen.efectivoEsperado,
  };
  await db.guardar(STORE, cerrado);
  return { turno: cerrado, resumen };
}

/* ------------------------------------------------------------
   resumenTurno — los números del turno
   ------------------------------------------------------------
   Devuelve todo lo que la pantalla necesita mostrar:
     ventas / anuladas   — las ventas del turno, separadas
     totalVendido        — neto, sin contar las anuladas
     porMedio            — { METODO: { cobrado, devuelto, neto } }
     efectivoEsperado    — cuánta plata debería haber en el cajón
   ------------------------------------------------------------ */
export async function resumenTurno(turno) {
  const ventas = await db.ventasDeTurno(turno.id);
  // Más recientes primero: al anular buscás la última, no la primera.
  ventas.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  /* A cada venta le colgamos sus líneas, para poder desplegar el detalle
     de qué se vendió sin volver a consultar al abrirlo. Se piden en
     paralelo; son consultas locales por índice, así que es barato. */
  const todas = await Promise.all(ventas.map(async (venta) => ({
    ...venta,
    items: await db.itemsDeVenta(venta.id),
  })));

  const anuladas = todas.filter((v) => v.voidedAt);
  const activas = todas.filter((v) => !v.voidedAt);

  const porMedio = {};
  const sumar = (metodo, campo, monto) => {
    porMedio[metodo] ??= { cobrado: 0, devuelto: 0, neto: 0 };
    porMedio[metodo][campo] += monto;
  };

  // Cobrado: de TODAS las ventas (la plata entró, aunque después se anule).
  for (const venta of todas) {
    for (const pago of venta.payments ?? []) sumar(pago.method, 'cobrado', pago.amount);
  }
  // Devuelto: solo de las anuladas, según el medio de cada devolución.
  for (const venta of anuladas) {
    for (const dev of venta.refunds ?? []) sumar(dev.method, 'devuelto', dev.amount);
  }
  for (const metodo of Object.keys(porMedio)) {
    porMedio[metodo].neto = porMedio[metodo].cobrado - porMedio[metodo].devuelto;
  }

  const efectivo = porMedio.EFECTIVO ?? { cobrado: 0, devuelto: 0, neto: 0 };

  return {
    ventas: activas,
    anuladas,
    todas,
    totalVendido: activas.reduce((s, v) => s + v.total, 0),
    totalAnulado: anuladas.reduce((s, v) => s + v.total, 0),
    porMedio,
    efectivoCobrado: efectivo.cobrado,
    efectivoDevuelto: efectivo.devuelto,
    efectivoEsperado: turno.openingFloat + efectivo.cobrado - efectivo.devuelto,
  };
}
