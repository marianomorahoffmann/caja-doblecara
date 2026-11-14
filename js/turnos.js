/* TURNOS.JS — los eventos: crear, abrir caja, resumir, cerrar, reabrir,
   eliminar.

   Un evento (Shift) pasa por tres estados. En armado tiene nombre, fecha,
   comisión y su inventario, y no tiene openedAt. Al abrir caja se declara
   el efectivo inicial y se saca la foto del stock. Al cerrar se guarda lo
   contado. Hay a lo sumo una caja abierta por cuenta. */


import * as db from './db.js';
import { leerPesos } from './ui.js';
import * as catalogo from './catalogo.js';
import * as ajustes from './ajustes.js';
import * as operaciones from './operaciones.js';
import * as dominioVentas from './ventas.js';

const STORE = db.STORES.TURNOS;

// Las bandas que más unidades vendieron antes van arriba en la caja. Se
// calcula al abrir y se congela: un orden que cambia durante la noche
// manda el dedo al producto equivocado. Va por nombre: cada evento tiene
// sus propias bandas.
async function ordenHistoricoDeBandas() {
  const items = await db.obtenerTodos(db.STORES.ITEMS);
  const ventas = await db.obtenerTodos(db.STORES.VENTAS);
  const anuladas = new Set(ventas.filter((v) => v.voidedAt).map((v) => v.id));

  const unidades = new Map();
  for (const item of items) {
    if (!item.bandName || anuladas.has(item.saleId)) continue;
    unidades.set(item.bandName, (unidades.get(item.bandName) ?? 0) + item.quantity);
  }

  return [...unidades.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([nombre]) => nombre);
}

export function tituloPorFecha(fecha = new Date()) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  return `Evento del ${d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long' })}`;
}

// 'YYYY-MM-DD' en hora local, para la fecha del evento.
export function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// La fecha del evento como Date local. Los eventos de antes del armado no
// la tienen: vale el día en que se abrió la caja.
export function fechaDe(turno) {
  if (turno.date) {
    const [a, m, d] = turno.date.split('-').map(Number);
    return new Date(a, m - 1, d);
  }
  return new Date(turno.openedAt ?? turno.createdAt ?? Date.now());
}

export function tituloDe(turno) {
  return turno.title || tituloPorFecha(fechaDe(turno));
}

// Sin createdAt ni openedAt es una fila a medio llegar.
export const estaArmado = (turno) =>
  Boolean(turno) && turno.openedAt == null && turno.closedAt == null && turno.createdAt != null;

export const estaAbierto = (turno) =>
  Boolean(turno) && turno.closedAt == null && turno.openedAt != null;

function validarFecha(date) {
  const texto = String(date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) throw new Error('Falta la fecha del evento.');
  return texto;
}

export async function crearEvento({ title = '', date, cardFeePct } = {}) {
  const fecha = validarFecha(date);
  const pct = cardFeePct === undefined || String(cardFeePct).trim() === ''
    ? await ajustes.leerUltimaComision()
    : ajustes.normalizarComision(cardFeePct);

  const turno = {
    id: db.crearId(),
    title: title.trim() || tituloPorFecha(fechaDe({ date: fecha })),
    date: fecha,
    createdAt: new Date().toISOString(),
    cardFeePct: pct,
    openedAt: null,
    closedAt: null,
    openingFloat: null,
    bandOrder: [],
    openingStock: [],
    countedCash: null,
    difference: null,
    closingStock: null,
  };
  await db.escribirLote([
    { store: STORE, guardar: [turno] },
    operaciones.paraLote([operaciones.deCreacionDeEvento(turno)]),
  ]);
  await ajustes.recordarComision(pct);
  return turno;
}

export async function corregirDatos(id, { title, date }) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');

  const fecha = validarFecha(date);
  const nombre = (title ?? '').trim() || tituloPorFecha(fechaDe({ date: fecha }));
  const actualizado = { ...turno, title: nombre, date: fecha };

  await db.escribirLote([
    { store: STORE, guardar: [actualizado] },
    operaciones.paraLote([operaciones.deDatosDeEvento(actualizado)]),
  ]);
  return actualizado;
}

export async function abrirCaja(id, { openingFloat = 0 } = {}) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (!estaArmado(turno)) throw new Error('Este evento ya tuvo su caja abierta.');

  // La foto del stock al abrir: lo que tiene unidades.
  const inventario = (await catalogo.variantesPlanas(id)).filter((v) => v.stock > 0);
  if (inventario.length === 0) throw new Error('No hay nada en el inventario. Cárgalo antes de abrir la caja.');
  if (await turnoAbierto()) throw new Error('Ya hay una caja abierta en la cuenta. Ciérrala antes de abrir otra.');

  const monto = leerPesos(openingFloat);
  if (monto === null) {
    throw new Error('El efectivo inicial va en pesos, sin decimales (ej.: 20.000).');
  }

  const abierto = {
    ...turno,
    openedAt: new Date().toISOString(),
    openingFloat: monto,
    bandOrder: await ordenHistoricoDeBandas(),
    openingStock: inventario.map((v) => ({
      variantId: v.variantId,
      bandName: v.bandName,
      productName: v.productName,
      talla: v.etiquetaTalla,
      cantidad: v.stock,
    })),
  };
  await db.escribirLote([
    { store: STORE, guardar: [abierto] },
    operaciones.paraLote([operaciones.deAperturaDeEvento(abierto)]),
  ]);
  return abierto;
}

