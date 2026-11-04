/* PRODUCTOS.JS — los productos de cada banda de un evento.

   El tipo da el icono y decide la forma del formulario: solo POLERA se
   carga por tallas, el resto con una sola cantidad. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.PRODUCTOS;

// El evento de un producto es el de su banda.
export async function eventoDe(producto) {
  return (await db.obtener(db.STORES.BANDAS, producto.bandId))?.shiftId ?? null;
}

async function guardarConOperacion(producto) {
  await db.escribirLote([
    { store: STORE, guardar: [producto] },
    operaciones.paraLote([operaciones.deProducto(producto, await eventoDe(producto))]),
  ]);
  return producto;
}

export const TIPOS = [
  { valor: 'POLERA',   etiqueta: 'Polera', conTallas: true },
  { valor: 'CD',       etiqueta: 'CD' },
  { valor: 'VINILO',   etiqueta: 'Vinilo' },
  { valor: 'CASSETTE', etiqueta: 'Cassette' },
  { valor: 'POSTER',   etiqueta: 'Afiche' },
  { valor: 'STICKER',  etiqueta: 'Sticker' },
  { valor: 'FANZINE',  etiqueta: 'Fanzine' },
  { valor: 'OTHER',    etiqueta: 'Otro' },
];

export const TIPO_POR_DEFECTO = 'OTHER';

export function tipoValido(tipo) {
  return TIPOS.some((t) => t.valor === tipo) ? tipo : TIPO_POR_DEFECTO;
}

export function etiquetaTipo(tipo) {
  return TIPOS.find((t) => t.valor === tipo)?.etiqueta ?? 'Otro';
}

export function tipoConTallas(tipo) {
  return TIPOS.find((t) => t.valor === tipoValido(tipo))?.conTallas === true;
}

export async function listarProductosDeBanda(bandId) {
  const lista = await db.productosDeBanda(bandId);
  return lista.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function validar({ name, basePrice }) {
  const nombre = (name ?? '').trim();
  if (!nombre) throw new Error('El nombre del producto no puede estar vacío.');

  const textoPrecio = String(basePrice ?? '').trim();
  if (textoPrecio === '') throw new Error('Falta el precio del producto.');

  const precio = Number(textoPrecio);
  if (!Number.isFinite(precio) || precio < 0) {
    throw new Error('El precio debe ser un número mayor o igual a 0.');
  }

  return { nombre, precio };
}

export async function crearProducto({ bandId, name, basePrice, type }) {
  if (!bandId) throw new Error('El producto debe pertenecer a una banda.');
  const { nombre, precio } = validar({ name, basePrice });

  const ahora = new Date().toISOString();
  return guardarConOperacion({
    id: db.crearId(),
    bandId,
    name: nombre,
    slug: generarSlug(nombre),
    type: tipoValido(type),
    basePrice: precio,
    createdAt: ahora,
    updatedAt: ahora,
  });
}

export async function actualizarProducto(id, { name, basePrice, type }) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('El producto ya no existe.');

  const { nombre, precio } = validar({ name, basePrice });

  return guardarConOperacion({
    ...actual,
    name: nombre,
    slug: generarSlug(nombre),
    type: tipoValido(type ?? actual.type),
    basePrice: precio,
    updatedAt: new Date().toISOString(),
  });
}

export async function eliminarProducto(id) {
  const producto = await db.obtener(STORE, id);
  if (!producto) throw new Error('El producto ya no existe.');

  const variantes = await db.variantesDeProducto(id);
  await db.escribirLote([
    { store: STORE, eliminar: [id] },
    { store: db.STORES.VARIANTES, eliminar: variantes.map((v) => v.id) },
    operaciones.paraLote([operaciones.deProductoEliminado(producto, await eventoDe(producto))]),
  ]);
}
