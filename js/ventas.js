/* ============================================================
   VENTAS.JS — Dominio: ventas
   ------------------------------------------------------------
   Registrar una venta es la operación central de la caja, y la más
   delicada. Este archivo la arma y la confirma:

   1. Relee cada variante de la base (no confía en lo que tenía la
      pantalla: el stock pudo cambiar) y valida que alcance.
   2. Arma cada línea con SNAPSHOTS: guarda el nombre del producto, su
      banda y el precio TAL COMO ESTÁN AL VENDER. Así, aunque después se
      edite o se borre el producto, la venta sigue siendo fiel a lo que
      realmente pasó — que es lo que se exporta al Excel.
   3. Descuenta el stock de cada variante.
   4. Guarda cabecera + líneas + stock en una sola transacción atómica
      (db.guardarVenta): o entra todo, o no entra nada.

   También vive acá la anulación de una venta (anularVenta), que devuelve
   el stock y registra con qué medios se devolvió la plata.

   Los nombres de campo de SaleItem calcan los de OrderItem de la
   tienda (productName, variantDescription, bandName, quantity,
   unitPrice), para poder cruzar las ventas del evento con las online.
   ============================================================ */

import * as db from './db.js';

const { STORES } = db;

/* Medios de pago. El valor se guarda en la venta; la etiqueta se
   muestra. Son los tres típicos de un evento. */
export const PAGOS = [
  { valor: 'EFECTIVO',      etiqueta: 'Efectivo' },
  { valor: 'TARJETA',       etiqueta: 'Tarjeta' },
  { valor: 'TRANSFERENCIA', etiqueta: 'Transferencia' },
];

export function etiquetaPago(valor) {
  return PAGOS.find((p) => p.valor === valor)?.etiqueta ?? valor;
}

/* Medios con los que se puede DEVOLVER plata al anular una venta.
   La tarjeta queda afuera: una devolución a tarjeta no se hace desde la
   caja (la maneja el banco / el proveedor del posnet). Así que aunque la
   venta se haya pagado con tarjeta, la plata vuelve en efectivo o por
   transferencia. Se deriva de PAGOS para que no se desincronicen. */
export const DEVOLUCIONES = PAGOS.filter((p) => p.valor !== 'TARJETA');

/* Valida y normaliza los pagos de una venta.
   payments: [{ method, amount }]. Puede haber uno (pago simple) o varios
   (pago mixto: parte en efectivo, parte con tarjeta, etc.). La única
   regla dura es que la suma de los montos coincida con el total: la caja
   no se cierra si el dinero no cuadra.
   Devuelve la lista limpia (solo montos > 0) o lanza con un mensaje. */
function normalizarPagos(payments, total) {
  const pagos = (payments ?? [])
    .map((p) => ({ method: p.method, amount: Number(p.amount) }))
    .filter((p) => p.amount > 0);

  if (pagos.length === 0) throw new Error('Falta indicar cómo se paga.');

  for (const p of pagos) {
    if (!PAGOS.some((x) => x.valor === p.method)) {
      throw new Error('Hay un medio de pago inválido.');
    }
    if (!Number.isFinite(p.amount) || p.amount < 0) {
      throw new Error('Hay un monto de pago inválido.');
    }
  }

  // Redondeamos por las dudas; el CLP no tiene decimales de todos modos.
  const suma = pagos.reduce((s, p) => s + p.amount, 0);
  if (Math.round(suma) !== Math.round(total)) {
    throw new Error('Los montos de pago no suman el total de la venta.');
  }

  return pagos;
}

// Precio efectivo de una variante: el suyo propio si lo tiene, o el
// del producto. (En la caja no se usan precios por talla, así que hoy
// siempre cae en el basePrice, pero respetamos el modelo.)
export function precioDeVariante(variante, producto) {
  return variante.priceOverride ?? producto.basePrice;
}

/* ------------------------------------------------------------
   registrarVenta
   ------------------------------------------------------------
   lineas: [{ variantId, cantidad }]  — lo que juntó el carrito.
   Devuelve la venta registrada (con su total).
   ------------------------------------------------------------ */
