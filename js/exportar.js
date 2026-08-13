/* ============================================================
   EXPORTAR.JS — Salida de datos: el respaldo completo
   ------------------------------------------------------------
   RESPALDO (.json) — para no perder nada. Una copia exacta de toda la
   base, que se puede volver a cargar. Si el notebook se muere o alguien
   borra los datos del navegador, esto es lo que salva el evento.

   Es lo único que sale de acá. El reporte del evento —un .zip de CSV
   para procesar en Excel— vivía en este archivo y se eliminó cuando el
   informe (js/informe.js) pasó a contar lo mismo ya armado para leer:
   PDF para leer, JSON para no perder, y nada más.
   ============================================================ */

import * as db from './db.js';
import { fechaLocal } from './ui.js';

/* ------------------------------------------------------------
   1. RESPALDO COMPLETO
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
   2. RESUMEN — qué hay guardado ahora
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
