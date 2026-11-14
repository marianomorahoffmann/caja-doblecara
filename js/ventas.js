/* VENTAS.JS — registrar una venta y anularla.

   Cada línea guarda snapshots (nombre, banda, precio, tipo) del momento de
   vender; las de una promo llevan su parte del precio de la promo y su
   frase (packName).
   Sin stock no se bloquea: registrarVenta devuelve los faltantes y la caja
   pregunta; con sinStock el stock puede quedar negativo. Anular no borra:
   marca la venta y devuelve el stock. */


import * as db from './db.js';
import { leerPesos } from './ui.js';
import * as operaciones from './operaciones.js';
import * as packs from './packs.js';

const { STORES } = db;

export const TARJETA = 'TARJETA';

export const PAGOS = [
  { valor: 'EFECTIVO',      etiqueta: 'Efectivo' },
  { valor: TARJETA,         etiqueta: 'Tarjeta' },
  { valor: 'TRANSFERENCIA', etiqueta: 'Transferencia' },
];

export function etiquetaPago(valor) {
  return PAGOS.find((p) => p.valor === valor)?.etiqueta ?? valor;
}

// Lo cobrado con tarjeta se devuelve en efectivo o transferencia.
export const DEVOLUCIONES = PAGOS.filter((p) => p.valor !== TARJETA);

export const ERROR_DE_REGISTRO = 'ERROR';
export const DEVOLUCION = 'REFUND';

export const MOTIVOS_ANULACION = [
  { valor: ERROR_DE_REGISTRO, etiqueta: 'Se registró por error', detalle: 'La venta nunca ocurrió. No se mueve dinero.' },
  { valor: DEVOLUCION,        etiqueta: 'El cliente devolvió',   detalle: 'Vuelve la mercadería y sale dinero del cajón.' },
];

// Las anuladas antes de que existiera el motivo eran todas devoluciones.
export function motivoAnulacion(venta) {
  if (!venta?.voidedAt) return null;
  return venta.voidReason ?? DEVOLUCION;
}

export function esErrorDeRegistro(venta) {
  return motivoAnulacion(venta) === ERROR_DE_REGISTRO;
}

export function montoConTarjeta(venta) {
  return (venta.payments ?? []).reduce((s, p) => (p.method === TARJETA ? s + p.amount : s), 0);
}

function normalizarPagos(payments, total) {
  const montos = (payments ?? []).map((p) => ({ method: p.method, amount: leerPesos(p.amount) }));

  for (const p of montos) {
    if (!PAGOS.some((x) => x.valor === p.method)) {
      throw new Error('Hay un medio de pago inválido.');
    }
    if (p.amount === null) {
      throw new Error('Los montos van en pesos, sin decimales.');
    }
  }

  const pagos = montos.filter((p) => p.amount > 0);
  if (pagos.length === 0) throw new Error('Falta indicar cómo se paga.');

  const suma = pagos.reduce((s, p) => s + p.amount, 0);
  if (Math.round(suma) !== Math.round(total)) {
    throw new Error('Los montos de pago no suman el total de la venta.');
  }

  return pagos;
}

export function precioDeVariante(variante, producto) {
  return variante.priceOverride ?? producto.basePrice;
}

// El carrito desarmado de a una unidad, para que las promos elijan.
// 'buscar' devuelve { variante, producto } de un variantId.
export function desarmar(lineas, buscar) {
  const unidades = [];
  for (const { variantId, cantidad } of lineas) {
    const info = buscar(variantId);
    if (!info) continue;
    const precio = precioDeVariante(info.variante, info.producto);
    for (let i = 0; i < cantidad; i++) {
      unidades.push({ variantId, productId: info.producto.id, precio });
    }
  }
  return unidades;
}

// El carrito con las promos ya aplicadas: lo que muestra la caja y lo que
// se cobra.
export function armarCarrito(lineas, buscar, promos) {
  return packs.aplicarPromos(desarmar(lineas, buscar), promos);
}

