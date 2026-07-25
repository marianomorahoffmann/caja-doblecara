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
import * as catalogo from './catalogo.js';

const STORE = db.STORES.TURNOS;

/* ------------------------------------------------------------
   Apertura y cierre
   ------------------------------------------------------------ */

/* Abre un evento: declara el efectivo inicial y FOTOGRAFÍA el stock.

   La foto (openingStock) es el punto de partida contra el que se compara
   al cerrar. No hay un formulario de conteo aparte: el stock que se
   fotografía es el que quedó cargado en el inventario, que la pantalla de
   apertura muestra para revisar y corregir antes de apretar el botón.

   Se guardan los nombres junto a cada cantidad, no solo el id: si mañana
   se borra un producto, el evento pasado tiene que seguir siendo legible.
   Es el mismo criterio de los snapshots de las ventas.

   El título es opcional: sin él, la lista de eventos cae de vuelta a la
   fecha para identificarlo. Es solo una etiqueta para ubicarse ("Feria
   de invierno"); no participa en ningún cálculo. */
export async function abrirTurno({ openingFloat = 0, title = '' } = {}) {
  const monto = Number(openingFloat);
  if (!Number.isFinite(monto) || monto < 0) {
    throw new Error('El efectivo inicial debe ser un número mayor o igual a 0.');
  }

  const inventario = await catalogo.variantesPlanas();

  const turno = {
    id: db.crearId(),
    openedAt: new Date().toISOString(),
    closedAt: null,        // null = abierto
    title: title.trim() || null,
    openingFloat: monto,
    countedCash: null,     // efectivo contado al cerrar
    difference: null,      // contado − esperado
    openingStock: inventario.map((v) => ({
      variantId: v.variantId,
      bandName: v.bandName,
      productName: v.productName,
      talla: v.etiquetaTalla,
      cantidad: v.stock,
    })),
    closingStock: null,    // se llena al cerrar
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
   Ojo: esto NO abre un turno solo. La apertura es un acto deliberado,
   porque es donde se declara el efectivo inicial y se fotografía el
   stock. Para el caso en que alguien se olvidó de abrirlo, ver
   turnoActual() acá abajo. */
export async function turnoAbierto() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.find((t) => t.closedAt == null) ?? null;
}

/* Igual que turnoAbierto, pero si no hay ninguno abre uno con efectivo
   inicial 0. Lo usa la caja para no bloquear una venta si alguien se
   olvidó de abrir el turno: en pleno evento, con gente esperando, negarse
   a vender sería peor. Ese 0 queda así hasta el cierre: el efectivo
   inicial no se puede corregir una vez que el evento arrancó, para que
   el arqueo compare siempre contra lo que realmente entró a la caja. */
export async function turnoActual() {
  return (await turnoAbierto()) ?? abrirTurno({ openingFloat: 0 });
}

/* Cierra el evento: guarda el efectivo contado y el conteo del inventario,
   con sus diferencias.

   Sobre el stock esperado: no hace falta calcularlo sumando ventas y
   devoluciones. El stock de cada variante YA se descuenta al vender y se
   devuelve al anular, así que lo que hay guardado en este momento ES lo
   esperado. Contra eso se compara lo contado.

   Después de cerrar, el stock de cada variante queda en lo CONTADO, no en
   lo esperado: lo que hay en la caja es lo que hay, y ese es el punto de
   partida real del próximo evento.

   conteoFinal: [{ variantId, contado }]. */
export async function cerrarTurno(id, { countedCash, conteoFinal = [] }) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (turno.closedAt) throw new Error('El evento ya está cerrado.');

  const contado = Number(countedCash);
  if (!Number.isFinite(contado) || contado < 0) {
    throw new Error('El efectivo contado debe ser un número mayor o igual a 0.');
  }

  const resumen = await resumenTurno(turno);

  // --- Reconciliación del inventario ---
  const inventario = await catalogo.variantesPlanas();
  const porId = new Map(inventario.map((v) => [v.variantId, v]));

  const closingStock = [];
  const variantesActualizadas = [];

  for (const linea of conteoFinal) {
    const info = porId.get(linea.variantId);
    if (!info) continue;   // la variante se borró mientras tanto

    const unidades = Number(linea.contado);
    if (!Number.isInteger(unidades) || unidades < 0) {
      throw new Error(`La cantidad contada de ${info.productName} (${info.etiquetaTalla}) debe ser un número entero mayor o igual a 0.`);
    }

    closingStock.push({
      variantId: info.variantId,
      bandName: info.bandName,
      productName: info.productName,
      talla: info.etiquetaTalla,
      esperado: info.stock,
      contado: unidades,
      diferencia: unidades - info.stock,
    });

    // El stock real pasa a ser el contado.
    const variante = await db.obtener(db.STORES.VARIANTES, info.variantId);
    if (variante) variantesActualizadas.push({ ...variante, stock: unidades });
  }

  const cerrado = {
    ...turno,
    closedAt: new Date().toISOString(),
    countedCash: contado,
    difference: contado - resumen.efectivoEsperado,
    closingStock,
  };

  // El evento cerrado y el stock ajustado entran juntos o no entran.
  await db.guardarConVariantes(STORE, cerrado, variantesActualizadas);
  return { turno: cerrado, resumen };
}

