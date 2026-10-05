/* MOVIMIENTOS.JS — la bitácora del catálogo.

   Editar stock, precio o nombre pisa el dato anterior; la bitácora deja
   una línea con el antes, el después y un motivo, para que un faltante no
   se pueda tapar bajando el stock. Solo se anotan las diferencias, con
   snapshots de los nombres. Con evento abierto la línea cuelga de él; sin
   evento, queda suelta (shiftId null). La apertura no anota. */

import * as db from './db.js';
import * as turnos from './turnos.js';
import * as operaciones from './operaciones.js';
import * as variantes from './variantes.js';

const STORE = db.STORES.MOVIMIENTOS;

const TIPOS = {
  ALTA:   { etiqueta: 'Alta',   descripcion: 'Producto nuevo' },
  BAJA:   { etiqueta: 'Baja',   descripcion: 'Producto eliminado' },
  STOCK:  { etiqueta: 'Stock',  descripcion: 'Cambio de unidades' },
  PRECIO: { etiqueta: 'Precio', descripcion: 'Cambio de precio' },
  NOMBRE: { etiqueta: 'Nombre', descripcion: 'Cambio de nombre' },
};

export const etiquetaTipo = (tipo) => TIPOS[tipo]?.etiqueta ?? tipo;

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

export async function eventoEnCurso() {
  return await turnos.turnoAbierto();
}

export async function registrarAlta({ shiftId, producto, bandName, variantes, motivo }) {
  await registrar([
    {
      shiftId, tipo: 'ALTA', productName: producto.name, bandName,
      hasta: producto.basePrice, motivo,
    },
    ...variantes.map((v) => ({
      shiftId, tipo: 'STOCK', productName: producto.name, bandName,
      talla: v.talla, desde: 0, hasta: v.stock, motivo,
    })),
  ]);
}

export async function registrarBaja({ shiftId, producto, bandName, variantes, motivo }) {
  const unidades = variantes.reduce((s, v) => s + v.stock, 0);
  await registrar([
    {
      shiftId, tipo: 'BAJA', productName: producto.name, bandName,
      desde: unidades, hasta: 0, motivo,
    },
    ...variantes
      .filter((v) => v.stock > 0)
      .map((v) => ({
        shiftId, tipo: 'BAJA', productName: producto.name, bandName,
        talla: v.talla, desde: v.stock, hasta: 0, motivo,
      })),
  ]);
}

export async function registrarEdicion({ shiftId, antes, despues, bandName, motivo }) {
  const lineas = [];
  const nombre = despues.name;

  if (antes.name !== despues.name) {
    lineas.push({
      shiftId, tipo: 'NOMBRE', productName: nombre, bandName,
      desde: antes.name, hasta: despues.name, motivo,
    });
  }

  if (antes.basePrice !== despues.basePrice) {
    lineas.push({
      shiftId, tipo: 'PRECIO', productName: nombre, bandName,
      desde: antes.basePrice, hasta: despues.basePrice, motivo,
    });
  }

  const tallas = new Set([...antes.tallas.keys(), ...despues.tallas.keys()]);
  for (const talla of tallas) {
    const desde = antes.tallas.get(talla) ?? 0;
    const hasta = despues.tallas.get(talla) ?? 0;
    if (desde === hasta) continue;
    lineas.push({ shiftId, tipo: 'STOCK', productName: nombre, bandName, talla, desde, hasta, motivo });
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

export async function listarSinEvento() {
  return masNuevoPrimero(await db.movimientosSinTurno());
}
