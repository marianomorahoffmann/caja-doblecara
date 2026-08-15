/* ============================================================
   TURNOS.JS — Dominio: turnos (shifts)
   ------------------------------------------------------------
   Un turno agrupa las ventas de una jornada. Sirve para dos cosas:

   1. Saber qué se vendió y cuándo (el detalle fino se lee después en el
      informe del evento; acá solo se registra).
   2. Cuadrar el efectivo: se declara cuánto dinero hay al abrir, y al
      cerrar se calcula cuánto debería haber y se compara con lo
      contado.

   El cálculo del efectivo es lo único con algo de sutileza:

     esperado = inicial + cobrado en efectivo − devuelto en efectivo

   Ojo con "cobrado en efectivo": suma TODAS las ventas, incluidas las
   que después se anularon, porque ese dinero sí entró físicamente al
   cajón. Lo que salió se descuenta aparte, según con qué medio se hizo
   cada devolución. Por eso una venta cobrada en efectivo y devuelta por
   transferencia deja el dinero en la caja, y el número igual cuadra.
   ============================================================ */

import * as db from './db.js';
import * as catalogo from './catalogo.js';
import * as ajustes from './ajustes.js';
// Alias porque 'ventas' es también el nombre natural de la variable local
// con las ventas del turno, unas líneas más abajo.
import * as dominioVentas from './ventas.js';

const STORE = db.STORES.TURNOS;

/* ------------------------------------------------------------
   Apertura y cierre
   ------------------------------------------------------------ */

/* Orden en que van a aparecer las bandas en la caja: la que más unidades
   vendió en todos los eventos anteriores, primero.

   Se fotografía al ABRIR y no se recalcula durante el evento, aunque
   alguna banda despegue en las primeras ventas. La memoria muscular se
   arma en los primeros veinte minutos: si el catálogo se reordena solo,
   el dedo va a donde estaba el producto y aprieta el de otra banda. Un
   orden estable vale más que un orden óptimo.

   Se cuenta por UNIDADES y no por dinero: lo que decide qué conviene
   tener a mano es cuántas veces hay que tocar esa banda, no cuánto sale
   lo suyo. Solo las ventas vigentes; una anulada no se vendió.

   Van los ids y no los nombres: un id no cambia si la banda se renombra
   a mitad de temporada. Una banda sin historial —o creada durante el
   evento— no está en la lista y cae al final, ordenada por nombre. */
async function ordenHistoricoDeBandas() {
  const items = await db.obtenerTodos(db.STORES.ITEMS);
  const ventas = await db.obtenerTodos(db.STORES.VENTAS);
  const anuladas = new Set(ventas.filter((v) => v.voidedAt).map((v) => v.id));

  const unidades = new Map();
  for (const item of items) {
    if (!item.bandId || anuladas.has(item.saleId)) continue;
    unidades.set(item.bandId, (unidades.get(item.bandId) ?? 0) + item.quantity);
  }

  return [...unidades.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([bandId]) => bandId);
}

/* El nombre con que llega propuesto un evento nuevo: "Evento del 13 de
   agosto". Sin año, que ya está en la fecha completa de cada pantalla.

   Existe para que el título NUNCA sea nulo. Cuando era opcional, cada
   lectura tenía que preguntarse si había uno y armar la pantalla distinto
   según la respuesta: la lista mostraba la fecha como encabezado Y como
   subtítulo, que es la misma información dos veces. Un nombre propuesto y
   editable resuelve las dos cosas — el que quiera ponerle "Feria de
   invierno" lo escribe encima. */
export function tituloPorFecha(fecha = new Date()) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  return `Evento del ${d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long' })}`;
}

/* El título de un evento, siempre. Los eventos abiertos antes de este
   cambio tienen title en null, y además un respaldo viejo puede volver a
   traerlos —restaurar escribe los almacenes tal cual—, así que el valor
   por defecto se calcula al leer y no una sola vez en la base. */
export function tituloDe(turno) {
  return turno.title || tituloPorFecha(turno.openedAt);
}

/* Abre un evento: declara el efectivo inicial y FOTOGRAFÍA el stock.

   La foto (openingStock) es el punto de partida contra el que se compara
   al cerrar. No hay un formulario de conteo aparte: el stock que se
   fotografía es el que quedó cargado en el inventario, que la pantalla de
   apertura muestra para revisar y corregir antes de apretar el botón.

   Se guardan los nombres junto a cada cantidad, no solo el id: si mañana
   se borra un producto, el evento pasado tiene que seguir siendo legible.
   Es el mismo criterio de los snapshots de las ventas.

   El título es solo una etiqueta para ubicarse ("Feria de invierno"); no
   participa en ningún cálculo. Nunca queda vacío: si no se escribe uno,
   entra el nombre por fecha (ver tituloPorFecha). */
