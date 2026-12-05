/* VARIANTES.JS — las tallas de un producto.

   Una talla no se borra nunca: vaciarla la deja en stock 0, que la saca de
   juego. Así el cambio viaja como un delta más y todos los equipos llegan
   al mismo número. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import * as productos from './productos.js';

const STORE = db.STORES.VARIANTES;

export const TALLAS = [
  { valor: '',    etiqueta: 'Única (sin talla)' },
  { valor: '10',  etiqueta: '10' },
  { valor: 'XXS', etiqueta: 'XXS' },
  { valor: 'XS',  etiqueta: 'XS' },
  { valor: 'S',   etiqueta: 'S' },
  { valor: 'M',   etiqueta: 'M' },
  { valor: 'L',   etiqueta: 'L' },
  { valor: 'XL',  etiqueta: 'XL' },
  { valor: 'XXL', etiqueta: 'XXL' },
];

// El evento de una talla es el de la banda de su producto.
async function eventoDe(productId) {
  const producto = await db.obtener(db.STORES.PRODUCTOS, productId);
  return producto ? productos.eventoDe(producto) : null;
}

const ORDEN = TALLAS.map((t) => (t.valor === '' ? null : t.valor));

export function etiquetaTalla(size) {
  if (size == null) return 'Única';
  return TALLAS.find((t) => t.valor === size)?.etiqueta ?? size;
}

export async function listarVariantesDeProducto(productId) {
  const lista = await db.variantesDeProducto(productId);
  return lista.sort((a, b) => {
    const ia = ORDEN.indexOf(a.size ?? null);
    const ib = ORDEN.indexOf(b.size ?? null);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

function parsearCantidades(mapa) {
  const objetivo = new Map();
  for (const [valor, texto] of Object.entries(mapa)) {
    const s = texto == null ? '' : String(texto).trim();
    if (s === '') continue;
    const n = Number(s);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`La cantidad de la talla ${valor || 'Única'} debe ser un número entero mayor o igual a 0.`);
    }
    objetivo.set(valor ? valor : null, n);
  }
  return objetivo;
}

export function validarCantidades(mapa) {
  parsearCantidades(mapa);
}

// Lleva las tallas de un producto a lo que dice la grilla, en una
// transacción, y deja una operación VARIANTES con altas y deltas.
export async function sincronizarTallas(productId, mapa) {
  const objetivo = parsearCantidades(mapa);

  const existentes = await db.variantesDeProducto(productId);
  const porTalla = new Map(existentes.map((v) => [v.size ?? null, v]));

  const guardar = [];
  const altas = [];
  const deltas = [];

  for (const [size, stock] of objetivo) {
    const actual = porTalla.get(size);
    if (actual) {
      if (actual.stock !== stock) {
        guardar.push({ ...actual, stock });
        deltas.push({ id: actual.id, delta: stock - actual.stock });
      }
    } else {
      const nueva = {
        id: db.crearId(), productId, size,
        color: null, colorHex: null, stock, priceOverride: null,
      };
      guardar.push(nueva);
      altas.push({ id: nueva.id, talla: size, stock });
    }
  }

  for (const [size, variante] of porTalla) {
    if (objetivo.has(size)) continue;
    if (variante.stock === 0) continue;
    guardar.push({ ...variante, stock: 0 });
    deltas.push({ id: variante.id, delta: -variante.stock });
  }

  const lote = [{ store: STORE, guardar }];

  if (guardar.length > 0) {
    lote.push(operaciones.paraLote([
      operaciones.deVariantes({ productId, altas, deltas }, await eventoDe(productId)),
    ]));
  }

  await db.escribirLote(lote);
}

// Una sola talla a un número, sin tocar las demás (que pueden estar en
// negativo por una venta sin stock). Devuelve el stock de antes, o null si
// no cambió nada.
export async function fijarStock(variantId, stock) {
  if (!Number.isInteger(stock) || stock < 0) {
    throw new Error('La cantidad va como un número entero, 0 o más.');
  }
  const actual = await db.obtener(STORE, variantId);
  if (!actual) throw new Error('Esa talla ya no existe.');
  if (actual.stock === stock) return null;

  await db.escribirLote([
    { store: STORE, guardar: [{ ...actual, stock }] },
    operaciones.paraLote([operaciones.deVariantes({
      productId: actual.productId, altas: [], deltas: [{ id: variantId, delta: stock - actual.stock }],
    }, await eventoDe(actual.productId))]),
  ]);
  return actual.stock;
}