/* Reabre un evento cerrado para volver a la fase de venta —seguir
   registrando ventas o corregir algo que se cerró de más.

   Descarta el arqueo del cierre (efectivo contado, diferencia y conteo de
   inventario): ese cierre deja de valer, y se vuelve a contar al cerrar de
   nuevo. El stock NO se toca: al cerrar quedó en lo contado, que es el
   inventario real, así que la venta continúa desde la realidad y no desde
   un número viejo. Y como el cierre usa el stock vivo como "esperado" (no
   el openingStock), el próximo arqueo cuadra igual.

   Solo puede haber un evento abierto a la vez. En la práctica a la lista de
   eventos solo se llega sin ninguno abierto, pero es la clase de invariante
   que conviene defender en la base y no confiar a la pantalla. */
export async function reabrirTurno(id) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (!turno.closedAt) throw new Error('El evento ya está abierto.');

  const otro = await turnoAbierto();
  if (otro) throw new Error('Hay otro evento abierto. Ciérralo antes de reabrir este.');

  const reabierto = {
    ...turno,
    closedAt: null,
    countedCash: null,
    difference: null,
    closingStock: null,
  };
  await db.guardar(STORE, reabierto);
  return reabierto;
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

  /* Ventas por banda (solo activas): unidades y bruto de cada una, de la
     que más vendió a la que menos. Es lo que se le liquida a cada banda,
     así que hace falta al revisar el evento, no solo en el reporte. Se
     calcula acá, donde ya están los ítems colgados de cada venta, para que
     la pantalla y el reporte partan del mismo número. */
  const bandas = new Map();
  for (const venta of activas) {
    for (const item of venta.items ?? []) {
      const nombre = item.bandName ?? 'Sin banda';
      const acc = bandas.get(nombre) ?? { bandName: nombre, unidades: 0, total: 0 };
      acc.unidades += item.quantity;
      acc.total += item.unitPrice * item.quantity;
      bandas.set(nombre, acc);
    }
  }
  const porBanda = [...bandas.values()].sort((a, b) => b.total - a.total);

  return {
    ventas: activas,
    anuladas,
    todas,
    totalVendido: activas.reduce((s, v) => s + v.total, 0),
    totalAnulado: anuladas.reduce((s, v) => s + v.total, 0),
    porMedio,
    porBanda,
    efectivoCobrado: efectivo.cobrado,
    efectivoDevuelto: efectivo.devuelto,
    efectivoEsperado: turno.openingFloat + efectivo.cobrado - efectivo.devuelto,
  };
}

/* Resumen liviano para la LISTA de eventos: total vendido y nº de ventas,
   sin traer los ítems de cada venta. resumenTurno cuelga los ítems de todas
   las ventas —lo que necesita el detalle—, pero pedir eso para cada evento
   solo para mostrar un total en una fila sería caro. Acá alcanza con las
   cabeceras de venta, que ya traen el total. */
export async function resumenBreve(turnoId) {
  const ventas = await db.ventasDeTurno(turnoId);
  const activas = ventas.filter((v) => !v.voidedAt);
  return {
    totalVendido: activas.reduce((s, v) => s + v.total, 0),
    nVentas: activas.length,
  };
}
