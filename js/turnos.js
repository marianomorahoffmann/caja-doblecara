/* TURNOS.JS — los eventos: abrir, resumir, cerrar, reabrir, eliminar.

   Un evento (Shift) guarda lo declarado al abrir —efectivo inicial,
   comisión de tarjeta, qué se lleva y la foto del stock— y lo contado al
   cerrar. Hay a lo sumo un evento abierto por cuenta. */


import * as db from './db.js';
import { leerPesos } from './ui.js';
import * as catalogo from './catalogo.js';
import * as ajustes from './ajustes.js';
import * as operaciones from './operaciones.js';
import * as dominioVentas from './ventas.js';

const STORE = db.STORES.TURNOS;

// Las bandas que más unidades vendieron antes van arriba en la caja. Se
// calcula al abrir y se congela: un orden que cambia durante la noche
// manda el dedo al producto equivocado.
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

export function tituloPorFecha(fecha = new Date()) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  return `Evento del ${d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long' })}`;
}

export function tituloDe(turno) {
  return turno.title || tituloPorFecha(turno.openedAt);
}

export async function abrirTurno({
  openingFloat = 0, title = '', cardFeePct,
  hiddenBands = [], hiddenProducts = [],
} = {}) {
  if (await turnoAbierto()) throw new Error('Ya hay un evento abierto en la cuenta.');

  const monto = leerPesos(openingFloat);
  if (monto === null) {
    throw new Error('El efectivo inicial va en pesos, sin decimales (ej.: 20.000).');
  }

  const pct = cardFeePct === undefined
    ? await ajustes.leerUltimaComision()
    : ajustes.normalizarComision(cardFeePct);

  // La foto del stock al abrir: solo lo que se lleva y tiene unidades.
  const ocultos = { hiddenBands, hiddenProducts };
  const inventario = catalogo
    .aplanar(catalogo.soloVisibles(await catalogo.arbol(), ocultos))
    .filter((v) => v.stock > 0);
  const bandOrder = await ordenHistoricoDeBandas();
  const openedAt = new Date();

  const turno = {
    id: db.crearId(),
    openedAt: openedAt.toISOString(),
    closedAt: null,
    title: title.trim() || tituloPorFecha(openedAt),
    openingFloat: monto,
    bandOrder,
    hiddenBands: [...hiddenBands],
    hiddenProducts: [...hiddenProducts],
    countedCash: null,
    difference: null,
    cardFeePct: pct,
    openingStock: inventario.map((v) => ({
      variantId: v.variantId,
      bandName: v.bandName,
      productName: v.productName,
      talla: v.etiquetaTalla,
      cantidad: v.stock,
    })),
    closingStock: null,
  };
  await db.escribirLote([
    { store: STORE, guardar: [turno] },
    operaciones.paraLote([operaciones.deAperturaDeEvento(turno)]),
  ]);

  await ajustes.recordarComision(pct);
  return turno;
}

export async function listarTurnos() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.sort((a, b) => (b.openedAt ?? '').localeCompare(a.openedAt ?? ''));
}

export const obtenerTurno = (id) => db.obtener(STORE, id);

export async function turnoAbierto() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.find(estaAbierto) ?? null;
}

// Sin openedAt no es un evento abierto: es una fila a medio llegar.
export const estaAbierto = (turno) =>
  Boolean(turno) && turno.closedAt == null && turno.openedAt != null;

export async function cerrarTurno(id, { countedCash, conteoFinal = [] }) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (turno.closedAt) throw new Error('El evento ya está cerrado.');

  const contado = leerPesos(countedCash);
  if (contado === null) {
    throw new Error('El efectivo contado va en pesos, sin decimales (ej.: 92.150).');
  }

  const resumen = await resumenTurno(turno);

  const inventario = await catalogo.variantesPlanas();
  const porId = new Map(inventario.map((v) => [v.variantId, v]));

  const closingStock = [];
  const variantesActualizadas = [];

  for (const linea of conteoFinal) {
    const info = porId.get(linea.variantId);
    if (!info) continue;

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
    // Red para los eventos abiertos antes de que la comisión se pidiera al abrir.
    cardFeePct: turno.cardFeePct ?? comisionTarjeta,
  };

  // El stock queda en lo contado. Al servidor sube como delta
  // (contado − esperado), igual que cualquier otro cambio de stock.
  const ajustesDeConteo = new Map();
  for (const linea of closingStock) {
    if (linea.diferencia === 0) continue;
    const info = porId.get(linea.variantId);
    const lista = ajustesDeConteo.get(info.productId) ?? [];
    lista.push({ id: linea.variantId, delta: linea.diferencia });
    ajustesDeConteo.set(info.productId, lista);
  }

  await db.escribirLote([
    { store: STORE, guardar: [cerrado] },
    { store: db.STORES.VARIANTES, guardar: variantesActualizadas },
    operaciones.paraLote([
      operaciones.deCierreDeEvento(cerrado),
      ...[...ajustesDeConteo].map(([productId, deltas]) =>
        operaciones.deVariantes({ productId, altas: [], deltas })),
    ]),
  ]);
  return { turno: cerrado, resumen };
}

// Reabrir descarta el conteo: se vuelve a contar al cerrar de nuevo.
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
  await db.escribirLote([
    { store: STORE, guardar: [reabierto] },
    operaciones.paraLote([operaciones.deReaperturaDeEvento(reabierto)]),
  ]);
  return reabierto;
}