// Primero lo que viene (en armado, del más próximo al más lejano), después
// la caja abierta y al final lo cerrado, del más nuevo al más viejo.
export async function listarTurnos() {
  const turnos = (await db.obtenerTodos(STORE)).filter((t) => t.createdAt || t.openedAt);
  const grupo = (t) => (estaArmado(t) ? 0 : estaAbierto(t) ? 1 : 2);
  return turnos.sort((a, b) => grupo(a) - grupo(b)
    || (grupo(a) === 0 ? fechaDe(a) - fechaDe(b) : fechaDe(b) - fechaDe(a))
    || (b.openedAt ?? b.createdAt ?? '').localeCompare(a.openedAt ?? a.createdAt ?? ''));
}

export const obtenerTurno = (id) => db.obtener(STORE, id);

export async function turnoAbierto() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.find(estaAbierto) ?? null;
}

export async function cerrarTurno(id, { countedCash, conteoFinal = [] }) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (turno.closedAt) throw new Error('El evento ya está cerrado.');

  const contado = leerPesos(countedCash);
  if (contado === null) {
    throw new Error('El efectivo contado va en pesos, sin decimales (ej.: 92.150).');
  }

  const resumen = await resumenTurno(turno);

  const inventario = await catalogo.variantesPlanas(id);
  const porId = new Map(inventario.map((v) => [v.variantId, v]));

  const closingStock = [];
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
  }

  const cerrado = {
    ...turno,
    closedAt: new Date().toISOString(),
    countedCash: contado,
    difference: contado - resumen.efectivoEsperado,
    closingStock,
    cardFeePct: turno.cardFeePct ?? await ajustes.leerUltimaComision(),
  };

  // El stock no se toca: lo contado queda en closingStock. Si se reabre,
  // la caja sigue con lo que contaba antes de cerrar.
  await db.escribirLote([
    { store: STORE, guardar: [cerrado] },
    operaciones.paraLote([operaciones.deCierreDeEvento(cerrado)]),
  ]);
  return { turno: cerrado, resumen };
}

// Reabrir descarta el conteo: se vuelve a contar al cerrar de nuevo.
export async function reabrirTurno(id) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (!turno.closedAt) throw new Error('El evento ya está abierto.');

  const otro = await turnoAbierto();
  if (otro) throw new Error('Hay otra caja abierta. Ciérrala antes de reabrir este evento.');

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

// Borra un evento en armado o cerrado con todo lo suyo, acá y en el
// servidor: inventario, packs, ventas, bitácora y efectivo.
export async function eliminarTurno(id) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (estaAbierto(turno)) throw new Error('Con la caja abierta no se puede eliminar: ciérrala primero.');

  const ventas = await db.ventasDeTurno(id);
  const items = (await Promise.all(ventas.map((v) => db.itemsDeVenta(v.id)))).flat();
  const bandas = await db.bandasDeTurno(id);
  const productos = (await Promise.all(bandas.map((b) => db.productosDeBanda(b.id)))).flat();
  const variantes = (await Promise.all(productos.map((p) => db.variantesDeProducto(p.id)))).flat();
  const ids = (lista) => lista.map((x) => x.id);

  await db.escribirLote([
    { store: STORE, eliminar: [id] },
    { store: db.STORES.VENTAS, eliminar: ids(ventas) },
    { store: db.STORES.ITEMS, eliminar: ids(items) },
    { store: db.STORES.MOVIMIENTOS, eliminar: ids(await db.movimientosDeTurno(id)) },
    { store: db.STORES.BANDAS, eliminar: ids(bandas) },
    { store: db.STORES.PRODUCTOS, eliminar: ids(productos) },
    { store: db.STORES.VARIANTES, eliminar: ids(variantes) },
    { store: db.STORES.PACKS, eliminar: ids(await db.packsDeTurno(id)) },
    { store: db.STORES.CAJA, eliminar: ids(await db.cajaDeTurno(id)) },
    operaciones.paraLote([operaciones.deEliminacionDeEvento(turno)]),
  ]);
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

  const movimientosDeCaja = (await db.cajaDeTurno(turno.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const sumaCaja = (sentido) => movimientosDeCaja
    .filter((m) => m.sentido === sentido)
    .reduce((s, m) => s + m.monto, 0);
  const entradas = sumaCaja('ENTRA');
  const salidas = sumaCaja('SALE');

  // Por banda, con la parte pagada con tarjeta prorrateada por línea. Las
  // líneas de una promo ya traen su parte del precio de la promo.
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

  // Las promos que se aplicaron, por su frase: en cuántas ventas.
  const promos = new Map();
  for (const venta of activas) {
    for (const nombre of new Set((venta.items ?? []).map((i) => i.packName).filter(Boolean))) {
      promos.set(nombre, (promos.get(nombre) ?? 0) + 1);
    }
  }
  const promociones = [...promos].map(([nombre, ventas]) => ({ nombre, ventas }))
    .sort((a, b) => b.ventas - a.ventas);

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
    promociones,
    efectivoCobrado: efectivo.cobrado,
    efectivoDevuelto: efectivo.devuelto,
    movimientosDeCaja,
    efectivoEntradas: entradas,
    efectivoSalidas: salidas,
    efectivoEsperado: (turno.openingFloat ?? 0) + efectivo.cobrado - efectivo.devuelto + entradas - salidas,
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
