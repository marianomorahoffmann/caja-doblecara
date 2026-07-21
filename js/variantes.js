/* ============================================================
   VARIANTES.JS — Dominio: variantes (tallas)
   ------------------------------------------------------------
   Una variante es lo que realmente se vende: la talla concreta de
   una polera, o la "variante única" de un CD o un sticker. El
   producto es la ficha; la variante es la unidad con stock y precio.

   Reglas de este archivo:
   - La talla puede ser una de las estándar (XS…XXL) o "Única" (null),
     para lo que no lleva talla.
   - Un producto no puede tener dos variantes con la misma talla (ni
     dos "Únicas"): sería ambiguo al vender.
   - El precio de la variante es su priceOverride si lo tiene, o el
     basePrice del producto si no. Guardar el override en null (en vez
     de copiar el precio base) hace que subir el precio del producto se
     propague solo a las variantes que no tienen precio propio.
   ============================================================ */

import * as db from './db.js';

const STORE = db.STORES.VARIANTES;

/* Tallas ofrecidas en el formulario. El valor '' representa "sin
   talla" y se guarda como null en la base (que es como lo modela la
   tienda: size = null cuando no aplica). */
export const TALLAS = [
  { valor: '',    etiqueta: 'Única (sin talla)' },
  { valor: 'XS',  etiqueta: 'XS' },
  { valor: 'S',   etiqueta: 'S' },
  { valor: 'M',   etiqueta: 'M' },
  { valor: 'L',   etiqueta: 'L' },
  { valor: 'XL',  etiqueta: 'XL' },
  { valor: 'XXL', etiqueta: 'XXL' },
];

// Orden canónico para mostrar: Única primero, después XS→XXL. Sirve
// para ordenar la lista sin depender del orden en que se cargaron.
const ORDEN = TALLAS.map((t) => (t.valor === '' ? null : t.valor));

// Etiqueta legible de una talla (null -> "Única").
export function etiquetaTalla(size) {
  if (size == null) return 'Única';
  return TALLAS.find((t) => t.valor === size)?.etiqueta ?? size;
}