// Borra un evento cerrado con sus ventas y su bitácora, acá y en el
// servidor. No toca el stock: el conteo del cierre ya lo dejó en lo contado.
export async function eliminarTurno(id) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (estaAbierto(turno)) throw new Error('Un evento abierto no se puede eliminar: ciérralo primero.');

  const ventas = await db.ventasDeTurno(id);
  const items = (await Promise.all(ventas.map((v) => db.itemsDeVenta(v.id)))).flat();
  const movimientos = await db.movimientosDeTurno(id);

  await db.escribirLote([
    { store: STORE, eliminar: [id] },
    { store: db.STORES.VENTAS, eliminar: ventas.map((v) => v.id) },
    { store: db.STORES.ITEMS, eliminar: items.map((i) => i.id) },
    { store: db.STORES.MOVIMIENTOS, eliminar: movimientos.map((m) => m.id) },
    operaciones.paraLote([operaciones.deEliminacionDeEvento(turno)]),
  ]);
}

// Traer al evento algo que se dejó en casa al abrir. Solo se suma: sacar
// algo a mitad de evento lo dejaría fuera del conteo del cierre.
export async function sumarAlEvento(id, { bandId = null, productId = null } = {}) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (turno.closedAt) throw new Error('El evento ya está cerrado.');

  const actualizado = {
    ...turno,
    hiddenBands: (turno.hiddenBands ?? []).filter((x) => x !== bandId),
    hiddenProducts: (turno.hiddenProducts ?? []).filter((x) => x !== productId),
  };

  await db.escribirLote([
    { store: STORE, guardar: [actualizado] },
    operaciones.paraLote([operaciones.deVisiblesDeEvento(actualizado)]),
  ]);
  return actualizado;
}

// Corregir la comisión de un evento, incluso cerrado: no toca ventas ni
// arqueo, solo lo que el informe descuenta a cada banda.
export async function fijarComisionTarjeta(id, valor) {
  const pct = ajustes.normalizarComision(valor);

  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');

  const actualizado = { ...turno, cardFeePct: pct };
  await db.escribirLote([
    { store: STORE, guardar: [actualizado] },
    operaciones.paraLote([operaciones.deComisionDeEvento(actualizado)]),
  ]);

  await ajustes.recordarComision(pct);
  return actualizado;
}

// Las dos fotos del stock juntas: lo que se llevó y lo que se contó.
// Manda el orden del cierre; lo que solo estaba al abrir va al final.
export function inventarioDeTurno(turno) {
  const apertura = turno.openingStock ?? [];
  const cierre = turno.closingStock ?? [];
  const alAbrir = new Map(apertura.map((s) => [s.variantId, s.cantidad]));
  const soloApertura = (s) => ({ ...s, inicial: s.cantidad, contado: null, diferencia: 0 });

  if (cierre.length === 0) return apertura.map(soloApertura);

  const contadas = new Set(cierre.map((s) => s.variantId));
  return [
    ...cierre.map((s) => ({ ...s, inicial: alAbrir.get(s.variantId) ?? null })),
    ...apertura.filter((s) => !contadas.has(s.variantId)).map(soloApertura),
  ];
}

export async function comisionDeTurno(turno) {
  return turno.cardFeePct ?? await ajustes.leerUltimaComision();
}

export async function resumenTurno(turno) {
  const cabeceras = await db.ventasDeTurno(turno.id);
  cabeceras.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const todas = await Promise.all(cabeceras.map(async (venta) => ({
    ...venta,
    items: await db.itemsDeVenta(venta.id),
  })));

  const activas = todas.filter((v) => !v.voidedAt);
  const anuladas = todas.filter((v) => v.voidedAt);

  // ERROR: nunca pasó, queda fuera de todo. REFUND: el dinero entró y salió.
  const correcciones = anuladas.filter((v) => dominioVentas.esErrorDeRegistro(v));
  const devueltas = anuladas.filter((v) => !dominioVentas.esErrorDeRegistro(v));
  const ocurridas = todas.filter((v) => !dominioVentas.esErrorDeRegistro(v));

  const porMedio = {};
  const sumar = (metodo, campo, monto) => {
    porMedio[metodo] ??= { cobrado: 0, devuelto: 0, neto: 0 };
    porMedio[metodo][campo] += monto;
  };

  for (const venta of ocurridas) {
    for (const pago of venta.payments ?? []) sumar(pago.method, 'cobrado', pago.amount);
  }
  for (const venta of devueltas) {
    for (const dev of venta.refunds ?? []) sumar(dev.method, 'devuelto', dev.amount);
  }
  for (const metodo of Object.keys(porMedio)) {
    porMedio[metodo].neto = porMedio[metodo].cobrado - porMedio[metodo].devuelto;
  }

  const efectivo = porMedio.EFECTIVO ?? { cobrado: 0, devuelto: 0, neto: 0 };

  // Por banda, con la parte pagada con tarjeta prorrateada por línea.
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

export async function resumenBreve(turnoId) {
  const ventas = await db.ventasDeTurno(turnoId);
  const activas = ventas.filter((v) => !v.voidedAt);
  return {
    totalVendido: activas.reduce((s, v) => s + v.total, 0),
    nVentas: activas.length,
  };
}