export async function registrarVenta({ lineas, payments, shiftId, sinStock = false }) {
  const pedidas = (lineas ?? []).filter((l) => l.cantidad > 0);
  if (pedidas.length === 0) throw new Error('La venta no tiene productos.');

  const saleId = db.crearId();
  const createdAt = new Date().toISOString();

  const info = new Map();
  const movimientos = [];
  const faltantes = [];

  for (const { variantId, cantidad } of pedidas) {
    const variante = await db.obtener(STORES.VARIANTES, variantId);
    if (!variante) throw new Error('Un producto de la venta ya no existe.');

    const producto = await db.obtener(STORES.PRODUCTOS, variante.productId);
    if (!producto) throw new Error('Un producto de la venta ya no existe.');
    const banda = await db.obtener(STORES.BANDAS, producto.bandId);
    const etiquetaTalla = variante.size ? `Talla ${variante.size}` : 'Única';
    const nombre = `${producto.name} (${etiquetaTalla})`;

    if (variante.stock < cantidad) {
      faltantes.push({ variantId: variante.id, nombre, quedan: variante.stock, piden: cantidad });
    }
    info.set(variantId, { variante, producto, banda });
    movimientos.push({ variantId: variante.id, delta: -cantidad, nombre });
  }

  if (faltantes.length > 0 && !sinStock) return { ok: false, faltantes };

  const { grupos, sueltas, total } = armarCarrito(
    pedidas, (id) => info.get(id), await packs.listarPromosDeEvento(shiftId));

  const linea = (variantId, quantity, unitPrice, packName = null) => {
    const { variante, producto, banda } = info.get(variantId);
    return {
      id: db.crearId(),
      saleId,
      productId: producto.id,
      variantId: variante.id,
      productName: producto.name,
      productType: producto.type ?? null,
      variantDescription: variante.size ? `Talla ${variante.size}` : null,
      bandName: banda?.name ?? null,
      bandId: banda?.id ?? null,
      quantity,
      unitPrice,
      packName,
    };
  };

  const saleItems = [];

  // Las sueltas, juntas por talla.
  const porVariante = new Map();
  for (const u of sueltas) porVariante.set(u.variantId, (porVariante.get(u.variantId) ?? 0) + 1);
  for (const [variantId, cantidad] of porVariante) {
    const { variante, producto } = info.get(variantId);
    saleItems.push(linea(variantId, cantidad, precioDeVariante(variante, producto)));
  }

  // Cada unidad de una promo, con su parte del precio de la promo.
  for (const { promo, unidades, precio } of grupos) {
    const partes = packs.repartir(precio, unidades.map((u) => u.precio));
    unidades.forEach((u, i) => saleItems.push(linea(u.variantId, 1, partes[i], promo.name)));
  }

  const pagos = normalizarPagos(payments, total);

  const venta = {
    id: saleId, shiftId, total, payments: pagos, createdAt,
    voidedAt: null,
    voidReason: null,
    refunds: [],
  };

  await db.guardarVenta(
    venta, saleItems, movimientos, [operaciones.deVenta(venta, saleItems)],
    { permitirNegativo: sinStock },
  );
  return { ok: true, venta };
}

export async function anularVenta({ saleId, reason, refunds }) {
  if (!MOTIVOS_ANULACION.some((m) => m.valor === reason)) {
    throw new Error('Falta indicar qué pasó con la venta.');
  }

  const venta = await db.obtener(STORES.VENTAS, saleId);
  if (!venta) throw new Error('La venta ya no existe.');
  if (venta.voidedAt) throw new Error('Esta venta ya estaba anulada.');

  const devoluciones = reason === ERROR_DE_REGISTRO
    ? []
    : normalizarDevoluciones(refunds, venta.total);

  const items = await db.itemsDeVenta(saleId);
  const movimientos = items
    .filter((item) => item.variantId)
    .map((item) => ({
      variantId: item.variantId,
      delta: +item.quantity,
      nombre: item.productName,
    }));

  const anulada = {
    ...venta,
    voidedAt: new Date().toISOString(),
    voidReason: reason,
    refunds: devoluciones,
  };

  await db.guardarVenta(anulada, [], movimientos, [operaciones.deAnulacion(anulada)]);
  return anulada;
}

function normalizarDevoluciones(refunds, total) {
  const montos = (refunds ?? []).map((r) => ({ method: r.method, amount: leerPesos(r.amount) }));

  for (const d of montos) {
    if (!DEVOLUCIONES.some((x) => x.valor === d.method)) {
      throw new Error(`No se puede devolver con ${etiquetaPago(d.method)}.`);
    }
    if (d.amount === null) {
      throw new Error('Los montos van en pesos, sin decimales.');
    }
  }

  const devoluciones = montos.filter((d) => d.amount > 0);
  if (devoluciones.length === 0) throw new Error('Falta indicar cómo se devuelve el dinero.');

  const suma = devoluciones.reduce((s, d) => s + d.amount, 0);
  if (Math.round(suma) !== Math.round(total)) {
    throw new Error('Los montos de la devolución no suman el total de la venta.');
  }

  return devoluciones;
}