export async function registrarVenta({ lineas, payments, shiftId }) {
  const items = (lineas ?? []).filter((l) => l.cantidad > 0);
  if (items.length === 0) throw new Error('La venta no tiene productos.');

  const saleId = db.crearId();
  const createdAt = new Date().toISOString();

  const saleItems = [];
  const variantesActualizadas = [];
  let total = 0;

  for (const { variantId, cantidad } of items) {
    // Releemos de la base: el stock manda el que está guardado, no el
    // que la pantalla creía tener.
    const variante = await db.obtener(STORES.VARIANTES, variantId);
    if (!variante) throw new Error('Un producto de la venta ya no existe.');

    const producto = await db.obtener(STORES.PRODUCTOS, variante.productId);
    const banda = producto ? await db.obtener(STORES.BANDAS, producto.bandId) : null;
    const etiquetaTalla = variante.size ? `Talla ${variante.size}` : 'Única';

    if (variante.stock < cantidad) {
      const nombre = producto?.name ?? 'producto';
      throw new Error(`Stock insuficiente de ${nombre} (${etiquetaTalla}): quedan ${variante.stock}.`);
    }

    const unitPrice = precioDeVariante(variante, producto ?? {});
    total += unitPrice * cantidad;

    saleItems.push({
      id: db.crearId(),
      saleId,
      productId: variante.productId,
      variantId: variante.id,
      // --- snapshots al momento de vender ---
      productName: producto?.name ?? 'Producto eliminado',
      variantDescription: variante.size ? `Talla ${variante.size}` : null,
      bandName: banda?.name ?? null,
      bandId: banda?.id ?? null,
      // --- cantidades ---
      quantity: cantidad,
      unitPrice,
    });

    variantesActualizadas.push({ ...variante, stock: variante.stock - cantidad });
  }

  // Recién ahora conocemos el total, así que validamos los pagos contra él.
  // Si no cuadran (uno solo o varios mezclados), no se registra la venta.
  const pagos = normalizarPagos(payments, total);

  const venta = {
    id: saleId, shiftId, total, payments: pagos, createdAt,
    // Se llenan si la venta se anula (ver anularVenta). Los dejamos
    // explícitos en null para que el registro sea legible tal cual.
    voidedAt: null,
    refunds: [],
  };

  await db.guardarVenta(venta, saleItems, variantesActualizadas);
  return venta;
}

/* ------------------------------------------------------------
   anularVenta
   ------------------------------------------------------------
   Anula una venta completa: devuelve el stock al inventario y registra
   con qué medios se devolvió la plata.

   La venta NO se borra: queda marcada con voidedAt y sus refunds. Así el
   Excel puede mostrar que existió y que se anuló, en vez de que la venta
   simplemente desaparezca del historial.

   Las devoluciones pueden mezclarse igual que los pagos (parte en
   efectivo, parte por transferencia), y no tienen por qué usar el mismo
   medio con que se pagó: se puede cobrar con tarjeta y devolver por
   transferencia. Lo único obligatorio es que sumen el total de la venta.
   ------------------------------------------------------------ */
export async function anularVenta({ saleId, refunds }) {
  const venta = await db.obtener(STORES.VENTAS, saleId);
  if (!venta) throw new Error('La venta ya no existe.');
  if (venta.voidedAt) throw new Error('Esta venta ya estaba anulada.');

  const devoluciones = normalizarDevoluciones(refunds, venta.total);

  // Devolvemos al stock lo que se había descontado.
  const items = await db.itemsDeVenta(saleId);
  const variantesActualizadas = [];
  for (const item of items) {
    if (!item.variantId) continue;
    const variante = await db.obtener(STORES.VARIANTES, item.variantId);
    // Si la variante ya no existe (se borró el producto), no hay dónde
    // devolver el stock: la anulación igual procede.
    if (variante) {
      variantesActualizadas.push({ ...variante, stock: variante.stock + item.quantity });
    }
  }

  const anulada = { ...venta, voidedAt: new Date().toISOString(), refunds: devoluciones };

  // Misma transacción atómica que al vender: la marca de anulada y la
  // devolución del stock entran juntas o no entran. (No pasamos ítems:
  // las líneas de la venta quedan intactas.)
  await db.guardarVenta(anulada, [], variantesActualizadas);
  return anulada;
}

/* Valida y normaliza las devoluciones de una anulación. Misma regla que
   los pagos —tienen que sumar el total— pero restringida a los medios
   con los que sí se puede devolver. */
function normalizarDevoluciones(refunds, total) {
  const devoluciones = (refunds ?? [])
    .map((r) => ({ method: r.method, amount: Number(r.amount) }))
    .filter((r) => r.amount > 0);

  if (devoluciones.length === 0) throw new Error('Falta indicar cómo se devuelve la plata.');

  for (const d of devoluciones) {
    if (!DEVOLUCIONES.some((x) => x.valor === d.method)) {
      throw new Error(`No se puede devolver con ${etiquetaPago(d.method)}.`);
    }
    if (!Number.isFinite(d.amount) || d.amount < 0) {
      throw new Error('Hay un monto de devolución inválido.');
    }
  }

  const suma = devoluciones.reduce((s, d) => s + d.amount, 0);
  if (Math.round(suma) !== Math.round(total)) {
    throw new Error('Los montos de la devolución no suman el total de la venta.');
  }

  return devoluciones;
}
