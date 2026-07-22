/* ============================================================
   EXPORTAR.JS — Salida de datos: Excel y respaldos
   ------------------------------------------------------------
   Dos cosas distintas, que conviene no confundir:

   1. EXPORTAR VENTAS (.csv) — para trabajar. Una fila por línea
      vendida, con su banda, producto, talla, cantidad y precio. Es el
      archivo que se abre en Excel para hacer los tratos con cada banda
      a mano. Es de solo lectura: no vuelve a entrar a la app.

   2. RESPALDO (.json) — para no perder nada. Una copia exacta de toda
      la base, que se puede volver a cargar. Si el notebook se muere o
      alguien borra los datos del navegador, esto es lo que salva el
      evento.

   Sobre el formato del Excel: se genera un CSV, no un .xlsx. Un .xlsx
   es un ZIP con XML adentro; armarlo a mano (sin librerías, que es la
   regla del proyecto) es posible pero si algo sale mal Excel se niega a
   abrir el archivo. El CSV lo abre con doble clic y no falla.
   ============================================================ */

import * as db from './db.js';
import { descargarArchivo, fechaLocal } from './ui.js';

const { STORES } = db;   // STORES.VENTAS etc.; para recorrer se usa db.ALMACENES_DATOS

/* ------------------------------------------------------------
   1. EXPORTAR VENTAS
   ------------------------------------------------------------ */

const COLUMNAS = [
  'Fecha', 'Hora', 'Estado', 'Banda', 'Producto', 'Talla',
  'Cantidad', 'Precio unitario', 'Subtotal', 'Medios de pago', 'Venta',
];

/* Byte Order Mark. Va al principio del archivo para avisarle a Excel que
   el contenido está en UTF-8; sin él, los acentos y las ñ salen rotos.
   Se arma con fromCharCode en vez de escribir el carácter directo porque
   es invisible: en el código fuente no se vería nada entre las comillas. */
const BOM = String.fromCharCode(0xFEFF);

// Separador de columnas. Excel en español espera punto y coma; con coma
// mete todo en una sola columna.
const SEP = ';';

/* Arma las filas: una por cada línea vendida. Trabajar a nivel de línea
   (y no de venta) es lo que permite después, en Excel, sumar por banda
   o por producto con una tabla dinámica. */
async function filasDeVentas({ shiftId = null } = {}) {
  // Con shiftId se exporta un evento puntual (que es lo normal: los tratos
  // se hacen evento por evento). Sin él, todo lo que haya.
  const ventas = shiftId
    ? await db.ventasDeTurno(shiftId)
    : await db.obtenerTodos(STORES.VENTAS);
  const items = await db.obtenerTodos(STORES.ITEMS);

  // Agrupamos las líneas por venta, para no recorrer todo por cada una.
  const porVenta = new Map();
  for (const item of items) {
    if (!porVenta.has(item.saleId)) porVenta.set(item.saleId, []);
    porVenta.get(item.saleId).push(item);
  }

  ventas.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const filas = [];
  for (const venta of ventas) {
    const fecha = new Date(venta.createdAt);
    const medios = (venta.payments ?? [])
      .map((p) => `${etiqueta(p.method)} ${p.amount}`)
      .join(' + ');

    for (const item of porVenta.get(venta.id) ?? []) {
      filas.push([
        fecha.toLocaleDateString('es-CL'),
        fecha.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }),
        venta.voidedAt ? 'Anulada' : 'Vendida',
        item.bandName ?? '',
        item.productName ?? '',
        // El snapshot guarda "Talla M"; en una columna que ya se llama
        // "Talla" alcanza con la M.
        (item.variantDescription ?? 'Única').replace(/^Talla\s+/, ''),
        item.quantity,
        item.unitPrice,
        item.unitPrice * item.quantity,
        medios,
        venta.id,
      ]);
    }
  }
  return filas;
}

