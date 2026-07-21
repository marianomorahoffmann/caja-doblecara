/* ============================================================
   VENTAS.JS — Dominio: ventas
   ------------------------------------------------------------
   Registrar una venta es la operación central de la caja, y la más
   delicada. Este archivo la arma y la confirma:

   1. Relee cada variante de la base (no confía en lo que tenía la
      pantalla: el stock pudo cambiar) y valida que alcance.
   2. Arma cada línea con SNAPSHOTS: guarda el nombre del producto, la
      banda, el precio y la comisión TAL COMO ESTÁN AL VENDER. Así,
      aunque después se edite o borre el producto, la venta —y la
      liquidación— siguen siendo fieles a lo que realmente pasó.
   3. Descuenta el stock de cada variante.
   4. Guarda cabecera + líneas + stock en una sola transacción atómica
      (db.guardarVenta): o entra todo, o no entra nada.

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
      commissionPct: banda?.commissionPct ?? 0,
      // --- cantidades ---
      quantity: cantidad,
      unitPrice,
    });

    variantesActualizadas.push({ ...variante, stock: variante.stock - cantidad });
  }

  // Recién ahora conocemos el total, así que validamos los pagos contra él.
  // Si no cuadran (uno solo o varios mezclados), no se registra la venta.
  const pagos = normalizarPagos(payments, total);

  const venta = { id: saleId, shiftId, total, payments: pagos, createdAt };

  await db.guardarVenta(venta, saleItems, variantesActualizadas);
  return venta;
}
