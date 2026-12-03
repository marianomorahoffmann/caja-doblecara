/* MOVIMIENTOS.JS — la bitácora del inventario con la caja abierta.

   Editar stock o precio pisa el dato anterior; la bitácora deja una línea
   con el antes, el después y un comentario opcional (el campo se llama
   'motivo'), para que un faltante no se pueda tapar bajando el stock. Solo
   se anotan las diferencias, con snapshots de los nombres. Lo que se carga
   en armado no se anota: ahí se está montando el inventario. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import * as variantes from './variantes.js';

const STORE = db.STORES.MOVIMIENTOS;

// Hoy se anotan ALTA, STOCK y PRECIO. BAJA y NOMBRE vienen de eventos de
// cuando con la caja abierta se podía eliminar y renombrar.
const ETIQUETAS = { ALTA: 'Alta', BAJA: 'Baja', STOCK: 'Stock', PRECIO: 'Precio', NOMBRE: 'Nombre' };

export const etiquetaTipo = (tipo) => ETIQUETAS[tipo] ?? tipo;

function armar({ shiftId = null, tipo, productName, bandName, talla = null, desde = null, hasta = null, motivo }) {
  return {
    id: db.crearId(),
    shiftId: shiftId ?? null,
    tipo,
    productName: productName ?? '',
    bandName: bandName ?? '',
    talla,
    desde,
    hasta,
    motivo: (motivo ?? '').trim(),
    createdAt: new Date().toISOString(),
  };
}

async function registrar(lineas) {
  const filas = lineas.map(armar);
  if (filas.length === 0) return filas;

  await db.escribirLote([
    { store: STORE, guardar: filas },
    operaciones.paraLote(filas.map((fila) => operaciones.deMovimiento(fila))),
  ]);
  return filas;
}

export async function registrarAlta({ shiftId, producto, bandName, variantes, motivo }) {
  await registrar([
    {
      shiftId, tipo: 'ALTA', productName: producto.name, bandName,
      hasta: producto.basePrice, motivo,
    },
    ...variantes.filter((v) => v.stock !== 0).map((v) => ({
      shiftId, tipo: 'STOCK', productName: producto.name, bandName,
      talla: v.talla, desde: 0, hasta: v.stock, motivo,
    })),
  ]);
}

// Lo que cambió en las casillas de un producto: su precio y sus tallas
// (Map de talla → unidades).
export async function registrarEdicion({ shiftId, productName, bandName, antes, despues, motivo }) {
  const lineas = [];

  if (antes.basePrice !== despues.basePrice) {
    lineas.push({
      shiftId, tipo: 'PRECIO', productName, bandName,
      desde: antes.basePrice, hasta: despues.basePrice, motivo,
    });
  }

  const tallas = new Set([...antes.tallas.keys(), ...despues.tallas.keys()]);
  for (const talla of tallas) {
    const desde = antes.tallas.get(talla) ?? 0;
    const hasta = despues.tallas.get(talla) ?? 0;
    if (desde === hasta) continue;
    lineas.push({ shiftId, tipo: 'STOCK', productName, bandName, talla, desde, hasta, motivo });
  }

  await registrar(lineas);
  return lineas.length;
}

const PESO_TIPO = { ALTA: 0, BAJA: 0, NOMBRE: 1, PRECIO: 2, STOCK: 3 };
const peso = (m) => PESO_TIPO[m.tipo] ?? 9;

const ORDEN_TALLA = variantes.TALLAS.map(
  (t) => variantes.etiquetaTalla(t.valor === '' ? null : t.valor));
const puesto = (talla) => {
  const i = ORDEN_TALLA.indexOf(talla);
  return i === -1 ? 99 : i;
};

const masNuevoPrimero = (lista) => lista.sort((a, b) =>
  b.createdAt.localeCompare(a.createdAt)
  || peso(a) - peso(b)
  || puesto(a.talla) - puesto(b.talla));

export async function listarDeTurno(shiftId) {
  return masNuevoPrimero(await db.movimientosDeTurno(shiftId));
}
