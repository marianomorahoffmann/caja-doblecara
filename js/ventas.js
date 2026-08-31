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
      realmente pasó — que es lo que después cuenta el informe.
   3. Descuenta el stock de cada variante.
   4. Guarda cabecera + líneas + stock —y la operación que hay que
      subir— en una sola transacción atómica (db.guardarVenta): o entra
      todo, o no entra nada.

   También vive acá la anulación de una venta (anularVenta), que devuelve
   el stock y —según qué haya pasado— con qué medios se devolvió el dinero.

   Los nombres de campo de SaleItem calcan los de OrderItem de la
   tienda (productName, variantDescription, bandName, quantity,
   unitPrice), para poder cruzar las ventas del evento con las online.
   ============================================================ */

import * as db from './db.js';
import * as operaciones from './operaciones.js';

const { STORES } = db;

/* La tarjeta es el único medio con nombre propio en el código: es el
   que no admite devolución (ver DEVOLUCIONES) y el que cobra comisión
   (ver ajustes.js). Con la constante, quien la busque encuentra los
   dos lugares; con la cadena suelta repetida, no. */
export const TARJETA = 'TARJETA';

/* Medios de pago. El valor se guarda en la venta; la etiqueta se
   muestra. Son los tres típicos de un evento. */
export const PAGOS = [
  { valor: 'EFECTIVO',      etiqueta: 'Efectivo' },
  { valor: TARJETA,         etiqueta: 'Tarjeta' },
  { valor: 'TRANSFERENCIA', etiqueta: 'Transferencia' },
];

export function etiquetaPago(valor) {
  return PAGOS.find((p) => p.valor === valor)?.etiqueta ?? valor;
}

/* Medios con los que se puede DEVOLVER dinero al anular una venta.
   La tarjeta queda afuera: una devolución a tarjeta no se hace desde la
   caja (la maneja el banco / el proveedor del posnet). Así que aunque la
   venta se haya pagado con tarjeta, el dinero vuelve en efectivo o por
   transferencia. Se deriva de PAGOS para que no se desincronicen. */
export const DEVOLUCIONES = PAGOS.filter((p) => p.valor !== TARJETA);

/* ------------------------------------------------------------
   Por qué se anula una venta
   ------------------------------------------------------------
   Anular se usa para dos cosas que no se parecen en nada:

     ERROR   — se registró algo que nunca pasó (un doble click, un
               tipeo). No hay dinero que mover: nunca entró. La venta
               no entra en ningún total y queda aparte, como una
               corrección del registro.
     REFUND  — el cliente devolvió la mercadería. El dinero entró y
               ahora sale, con los medios que se declaren.

   Antes había un solo botón que asumía siempre el segundo caso y
   obligaba a declarar una devolución que sumara el total. Con eso, un
   doble click quedaba registrado como una venta MÁS una devolución de
   dinero que jamás salió del cajón: la aritmética cuadraba y el registro
   mentía. La pregunta "¿qué pasó?" es la que ya se estaba respondiendo
   en la cabeza antes de apretar.

   Las ventas anuladas antes de este cambio no tienen el campo, y todas
   eran devoluciones —era lo único que el formulario permitía—, así que
   la falta del dato se lee como REFUND (ver motivoAnulacion). */
export const ERROR_DE_REGISTRO = 'ERROR';
export const DEVOLUCION = 'REFUND';

export const MOTIVOS_ANULACION = [
  { valor: ERROR_DE_REGISTRO, etiqueta: 'Se registró por error', detalle: 'La venta nunca ocurrió. No se mueve dinero.' },
  { valor: DEVOLUCION,        etiqueta: 'El cliente devolvió',   detalle: 'Vuelve la mercadería y sale dinero del cajón.' },
];

export function motivoAnulacion(venta) {
  if (!venta?.voidedAt) return null;
  return venta.voidReason ?? DEVOLUCION;
}

