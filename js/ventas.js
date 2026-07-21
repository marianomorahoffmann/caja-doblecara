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
export async function registrarVenta({ lineas, paymentMethod, shiftId }) {
  const items = (lineas ?? []).filter((l) => l.cantidad > 0);
  if (items.length === 0) throw new Error('La venta no tiene productos.');
  if (!PAGOS.some((p) => p.valor === paymentMethod)) {
    throw new Error('Falta elegir el medio de pago.');
  }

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

  const venta = { id: saleId, shiftId, total, paymentMethod, createdAt };

  await db.guardarVenta(venta, saleItems, variantesActualizadas);
  return venta;
}
