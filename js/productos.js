/* PRODUCTOS.JS — los productos de cada banda. No se borran: se archivan.

   El tipo da el icono y decide la forma del formulario: solo POLERA se
   carga por tallas, el resto con una sola cantidad. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.PRODUCTOS;

async function guardarConOperacion(producto) {
  await db.escribirLote([
    { store: STORE, guardar: [producto] },
    operaciones.paraLote([operaciones.deProducto(producto)]),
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

export function estaActivo(producto) {
  return producto?.active !== false;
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

// Dos productos pueden llamarse igual (en bandas distintas): en vez de
// rechazar, se busca el primer slug libre agregando -2, -3...
async function slugLibre(base, exceptoId = null) {
  const raiz = base || 'producto';
  let slug = raiz;
  let n = 2;

  const ocupado = async (s) => {
    const choques = await db.buscarPorIndice(STORE, 'slug', s);
    return choques.some((p) => p.id !== exceptoId);
  };

  while (await ocupado(slug)) {
    slug = `${raiz}-${n}`;
    n += 1;
  }
  return slug;
}

export async function crearProducto({ bandId, name, basePrice, type }) {
  if (!bandId) throw new Error('El producto debe pertenecer a una banda.');
  const { nombre, precio } = validar({ name, basePrice });

  const ahora = new Date().toISOString();
  const producto = {
    id: db.crearId(),
    bandId,
    name: nombre,
    slug: await slugLibre(generarSlug(nombre)),
    type: tipoValido(type),
    basePrice: precio,
    active: true,
    createdAt: ahora,
    updatedAt: ahora,
  };

  return guardarConOperacion(producto);
}

export async function actualizarProducto(id, { name, basePrice, type }) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('El producto ya no existe.');

  const { nombre, precio } = validar({ name, basePrice });

  const slug = nombre === actual.name
    ? actual.slug
    : await slugLibre(generarSlug(nombre), id);

  return guardarConOperacion({
    ...actual,
    name: nombre,
    slug,
    type: tipoValido(type ?? actual.type),
    basePrice: precio,
    updatedAt: new Date().toISOString(),
  });
}

async function marcarActivo(id, active) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('El producto ya no existe.');

  return guardarConOperacion({ ...actual, active, updatedAt: new Date().toISOString() });
}

export function archivarProducto(id) {
  return marcarActivo(id, false);
}

export function recuperarProducto(id) {
  return marcarActivo(id, true);
}