/* Una venta que nunca ocurrió. Lo consultan el resumen del turno y el
   informe para dejarla fuera de todos los totales: si sumara al cobrado,
   el arqueo esperaría dinero que nadie recibió. */
export function esErrorDeRegistro(venta) {
  return motivoAnulacion(venta) === ERROR_DE_REGISTRO;
}

/* Cuánto de esta venta se cobró con tarjeta.
   Casi siempre es 0 o el total, pero un pago mixto (parte efectivo,
   parte tarjeta) deja un monto intermedio, y es sobre ESE monto que
   corre la comisión. Vive acá y no en el informe porque es una
   pregunta sobre la venta, no sobre cómo se imprime. */
export function montoConTarjeta(venta) {
  return (venta.payments ?? []).reduce((s, p) => (p.method === TARJETA ? s + p.amount : s), 0);
}

/* Valida y normaliza los pagos de una venta.
   payments: [{ method, amount }]. Puede haber uno (pago simple) o varios
   (pago mixto: parte en efectivo, parte con tarjeta, etc.). La única
   regla dura es que la suma de los montos coincida con el total: la caja
   no se cierra si el dinero no cuadra.
   Devuelve la lista limpia (solo montos > 0) o lanza con un mensaje. */
function normalizarPagos(payments, total) {
  const montos = (payments ?? []).map((p) => ({ method: p.method, amount: Number(p.amount) }));

  /* El orden importa: primero se VALIDA y después se descartan los ceros.
     Al revés (que era como estaba) el filtro se comía los NaN y los
     negativos —NaN > 0 es false— y el chequeo de acá abajo no se podía
     ejecutar nunca. Un monto ilegible terminaba reportado como "no suman
     el total", que manda a revisar el número equivocado. */
  for (const p of montos) {
    if (!PAGOS.some((x) => x.valor === p.method)) {
      throw new Error('Hay un medio de pago inválido.');
    }
    if (!Number.isFinite(p.amount) || p.amount < 0) {
      throw new Error('Hay un monto de pago inválido.');
    }
  }

  // Los montos en cero no se guardan: un pago de $0 no es un pago.
  const pagos = montos.filter((p) => p.amount > 0);
  if (pagos.length === 0) throw new Error('Falta indicar cómo se paga.');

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
  const movimientos = [];
  let total = 0;

  for (const { variantId, cantidad } of items) {
    /* Releemos de la base para armar la linea: precio y nombres salen de
       lo que hay guardado, no de lo que la pantalla creia tener.

       Ojo: el chequeo de stock de acá abajo es solo para poder dar un
       mensaje claro ANTES de cobrar. La garantia de verdad la da
       db.guardarVenta, que vuelve a leer el stock dentro de su propia
       transaccion; entre esta lectura y aquella escritura todavia cabe
       otra venta. */
    const variante = await db.obtener(STORES.VARIANTES, variantId);
    if (!variante) throw new Error('Un producto de la venta ya no existe.');

    const producto = await db.obtener(STORES.PRODUCTOS, variante.productId);
    const banda = producto ? await db.obtener(STORES.BANDAS, producto.bandId) : null;
    const etiquetaTalla = variante.size ? `Talla ${variante.size}` : 'Única';
    const nombre = `${producto?.name ?? 'producto'} (${etiquetaTalla})`;

    if (variante.stock < cantidad) {
      throw new Error(`Stock insuficiente de ${nombre}: quedan ${variante.stock}.`);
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
      // El tipo también es snapshot: el icono del informe tiene que ser
      // el de lo que se vendió, aunque después el producto se reclasifique.
      productType: producto?.type ?? null,
      variantDescription: variante.size ? `Talla ${variante.size}` : null,
      bandName: banda?.name ?? null,
      bandId: banda?.id ?? null,
      // --- cantidades ---
      quantity: cantidad,
      unitPrice,
    });

    // Vender resta: el delta va en negativo.
    movimientos.push({ variantId: variante.id, delta: -cantidad, nombre });
  }

  // Recién ahora conocemos el total, así que validamos los pagos contra él.
  // Si no cuadran (uno solo o varios mezclados), no se registra la venta.
  const pagos = normalizarPagos(payments, total);

  const venta = {
    id: saleId, shiftId, total, payments: pagos, createdAt,
    // Se llenan si la venta se anula (ver anularVenta). Los dejamos
    // explícitos en null para que el registro sea legible tal cual.
    voidedAt: null,
    voidReason: null,
    refunds: [],
  };

  /* La operación va en la MISMA transacción que la venta. Si la venta se
     confirmara y la operación no, la venta existiría acá y no subiría
     nunca — y en pantalla se vería perfecta, que es lo peor de todo
     (SINCRONIZACION.md §4.5). */
  await db.guardarVenta(venta, saleItems, movimientos, [operaciones.deVenta(venta, saleItems)]);
  return venta;
}

