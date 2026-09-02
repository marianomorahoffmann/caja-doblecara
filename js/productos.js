/* ============================================================
   PRODUCTOS.JS — Dominio: productos
   ------------------------------------------------------------
   Las reglas de los productos, por encima de db.js. Un producto
   pertenece a una banda (bandId), tiene un nombre y un precio.

   Lo que se vende son las VARIANTES (las tallas): ver variantes.js.
   ============================================================ */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.PRODUCTOS;

/* Igual que en bandas.js: el producto y su operación entran juntos o no
   entra ninguno (§4.5). */
async function guardarConOperacion(producto) {
  await db.escribirLote([
    { store: STORE, guardar: [producto] },
    operaciones.paraLote([operaciones.deProducto(producto)]),
  ]);
  return producto;
}


/* ------------------------------------------------------------
   TIPOS — qué es el producto
   ------------------------------------------------------------
   El campo 'type' ya existía en el modelo, heredado de la tienda, y
   hasta ahora se guardaba siempre en 'OTHER' porque la caja no lo
   pedía. Se pide: en una mesa con veinte productos, un icono se
   encuentra antes que un nombre, y el dato ya tenía dónde vivir —así
   que no hace falta ninguna migración.

   La lista es más larga que la de la tienda, que solo acepta
   POLERA/CD/OTHER. No es una dependencia: la caja es offline y no hay
   sincronización viva; el día que la tienda extienda su enum, los
   valores ya van a estar escritos igual.

   Mismo formato { valor, etiqueta } que los medios de pago en
   ventas.js: la interfaz recorre esta lista y no la conoce de memoria.

   'conTallas' es lo único que el tipo decide además del icono: si el
   formulario pide una cantidad o siete. Un CD no tiene talla, y siete
   casillas vacías al lado de la única que se usa son siete
   oportunidades de equivocarse. Solo la polera la lleva, porque es lo
   único de esta lista que es ropa; lo que tenga talla sin ser una
   polera —un buzo, un tote— abre la grilla a mano desde el formulario,
   que sale más barato que inventar un tipo por prenda.
   ------------------------------------------------------------ */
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

// Un tipo que no reconocemos vale como 'Otro': el producto se sigue
// vendiendo igual, que es lo único que no puede fallar.
export function tipoValido(tipo) {
  return TIPOS.some((t) => t.valor === tipo) ? tipo : TIPO_POR_DEFECTO;
}

export function etiquetaTipo(tipo) {
  return TIPOS.find((t) => t.valor === tipo)?.etiqueta ?? 'Otro';
}

/* Si este tipo se carga por tallas. Es una preferencia del formulario y
   no una regla del modelo: cualquier producto puede tener las variantes
   que quiera, y el que no reconocemos cuenta como sin tallas —que es la
   forma corta, la que menos estorba cuando la adivinamos mal. */
export function tipoConTallas(tipo) {
  return TIPOS.find((t) => t.valor === tipoValido(tipo))?.conTallas === true;
}

/* Si el producto sigue en el catalogo. Igual que en las bandas, se
   compara contra false para que un registro viejo sin el campo cuente
   como activo. Ver archivarProducto. */
export function estaActivo(producto) {
  return producto?.active !== false;
}

/* Productos de una banda, ordenados por nombre (español). Devuelve
   TODOS, archivados incluidos: podar es cosa de catalogo.js. */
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
   ya usa bandas.js por el mismo motivo.

   Un producto ARCHIVADO ocupa su slug igual que uno activo, y tiene que
   ser así: sigue existiendo, y el día que se recupere volvería a chocar
   con el que se hubiera creado mientras tanto. */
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

/* ------------------------------------------------------------
   actualizarProducto — edita nombre, precio y tipo
   ------------------------------------------------------------
   Conserva id, bandId y createdAt; refresca updatedAt. Si cambió el
   nombre, recalcula el slug buscando uno libre. El tipo sin declarar
   deja el que ya tenía: así un llamador que solo corrige el precio no
   le borra el icono al producto.
   ------------------------------------------------------------ */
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

/* ------------------------------------------------------------
   archivarProducto / recuperarProducto — la baja es LÓGICA
   ------------------------------------------------------------
   Un producto no se borra nunca. Se marca active: false y sale del
   catálogo; sus variantes se quedan donde están, con su stock, y
   recuperarlo lo devuelve completo.

   Antes se borraba de verdad, con sus variantes en cascada. Lo que se
   perdía no era el registro —cada línea de venta guarda su propio
   snapshot, así que el informe se lee igual— sino la IDENTIDAD: el
   mismo producto vuelto a cargar para la tocata siguiente era otro id y
   un nombre parecido, y dos eventos que vendieron la misma polera
   dejaban de poder compararse.

   Lo que se hacía con el borrado —"esta noche no llevamos esto"— ahora
   tiene su propio lugar y no toca el catálogo: las casillas de Visible
   al abrir el evento (Shift.hiddenBands / hiddenProducts). Archivar
   quedó para lo que de verdad significa: ya no lo vendemos más.
   ------------------------------------------------------------ */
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