export async function abrirTurno({ openingFloat = 0, title = '' } = {}) {
  const monto = Number(openingFloat);
  if (!Number.isFinite(monto) || monto < 0) {
    throw new Error('El efectivo inicial debe ser un número mayor o igual a 0.');
  }

  const inventario = await catalogo.variantesPlanas();
  const bandOrder = await ordenHistoricoDeBandas();
  const openedAt = new Date();

  const turno = {
    id: db.crearId(),
    openedAt: openedAt.toISOString(),
    closedAt: null,        // null = abierto
    title: title.trim() || tituloPorFecha(openedAt),
    openingFloat: monto,
    // El orden de las bandas en la caja, congelado acá (ver arriba).
    bandOrder,
    countedCash: null,     // efectivo contado al cerrar
    difference: null,      // contado − esperado
    /* Comisión de tarjeta de ESTE evento. null = todavía no se decidió,
       o sea "usá la última que se haya usado". Se fotografía al CERRAR,
       no acá: el porcentaje real llega con la liquidación del proveedor,
       después del evento, y hasta entonces cualquier número es provisorio.
       Se fija a mano en el detalle del evento (fijarComisionTarjeta). */
    cardFeePct: null,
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

   Ojo: esto NO abre un turno solo, y nada más en la app lo hace. Hubo una
   turnoActual() que abría uno con efectivo inicial en cero si la caja
   intentaba cobrar sin evento, para no bloquear una venta con gente
   esperando. Se eliminó: ese evento nacía roto —el efectivo inicial es
   inmutable, así que jamás iba a cuadrar— y era alcanzable con dos
   ventanas abiertas y un click. La apertura es un acto deliberado, que es
   donde se declara el efectivo y se fotografía el stock. */
export async function turnoAbierto() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.find((t) => t.closedAt == null) ?? null;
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

  const comisionTarjeta = await ajustes.leerUltimaComision();

  const cerrado = {
    ...turno,
    closedAt: new Date().toISOString(),
    countedCash: contado,
    difference: contado - resumen.efectivoEsperado,
    closingStock,
    /* El porcentaje queda congelado con el resto del cierre. Las tasas
       cambian; sin esta foto, usar otro porcentaje el año que viene
       reescribiría los informes de todos los eventos pasados. Es el
       mismo criterio que los snapshots de nombre y precio en cada
       SaleItem. Y como los eventos SÍ entran al respaldo, el número
       viaja con el evento aunque 'config' no.

       El ?? es lo que respeta una comisión ya fijada a mano para este
       evento (fijarComisionTarjeta): si alguien la corrigió, cerrar de
       nuevo no puede pisarla con el último valor usado. */
    cardFeePct: turno.cardFeePct ?? comisionTarjeta,
  };

  // El evento cerrado y el stock ajustado entran juntos o no entran.
  await db.escribirLote([
    { store: STORE, guardar: [cerrado] },
    { store: db.STORES.VARIANTES, guardar: variantesActualizadas },
  ]);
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
    /* cardFeePct NO se descarta, a diferencia del resto del cierre. Lo que
       se descarta es el CONTEO, que hay que volver a hacer; la comisión no
       se contó, es la tasa que rigió ese día —y puede haberse corregido a
       mano—. Borrarla obligaría a volver a fijarla después de cada
       reapertura, para llegar al mismo número. */
  };
  await db.guardar(STORE, reabierto);
  return reabierto;
}

/* Fija la comisión de tarjeta de UN evento, incluso ya cerrado.
   ------------------------------------------------------------
   Este es el ÚNICO lugar de la app donde se escribe una comisión, y es a
   propósito. Uno se entera del porcentaje real cuando llega la liquidación
   del proveedor, que es DESPUÉS del evento: un valor configurado antes, para
   todos los eventos, no era más que una adivinanza que había que corregir
   acá de todos modos.

   Cambiar esto no toca ninguna venta ni el arqueo: la comisión nunca salió
   del cajón (ver ajustes.js). Solo cambia lo que el informe le descuenta a
   cada banda, así que reimprimirlo alcanza. Por eso se puede editar sobre un
   evento cerrado sin romper la regla de que un cierre es un hecho consumado:
   lo consumado es lo que se vendió y lo que se contó, no lo que cobró el
   banco. */
export async function fijarComisionTarjeta(id, valor) {
  // Se valida ANTES de leer el evento: si el número no sirve, no hay razón
  // para tocar la base.
  const pct = ajustes.normalizarComision(valor);

  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');

  const actualizado = { ...turno, cardFeePct: pct };
  await db.guardar(STORE, actualizado);

  /* Y queda como el valor con el que llega precargado el próximo evento.
     La tasa suele ser la misma varios eventos seguidos, así que escribirla
     una vez es suficiente; el que se acuerde de esto es la app y no quien
     está cerrando la caja. Va DESPUÉS de guardar el evento: si el precargado
     se perdiera, se vuelve a escribir; si se perdiera el del evento, el
     informe queda mintiendo. */
  await ajustes.recordarComision(pct);
  return actualizado;
}

/* Qué comisión rige para un evento: la suya si ya se decidió, y si no, la
   última que se usó (ajustes.js). El ?? y no un || es a propósito: un 0
   guardado significa "sin comisión", no "falta el dato". Lo comparten el
   informe y la pantalla de detalle, para que no puedan discrepar. */