// Etiquetas de medio de pago para el archivo. Se definen acá y no se
// importan de ventas.js porque eso es dominio de la caja, no de la
// exportación.
function etiqueta(metodo) {
  return { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia' }[metodo] ?? metodo;
}

/* Escapa un valor para CSV: si trae el separador, comillas o saltos de
   línea, va entre comillas, y las comillas internas se duplican. Es la
   convención que entiende Excel. Los números salen crudos (15000, sin
   "$" ni puntos) para que Excel los tome como números y no como texto. */
function escapar(valor) {
  const texto = String(valor ?? '');
  return /[;"\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

async function csvDeVentas(opciones = {}) {
  const filas = await filasDeVentas(opciones);
  const lineas = [COLUMNAS, ...filas].map((fila) => fila.map(escapar).join(SEP));
  // \r\n (y no solo \n) es el fin de línea que espera Excel.
  return BOM + lineas.join('\r\n');
}

/* Descarga las ventas de un evento. Vive acá y no en cada pantalla porque
   se ofrece en tres lugares —al cerrar, en la lista de eventos y en el
   detalle— y no tiene sentido repetir la plomería tres veces. */
export async function descargarVentasDeEvento(turno) {
  const csv = await csvDeVentas({ shiftId: turno.id });
  // fechaLocal y no toISOString: un evento de las 21:00 en Chile es de HOY,
  // no de mañana. Ver la explicación en ui.js.
  const fecha = fechaLocal(new Date(turno.openedAt));
  descargarArchivo(`ventas-${fecha}.csv`, csv, 'text/csv;charset=utf-8');
}

/* ------------------------------------------------------------
   2. RESPALDO COMPLETO
   ------------------------------------------------------------ */

const FORMATO_RESPALDO = 1;

// Copia exacta de los seis almacenes, con una cabecera para saber qué es
// y de cuándo, y poder validarla al restaurar.
export async function respaldoCompleto() {
  const datos = {};
  for (const store of db.ALMACENES_DATOS) {
    datos[store] = await db.obtenerTodos(store);
  }
  return {
    app: 'caja-doblecara',
    formato: FORMATO_RESPALDO,
    exportadoEl: new Date().toISOString(),
    datos,
  };
}

/* Restaura un respaldo, reemplazando TODO lo que haya.
   Valida antes de tocar nada: un archivo que no es un respaldo nuestro
   (o de un formato más nuevo) se rechaza con un mensaje claro, en vez de
   dejar la base a medio llenar. */
export async function restaurarRespaldo(respaldo) {
  if (!respaldo || typeof respaldo !== 'object') {
    throw new Error('El archivo no es un respaldo válido.');
  }
  if (respaldo.app !== 'caja-doblecara') {
    throw new Error('Ese archivo no es un respaldo de esta aplicación.');
  }
  /* Se compara contra un número, no contra 'respaldo.formato' directo: si
     el campo faltara, 'undefined > 1' es false y el archivo pasaba el
     control sin tener formato declarado. */
  const formato = Number(respaldo.formato);
  if (!Number.isInteger(formato) || formato < 1) {
    throw new Error('El respaldo no dice de qué formato es. Puede estar incompleto o corrupto.');
  }
  if (formato > FORMATO_RESPALDO) {
    throw new Error('El respaldo es de una versión más nueva de la app. Actualiza la app para poder abrirlo.');
  }
  if (!respaldo.datos || typeof respaldo.datos !== 'object') {
    throw new Error('El respaldo no tiene datos.');
  }

  // Cada almacén debe traer una lista (o nada).
  for (const store of db.ALMACENES_DATOS) {
    const contenido = respaldo.datos[store];
    if (contenido !== undefined && !Array.isArray(contenido)) {
      throw new Error(`El respaldo tiene el almacén "${store}" con un formato raro.`);
    }
  }

  await db.reemplazarTodo(respaldo.datos);
}

/* ------------------------------------------------------------
   3. RESUMEN — qué hay guardado ahora
   ------------------------------------------------------------ */

export async function resumenDatos() {
  const conteo = {};
  for (const store of db.ALMACENES_DATOS) {
    conteo[store] = await db.contar(store);
  }
  return conteo;
}

// Nombre de archivo con la fecha de hoy: respaldo-caja-2026-07-21.json
export function nombreConFecha(base, extension) {
  return `${base}-${fechaLocal()}.${extension}`;
}
