/* ============================================================
   PRODUCTOS.JS — Dominio: productos
   ------------------------------------------------------------
   Las reglas de los productos, por encima de db.js. Un producto
   pertenece a una banda (bandId), tiene un nombre y un precio.

   Sobre el "tipo" (POLERA | CD | OTHER): existe en el modelo de la
   tienda online, pero en la caja no aporta nada —acá lo único que
   importa es el nombre, el precio y las tallas—, así que no se pide
   en la interfaz. Igual guardamos type: 'OTHER' por defecto para no
   romper la paridad de campos con la tienda.

   Lo que se vende son las VARIANTES (las tallas): ver variantes.js.
   ============================================================ */

import * as db from './db.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.PRODUCTOS;

// Productos de una banda, ordenados por nombre (español).
export async function listarProductosDeBanda(bandId) {
  const lista = await db.productosDeBanda(bandId);
  return lista.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/* ------------------------------------------------------------
   Validacion compartida por crear y actualizar.
   ------------------------------------------------------------ */
function validar({ name, basePrice }) {
  const nombre = (name ?? '').trim();
  if (!nombre) throw new Error('El nombre del producto no puede estar vacío.');

  /* El precio se chequea como TEXTO antes de convertirlo. Si no, un campo
     vacío pasaría inadvertido: Number('') es 0, así que un producto sin
     precio quedaría cargado en $0 y se vendería gratis sin que nadie lo
     note hasta cuadrar la caja. */
  const textoPrecio = String(basePrice ?? '').trim();
  if (textoPrecio === '') throw new Error('Falta el precio del producto.');

  const precio = Number(textoPrecio);
  if (!Number.isFinite(precio) || precio < 0) {
    throw new Error('El precio debe ser un número mayor o igual a 0.');
  }

  return { nombre, precio };
}

/* Busca un slug libre. A diferencia de las bandas —donde dos con el
   mismo nombre es ambiguo y lo rechazamos— dos bandas distintas pueden
   vender un producto que se llama igual ("Polera Negra"). Así que en
   vez de rechazar, buscamos el primer slug libre agregando -2, -3...

   'exceptoId' es el producto que se está editando: sin él, un producto
   chocaba CONSIGO MISMO. Editar "Polera  Negra" a "Polera Negra" (un
   espacio de menos) cambia el nombre pero no el slug, así que la búsqueda
   encontraba su propio registro y le asignaba "polera-negra-2" sin que
   hubiera ningún otro producto con ese nombre. Es el mismo parámetro que
   ya usa bandas.js por el mismo motivo. */
async function slugLibre(base, exceptoId = null) {
  // El fallback va en la raíz y no solo en el primer intento: un nombre
  // que no deja letras ("!!!") daba slugs "-2", "-3" en el reintento.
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

/* ------------------------------------------------------------
   crearProducto
   ------------------------------------------------------------ */
export async function crearProducto({ bandId, name, basePrice }) {
  if (!bandId) throw new Error('El producto debe pertenecer a una banda.');
  const { nombre, precio } = validar({ name, basePrice });

  const ahora = new Date().toISOString();
  const producto = {
    id: db.crearId(),
    bandId,
    name: nombre,
    slug: await slugLibre(generarSlug(nombre)),
    type: 'OTHER',          // no se usa en la caja; presente por paridad con la tienda
    basePrice: precio,
    active: true,
    createdAt: ahora,
    updatedAt: ahora,
  };

  await db.guardar(STORE, producto);
  return producto;
}

/* ------------------------------------------------------------
   actualizarProducto — edita nombre y precio
   ------------------------------------------------------------
   Conserva id, bandId, type y createdAt; refresca updatedAt. Si cambió
   el nombre, recalcula el slug buscando uno libre.
   ------------------------------------------------------------ */
export async function actualizarProducto(id, { name, basePrice }) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('El producto ya no existe.');

  const { nombre, precio } = validar({ name, basePrice });

  const slug = nombre === actual.name
    ? actual.slug
    : await slugLibre(generarSlug(nombre), id);

  const actualizado = {
    ...actual,
    name: nombre,
    slug,
    basePrice: precio,
    updatedAt: new Date().toISOString(),
  };

  await db.guardar(STORE, actualizado);
  return actualizado;
}

/* ------------------------------------------------------------
   eliminarProducto — borra el producto y sus variantes
   ------------------------------------------------------------
   Las variantes no pueden existir sin su producto, así que al borrarlo
   arrastran con él (borrado "en cascada", a mano: IndexedDB no lo hace
   solo). Las ventas históricas NO se tocan: cada línea guarda su propio
   snapshot, así que sigue siendo legible aunque el producto ya no exista.

   Todo va en una sola transacción: borrar de a uno podía dejar el producto
   sin algunas de sus variantes, o —peor— variantes huérfanas apuntando a
   un producto que ya no existe y que nadie vuelve a mirar nunca.
   ------------------------------------------------------------ */
export async function eliminarProducto(id) {
  const variantes = await db.variantesDeProducto(id);
  await db.escribirLote([
    { store: db.STORES.VARIANTES, eliminar: variantes.map((v) => v.id) },
    { store: STORE, eliminar: [id] },
  ]);
}
