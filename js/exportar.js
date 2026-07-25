/* ============================================================
   EXPORTAR.JS — Salida de datos: reporte del evento y respaldos
   ------------------------------------------------------------
   Dos cosas distintas, que conviene no confundir:

   1. REPORTE DEL EVENTO (.zip) — para trabajar. Un paquete con varios
      CSV, cada uno una vista ya procesada de lo que la app muestra en
      pantalla: el arqueo, cuánto vendió cada banda, el registro de
      ventas, el detalle línea por línea, el cierre de inventario y la
      bitácora. Es de solo lectura: no vuelve a entrar a la app.

   2. RESPALDO (.json) — para no perder nada. Una copia exacta de toda
      la base, que se puede volver a cargar. Si el notebook se muere o
      alguien borra los datos del navegador, esto es lo que salva el
      evento.

   Por qué un ZIP de CSV y no un solo .xlsx: un .xlsx también es un ZIP,
   pero con XML adentro que Excel valida con lupa —un detalle mal y se
   niega a abrirlo—. Un CSV lo abre con doble clic y no falla nunca, y
   juntar varios en un .zip (sin comprimir, ver zip.js) da un archivo
   ordenado por evento sin ese riesgo. Cada CSV es UNA vista con UNA
   granularidad, que es lo que los hace fáciles de filtrar y sumar: el
   archivo viejo metía datos de venta y de línea mezclados y las sumas
   salían dobladas.
   ============================================================ */

import * as db from './db.js';
import * as turnos from './turnos.js';
import * as movimientos from './movimientos.js';
import { crearZip } from './zip.js';
import { descargarArchivo, fechaLocal, generarSlug } from './ui.js';

/* ------------------------------------------------------------
   1. REPORTE DEL EVENTO
   ------------------------------------------------------------ */

/* Byte Order Mark. Va al principio de cada CSV para avisarle a Excel que
   el contenido está en UTF-8; sin él, los acentos y las ñ salen rotos.
   Se arma con fromCharCode en vez de escribir el carácter directo porque
   es invisible: en el código fuente no se vería nada entre las comillas. */
const BOM = String.fromCharCode(0xFEFF);

// Separador de columnas. Excel en español espera punto y coma; con coma
// mete todo en una sola columna.
const SEP = ';';

// Etiquetas de medio de pago para el archivo. Se definen acá y no se
// importan de ventas.js porque el rótulo que va al Excel es cosa de la
// exportación, no del dominio de la caja.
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

// Arma el texto de un CSV a partir de sus columnas y filas.
function armarCsv(columnas, filas) {
  const lineas = [columnas, ...filas].map((fila) => fila.map(escapar).join(SEP));
  // \r\n (y no solo \n) es el fin de línea que espera Excel.
  return BOM + lineas.join('\r\n');
}

// Fecha y hora locales de un instante ISO, separadas. La fecha en formato
// AAAA-MM-DD (ordena sola) y la hora en 24h, no el "05:45 p. m." de antes.
function fechaYHora(iso) {
  const d = new Date(iso);
  return {
    fecha: fechaLocal(d),
    hora: d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }),
  };
}

/* Genera los seis CSV de un evento. Cada uno responde a una pregunta que
   la app ya contesta en pantalla; acá se vuelven manipulables.

   Todo sale de turnos.resumenTurno, que es el mismo cálculo que usan las
   pantallas: así el reporte no puede discrepar de lo que se vio en la
   caja. El nº de venta reemplaza al UUID: un 1, 2, 3… cronológico que
   además cose el archivo de ventas con el de detalle. */