// Variantes de un producto, en orden de talla.
export async function listarVariantesDeProducto(productId) {
  const lista = await db.variantesDeProducto(productId);
  return lista.sort((a, b) => {
    // Una talla desconocida (fuera de ORDEN) va al final.
    const ia = ORDEN.indexOf(a.size ?? null);
    const ib = ORDEN.indexOf(b.size ?? null);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

/* ------------------------------------------------------------
   Validacion compartida por crear y actualizar.
   Normaliza y devuelve { talla, stock, priceOverride } o lanza.
   ------------------------------------------------------------ */
function validar({ size, stock, priceOverride }) {
  // '' (Única) -> null; cualquier otra cosa, la talla tal cual.
  const talla = size ? size : null;

  // Stock: entero >= 0. Number('') es 0, asi que un campo vacio
  // significa "cero en stock", que es un default razonable.
  const unidades = Number(stock);
  if (!Number.isInteger(unidades) || unidades < 0) {
    throw new Error('El stock debe ser un número entero mayor o igual a 0.');
  }

  /* Precio propio: opcional. Vacio/nulo -> null (usa el precio base
     del producto). Si viene, debe ser un numero >= 0. */
  let override = null;
  if (priceOverride !== '' && priceOverride !== null && priceOverride !== undefined) {
    override = Number(priceOverride);
    if (!Number.isFinite(override) || override < 0) {
      throw new Error('El precio de la variante debe ser un número mayor o igual a 0.');
    }
  }

  return { talla, stock: unidades, priceOverride: override };
}

/* Comprueba que no exista ya otra variante con esa misma talla en el
   producto. IndexedDB podria imponerlo con un indice compuesto único
   [productId, size], pero nuestro esquema no lo tiene (y agregarlo
   seria una migracion), asi que lo chequeamos a mano en el dominio. */
async function tallaLibre(productId, talla, exceptoId = null) {
  const existentes = await db.variantesDeProducto(productId);
  return existentes.every((v) => (v.size ?? null) !== talla || v.id === exceptoId);
}

function errorTallaRepetida(talla) {
  return new Error(talla
    ? `Ya existe la talla ${talla} en este producto.`
    : 'Este producto ya tiene una variante única.');
}

/* ------------------------------------------------------------
   crearVariante
   ------------------------------------------------------------ */
export async function crearVariante({ productId, size, stock, priceOverride }) {
  if (!productId) throw new Error('La variante debe pertenecer a un producto.');
  const datos = validar({ size, stock, priceOverride });

  if (!(await tallaLibre(productId, datos.talla))) {
    throw errorTallaRepetida(datos.talla);
  }

  const variante = {
    id: db.crearId(),
    productId,
    size: datos.talla,
    // color/colorHex existen en el modelo (paridad con la tienda) pero
    // la caja todavia no los usa: van en null.
    color: null,
    colorHex: null,
    stock: datos.stock,
    priceOverride: datos.priceOverride,
  };

  await db.guardar(STORE, variante);
  return variante;
}

/* ------------------------------------------------------------
   actualizarVariante
   ------------------------------------------------------------ */
export async function actualizarVariante(id, { size, stock, priceOverride }) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('La variante ya no existe.');

  const datos = validar({ size, stock, priceOverride });

  if (!(await tallaLibre(actual.productId, datos.talla, id))) {
    throw errorTallaRepetida(datos.talla);
  }

  const actualizada = {
    ...actual,
    size: datos.talla,
    stock: datos.stock,
    priceOverride: datos.priceOverride,
  };

  await db.guardar(STORE, actualizada);
  return actualizada;
}

/* Borra una variante. Se permite borrar la última: un producto sin
   variantes simplemente deja de ser vendible (descontinuado), lo cual
   es una situación válida. */
export const eliminarVariante = (id) => db.eliminar(STORE, id);

/* ------------------------------------------------------------
   CARGA POR GRILLA DE TALLAS
   ------------------------------------------------------------
   La pantalla de inventario carga el stock de un producto con una
   grilla: una casilla por talla (Única, XS…XXL). Estas funciones
   traducen esa grilla al almacén.

   El "mapa" que reciben es { valorTalla: cantidadEnTexto }, donde el
   valorTalla '' es Única. Una casilla vacía significa "esta talla no
   existe en el producto"; con un número (incluido 0) significa "existe
   con ese stock". Así la misma grilla sirve para agregar una talla,
   cambiarle el stock, o quitarla (dejándola en blanco).
   ------------------------------------------------------------ */

// Convierte el mapa de la grilla en un Map(size -> stock) solo con las
// tallas presentes (casillas con número). Lanza si algún número es
// inválido, ANTES de tocar la base, para no dejar el producto a medias.
function parsearCantidades(mapa) {
  const objetivo = new Map();
  for (const [valor, texto] of Object.entries(mapa)) {
    const s = texto == null ? '' : String(texto).trim();
    if (s === '') continue;                 // casilla vacía: talla ausente
    const n = Number(s);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`La cantidad de la talla ${valor || 'Única'} debe ser un número entero mayor o igual a 0.`);
    }
    objetivo.set(valor ? valor : null, n);  // '' -> null (Única)
  }
  return objetivo;
}

// Valida el mapa sin escribir nada. Se usa antes de crear un producto,
// para no crearlo si alguna cantidad está mal.
export function validarCantidades(mapa) {
  parsearCantidades(mapa);
}

/* Deja las variantes del producto EXACTAMENTE como dice el mapa:
   crea las tallas nuevas, actualiza el stock de las que cambiaron, y
   borra las que quedaron en blanco. Es idempotente: llamarla dos veces
   con el mismo mapa deja el mismo resultado. */
export async function sincronizarTallas(productId, mapa) {
  const objetivo = parsearCantidades(mapa);

  const existentes = await db.variantesDeProducto(productId);
  const porTalla = new Map(existentes.map((v) => [v.size ?? null, v]));

  // Crear o actualizar las que están en el objetivo.
  for (const [size, stock] of objetivo) {
    const actual = porTalla.get(size);
    if (actual) {
      if (actual.stock !== stock) await db.guardar(STORE, { ...actual, stock });
    } else {
      await db.guardar(STORE, {
        id: db.crearId(), productId, size,
        color: null, colorHex: null, stock, priceOverride: null,
      });
    }
  }

  // Borrar las que existían pero ya no están en el objetivo.
  for (const [size, variante] of porTalla) {
    if (!objetivo.has(size)) await db.eliminar(STORE, variante.id);
  }
}
