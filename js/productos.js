/* ============================================================
   PRODUCTOS.JS — Dominio: productos
   ------------------------------------------------------------
   Las reglas de los productos, por encima de db.js. Un producto
   pertenece a una banda (bandId), tiene un tipo, y un precio base.

   Lo que se vende en realidad son las VARIANTES del producto (las
   tallas), no el producto en si. Eso se arma en la Etapa 3c. Por
   ahora este archivo gestiona la ficha del producto; su precio base
   sera el precio de la variante unica cuando el producto no tenga
   tallas, o el precio por defecto cuando si las tenga.
   ============================================================ */

import * as db from './db.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.PRODUCTOS;

/* Tipos de producto, con los mismos valores que usa la tienda
   (Product.type: POLERA | CD | OTHER). Guardamos el valor en ingles
   para que calce con la tienda; mostramos la etiqueta en español. */
export const TIPOS = [
  { valor: 'POLERA', etiqueta: 'Polera' },
  { valor: 'CD',     etiqueta: 'CD' },
  { valor: 'OTHER',  etiqueta: 'Otro' },
];

// Busca la etiqueta en español de un tipo; si el valor viniera raro,
// cae en 'Otro' en vez de romper la pantalla.
export function etiquetaTipo(valor) {
  return TIPOS.find((t) => t.valor === valor)?.etiqueta ?? 'Otro';
}

// Productos de una banda, ordenados por nombre (español).
export async function listarProductosDeBanda(bandId) {
  const lista = await db.productosDeBanda(bandId);
  return lista.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export const obtenerProducto = (id) => db.obtener(STORE, id);

// Igual que listarProductosDeBanda, pero adjunta cuántas variantes tiene
// cada producto y su stock total. La pantalla lo usa para mostrar de un
// vistazo qué productos ya son vendibles y cuánto queda. En paralelo
// (Promise.all) para no consultar producto por producto en serie.
export async function listarProductosDeBandaConStock(bandId) {
  const lista = await listarProductosDeBanda(bandId);
  return Promise.all(lista.map(async (producto) => {
    const variantes = await db.variantesDeProducto(producto.id);
    return {
      ...producto,
      numVariantes: variantes.length,
      stockTotal: variantes.reduce((suma, v) => suma + (v.stock || 0), 0),
    };
  }));
}

/* ------------------------------------------------------------
   Validacion compartida por crear y actualizar.
   ------------------------------------------------------------ */
function validar({ name, type, basePrice }) {
  const nombre = (name ?? '').trim();
  if (!nombre) throw new Error('El nombre del producto no puede estar vacío.');

  // Si el tipo no es uno de los validos, lo tratamos como 'Otro'.
  const tipo = TIPOS.some((t) => t.valor === type) ? type : 'OTHER';

  const precio = Number(basePrice);
  if (!Number.isFinite(precio) || precio < 0) {
    throw new Error('El precio base debe ser un número mayor o igual a 0.');
  }

  return { nombre, tipo, precio };
}

/* Busca un slug libre. A diferencia de las bandas —donde dos con el
   mismo nombre es ambiguo y lo rechazamos— dos bandas distintas pueden
   vender un producto que se llama igual ("Polera Negra"). Asi que en
   vez de rechazar, buscamos el primer slug libre agregando -2, -3...
   El indice de slug es unico, y esto respeta esa unicidad sin molestar
   al usuario. */
async function slugLibre(base) {
  let slug = base || 'producto';
  let n = 2;
  while ((await db.buscarPorIndice(STORE, 'slug', slug)).length > 0) {
    slug = `${base}-${n}`;
    n += 1;
  }
  return slug;
}

/* ------------------------------------------------------------
   crearProducto
   ------------------------------------------------------------ */
export async function crearProducto({ bandId, name, type, basePrice }) {
  if (!bandId) throw new Error('El producto debe pertenecer a una banda.');
  const { nombre, tipo, precio } = validar({ name, type, basePrice });

  const ahora = new Date().toISOString();
  const producto = {
    id: db.crearId(),
    bandId,
    name: nombre,
    slug: await slugLibre(generarSlug(nombre)),
    type: tipo,
    basePrice: precio,
    active: true,
    createdAt: ahora,
    updatedAt: ahora,
  };

  await db.guardar(STORE, producto);
  return producto;
}

/* ------------------------------------------------------------
   actualizarProducto — edita uno existente
   ------------------------------------------------------------
   Conserva id, bandId y createdAt; refresca updatedAt. Si cambio el
   nombre, recalcula el slug buscando uno libre (excluyendose a si
   mismo, para no chocar con su propio slug actual).
   ------------------------------------------------------------ */
export async function actualizarProducto(id, { name, type, basePrice }) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('El producto ya no existe.');

  const { nombre, tipo, precio } = validar({ name, type, basePrice });

  // Solo recalculamos el slug si cambio el nombre, para no andar
  // moviendo el slug (y su numerito) en cada edicion de precio.
  const slug = nombre === actual.name
    ? actual.slug
    : await slugLibre(generarSlug(nombre));

  const actualizado = {
    ...actual,
    name: nombre,
    slug,
    type: tipo,
    basePrice: precio,
    updatedAt: new Date().toISOString(),
  };

  await db.guardar(STORE, actualizado);
  return actualizado;
}

/* ------------------------------------------------------------
   eliminarProducto — borra el producto y sus variantes
   ------------------------------------------------------------
   Las variantes no pueden existir sin su producto, asi que al
   borrarlo arrastran con el (borrado "en cascada"). Lo hacemos a
   mano porque IndexedDB no tiene cascadas automaticas como una base
   SQL.

   Las ventas historicas NO se tocan: cada linea de venta guarda su
   propio snapshot (nombre, precio, comision), asi que sigue siendo
   legible aunque el producto ya no exista. Por eso se puede borrar
   sin miedo a romper el historial.
   ------------------------------------------------------------ */
export async function eliminarProducto(id) {
  const variantes = await db.variantesDeProducto(id);
  for (const variante of variantes) {
    await db.eliminar(db.STORES.VARIANTES, variante.id);
  }
  await db.eliminar(STORE, id);
}