async function csvsDeEvento(turno) {
  const resumen = await turnos.resumenTurno(turno);
  const movs = await movimientos.listarDeTurno(turno.id);

  // Cronológicas (resumenTurno las trae al revés, de la más nueva a la más
  // vieja). El nº de venta sale de este orden.
  const ventas = [...resumen.todas].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const nDeVenta = new Map(ventas.map((v, i) => [v.id, i + 1]));
  const estadoDe = (v) => (v.voidedAt ? 'Anulada' : 'Vendida');

  // --- resumen.csv: una fila con el arqueo completo del evento ---
  const descuadresStock = (turno.closingStock ?? []).filter((s) => s.diferencia !== 0).length;
  const resumenCsv = armarCsv(
    ['Evento', 'Fecha', 'Estado', 'Efectivo inicial', 'Cobrado en efectivo',
     'Devuelto en efectivo', 'Efectivo esperado', 'Efectivo contado', 'Diferencia de caja',
     'Total vendido', 'Total anulado', 'N° ventas', 'N° anuladas',
     'Tallas contadas', 'Tallas descuadradas'],
    [[
      turno.title ?? '',
      fechaLocal(new Date(turno.openedAt)),
      turno.closedAt ? 'Cerrado' : 'Abierto',
      turno.openingFloat,
      resumen.efectivoCobrado,
      resumen.efectivoDevuelto,
      resumen.efectivoEsperado,
      turno.countedCash ?? '',
      turno.difference ?? '',
      resumen.totalVendido,
      resumen.totalAnulado,
      resumen.ventas.length,
      resumen.anuladas.length,
      (turno.closingStock ?? []).length,
      descuadresStock,
    ]],
  );

  // --- por-banda.csv: cuánto vendió cada banda (solo ventas activas) ---
  const porBanda = new Map();
  for (const venta of resumen.ventas) {
    for (const item of venta.items ?? []) {
      const banda = item.bandName ?? 'Sin banda';
      const acc = porBanda.get(banda) ?? { unidades: 0, total: 0 };
      acc.unidades += item.quantity;
      acc.total += item.unitPrice * item.quantity;
      porBanda.set(banda, acc);
    }
  }
  const porBandaCsv = armarCsv(
    ['Banda', 'Unidades vendidas', 'Total vendido'],
    [...porBanda.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'es'))
      .map(([banda, x]) => [banda, x.unidades, x.total]),
  );

  // --- ventas.csv: una fila por venta, con los medios en columnas propias ---
  const ventasCsv = armarCsv(
    ['N°', 'Fecha', 'Hora', 'Estado', 'Total', 'Efectivo', 'Tarjeta', 'Transferencia'],
    ventas.map((venta) => {
      const { fecha, hora } = fechaYHora(venta.createdAt);
      const medio = { EFECTIVO: 0, TARJETA: 0, TRANSFERENCIA: 0 };
      for (const p of venta.payments ?? []) medio[p.method] = (medio[p.method] ?? 0) + p.amount;
      return [nDeVenta.get(venta.id), fecha, hora, estadoDe(venta), venta.total,
              medio.EFECTIVO, medio.TARJETA, medio.TRANSFERENCIA];
    }),
  );

  // --- detalle.csv: una fila por línea vendida, cosida por N° de venta ---
  const detalleCsv = armarCsv(
    ['N° venta', 'Estado', 'Banda', 'Producto', 'Talla', 'Cantidad', 'Precio unitario', 'Subtotal'],
    ventas.flatMap((venta) => (venta.items ?? []).map((item) => [
      nDeVenta.get(venta.id),
      estadoDe(venta),
      item.bandName ?? 'Sin banda',
      item.productName ?? '',
      // El snapshot guarda "Talla M"; en una columna "Talla" alcanza la M.
      (item.variantDescription ?? 'Única').replace(/^Talla\s+/, ''),
      item.quantity,
      item.unitPrice,
      item.unitPrice * item.quantity,
    ])),
  );

  // --- inventario.csv: el cierre del stock, con lo que cuadró y lo que no ---
  const inventarioCsv = armarCsv(
    ['Banda', 'Producto', 'Talla', 'Esperado', 'Contado', 'Diferencia'],
    (turno.closingStock ?? []).map((s) => [
      s.bandName ?? 'Sin banda', s.productName, s.talla, s.esperado, s.contado, s.diferencia,
    ]),
  );

  // --- movimientos.csv: la bitácora del catálogo durante el evento ---
  const movimientosCsv = armarCsv(
    ['Fecha', 'Hora', 'Tipo', 'Banda', 'Producto', 'Talla', 'Desde', 'Hasta', 'Motivo'],
    // listarDeTurno los trae del más nuevo al más viejo; acá, cronológicos.
    [...movs].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((m) => {
      const { fecha, hora } = fechaYHora(m.createdAt);
      return [fecha, hora, movimientos.etiquetaTipo(m.tipo), m.bandName ?? '',
              m.productName, m.talla ?? '', m.desde ?? '', m.hasta ?? '', m.motivo ?? ''];
    }),
  );

  return [
    { nombre: 'resumen.csv', texto: resumenCsv },
    { nombre: 'por-banda.csv', texto: porBandaCsv },
    { nombre: 'ventas.csv', texto: ventasCsv },
    { nombre: 'detalle.csv', texto: detalleCsv },
    { nombre: 'inventario.csv', texto: inventarioCsv },
    { nombre: 'movimientos.csv', texto: movimientosCsv },
  ];
}

/* Descarga el reporte de un evento como un .zip. Vive acá y no en cada
   pantalla porque se ofrece en tres lugares —al cerrar, en la lista de
   eventos y en el detalle— y no tiene sentido repetir la plomería. */
export async function descargarReporteDeEvento(turno) {
  const archivos = await csvsDeEvento(turno);
  const zip = crearZip(archivos);

  // fechaLocal y no toISOString: un evento de las 21:00 en Chile es de HOY,
  // no de mañana. Ver la explicación en ui.js.
  const fecha = fechaLocal(new Date(turno.openedAt));
  // El título, si lo hay, ayuda a distinguir dos eventos del mismo día.
  const sufijo = turno.title ? `-${generarSlug(turno.title)}` : '';
  descargarArchivo(`evento-${fecha}${sufijo}.zip`, zip, 'application/zip');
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
