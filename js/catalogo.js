/* CATALOGO.JS — arma el árbol bandas → productos → variantes del
   inventario de un evento, que usan la caja, el armado, Editar inventario
   y el cierre. Los tonos se reparten por orden de creación dentro del
   evento (ver bandas.js). */

import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';

export async function arbol(shiftId) {
  if (!shiftId) return [];
  const todas = await bandas.listarBandasDeEvento(shiftId);
  const tonos = bandas.tonosPorNombre(todas);

  return Promise.all(todas.map(async (banda) => ({
    ...banda,
    tono: tonos.get(banda.name),
    productos: await Promise.all(
      (await productos.listarProductosDeBanda(banda.id)).map(async (producto) => ({
        ...producto,
        variantes: await variantes.listarVariantesDeProducto(producto.id),
      })),
    ),
  })));
}

export function aplanar(arbolCatalogo) {
  const filas = [];
  for (const banda of arbolCatalogo) {
    for (const producto of banda.productos) {
      for (const variante of producto.variantes) {
        filas.push({
          variantId: variante.id,
          size: variante.size,
          etiquetaTalla: variantes.etiquetaTalla(variante.size),
          stock: variante.stock,
          productId: producto.id,
          productName: producto.name,
          bandName: banda.name,
        });
      }
    }
  }
  return filas;
}

export async function variantesPlanas(shiftId) {
  return aplanar(await arbol(shiftId));
}

export function indexarPorVariante(arbolCatalogo) {
  const indice = new Map();
  for (const banda of arbolCatalogo) {
    for (const producto of banda.productos) {
      for (const variante of producto.variantes) {
        indice.set(variante.id, { variante, producto, banda });
      }
    }
  }
  return indice;
}