/* ------------------------------------------------------------
   anularVenta
   ------------------------------------------------------------
   Anula una venta completa: siempre devuelve el stock al inventario, y
   según el motivo (ver MOTIVOS_ANULACION) registra o no una devolución
   de dinero.

     reason: 'ERROR'  — no lleva refunds. El dinero nunca entró.
     reason: 'REFUND' — refunds obligatorios, tienen que sumar el total.

   La venta NO se borra: queda marcada con voidedAt, su motivo y sus
   refunds. Así el informe puede mostrar que existió y que se anuló, en
   vez de que la venta simplemente desaparezca del historial.

   Las devoluciones pueden mezclarse igual que los pagos (parte en
   efectivo, parte por transferencia), y no tienen por qué usar el mismo
   medio con que se pagó: se puede cobrar con tarjeta y devolver por
   transferencia. Lo único obligatorio es que sumen el total de la venta.
   ------------------------------------------------------------ */
export async function anularVenta({ saleId, reason, refunds }) {
  if (!MOTIVOS_ANULACION.some((m) => m.valor === reason)) {
    throw new Error('Falta indicar qué pasó con la venta.');
  }

  const venta = await db.obtener(STORES.VENTAS, saleId);
  if (!venta) throw new Error('La venta ya no existe.');
  if (venta.voidedAt) throw new Error('Esta venta ya estaba anulada.');

  /* Una corrección no mueve dinero, así que no hay devolución que
     declarar. Y si viniera una, se descarta a propósito: registrar los
     dos datos juntos sería volver a la contradicción que este motivo
     existe para evitar. */
  const devoluciones = reason === ERROR_DE_REGISTRO
    ? []
    : normalizarDevoluciones(refunds, venta.total);

  /* Devolvemos al stock lo que se había descontado. Mismos deltas que al
     vender pero con el signo al revés — y, como allá, la lectura del stock
     ocurre dentro de la transacción, no acá. Si la variante ya no existe
     (se borró el producto) no hay dónde devolver, y la anulación igual
     procede: eso lo resuelve db.guardarVenta. */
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

  // Misma transacción atómica que al vender: la marca de anulada, la
  // devolución del stock y la operación entran juntas o no entran. (No
  // pasamos ítems: las líneas de la venta quedan intactas.)
  await db.guardarVenta(anulada, [], movimientos, [operaciones.deAnulacion(anulada)]);
  return anulada;
}

/* Valida y normaliza las devoluciones de una anulación. Misma regla que
   los pagos —tienen que sumar el total— pero restringida a los medios
   con los que sí se puede devolver. */
function normalizarDevoluciones(refunds, total) {
  const montos = (refunds ?? []).map((r) => ({ method: r.method, amount: Number(r.amount) }));

  // Validar antes de filtrar, por el mismo motivo que en normalizarPagos.
  for (const d of montos) {
    if (!DEVOLUCIONES.some((x) => x.valor === d.method)) {
      throw new Error(`No se puede devolver con ${etiquetaPago(d.method)}.`);
    }
    if (!Number.isFinite(d.amount) || d.amount < 0) {
      throw new Error('Hay un monto de devolución inválido.');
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