export async function comisionDeTurno(turno) {
  return turno.cardFeePct ?? await ajustes.leerUltimaComision();
}

/* ------------------------------------------------------------
   resumenTurno — los números del turno
   ------------------------------------------------------------
   Devuelve todo lo que la pantalla necesita mostrar:
     ventas / anuladas   — las ventas del turno, separadas
     totalVendido        — neto, sin contar las anuladas
     porMedio            — { METODO: { cobrado, devuelto, neto } }
     efectivoEsperado    — cuánto dinero debería haber en el cajón
   ------------------------------------------------------------ */
export async function resumenTurno(turno) {
  const cabeceras = await db.ventasDeTurno(turno.id);
  // Más recientes primero: al anular buscás la última, no la primera.
  cabeceras.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  /* A cada venta le colgamos sus líneas, para poder desplegar el detalle
     de qué se vendió sin volver a consultar al abrirlo. Se piden en
     paralelo; son consultas locales por índice, así que es barato. */
  const todas = await Promise.all(cabeceras.map(async (venta) => ({
    ...venta,
    items: await db.itemsDeVenta(venta.id),
  })));

  const activas = todas.filter((v) => !v.voidedAt);
  const anuladas = todas.filter((v) => v.voidedAt);

  /* Las anuladas son de dos clases y no se pueden sumar juntas (ver
     ventas.MOTIVOS_ANULACION):

       devueltas   — pasaron: el dinero entró y volvió a salir.
       correcciones — nunca pasaron: se registraron por error.

     Una corrección queda fuera de TODOS los totales de dinero. Si sumara
     al cobrado, el arqueo esperaría en el cajón un billete que nadie
     entregó, y al contar aparecería un faltante inventado. */
  const correcciones = anuladas.filter((v) => dominioVentas.esErrorDeRegistro(v));
  const devueltas = anuladas.filter((v) => !dominioVentas.esErrorDeRegistro(v));
  const ocurridas = todas.filter((v) => !dominioVentas.esErrorDeRegistro(v));

  const porMedio = {};
  const sumar = (metodo, campo, monto) => {
    porMedio[metodo] ??= { cobrado: 0, devuelto: 0, neto: 0 };
    porMedio[metodo][campo] += monto;
  };

  // Cobrado: de todas las ventas que ocurrieron, incluidas las que
  // después se devolvieron (ese dinero sí entró al cajón).
  for (const venta of ocurridas) {
    for (const pago of venta.payments ?? []) sumar(pago.method, 'cobrado', pago.amount);
  }
  // Devuelto: según el medio de cada devolución. Una corrección no tiene.
  for (const venta of devueltas) {
    for (const dev of venta.refunds ?? []) sumar(dev.method, 'devuelto', dev.amount);
  }
  for (const metodo of Object.keys(porMedio)) {
    porMedio[metodo].neto = porMedio[metodo].cobrado - porMedio[metodo].devuelto;
  }

  const efectivo = porMedio.EFECTIVO ?? { cobrado: 0, devuelto: 0, neto: 0 };

  /* Ventas por banda (solo activas): unidades y bruto de cada una, de la
     que más vendió a la que menos. Es lo que se le liquida a cada banda,
     así que hace falta al revisar el evento, no solo en el informe. Se
     calcula acá, donde ya están los ítems colgados de cada venta, para que
     la pantalla y el informe partan del mismo número.

     'baseTarjeta' es cuánto de ese bruto se pagó con tarjeta, que es sobre
     lo que corre la comisión. Una venta puede llevar merch de varias bandas
     y pagarse con medios mezclados, y nadie declara qué producto pagó con
     qué: la parte con tarjeta se prorratea entre las líneas según lo que
     pesa cada una en el total de la venta. Se acumula sin redondear; el
     redondeo al peso ocurre una sola vez, al calcular la comisión. */
  const bandas = new Map();
  for (const venta of activas) {
    const fraccionTarjeta = venta.total > 0 ? dominioVentas.montoConTarjeta(venta) / venta.total : 0;

    for (const item of venta.items ?? []) {
      const nombre = item.bandName ?? 'Sin banda';
      const acc = bandas.get(nombre) ?? { bandName: nombre, unidades: 0, total: 0, baseTarjeta: 0 };
      const subtotal = item.unitPrice * item.quantity;
      acc.unidades += item.quantity;
      acc.total += subtotal;
      acc.baseTarjeta += subtotal * fraccionTarjeta;
      bandas.set(nombre, acc);
    }
  }
  const porBanda = [...bandas.values()].sort((a, b) => b.total - a.total);

  const sumaDe = (lista) => lista.reduce((s, v) => s + v.total, 0);

  return {
    ventas: activas,
    anuladas,
    devueltas,
    correcciones,
    todas,
    totalVendido: sumaDe(activas),
    totalDevuelto: sumaDe(devueltas),
    totalCorregido: sumaDe(correcciones),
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
