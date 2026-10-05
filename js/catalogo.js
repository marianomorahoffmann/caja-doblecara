/* CATALOGO.JS — arma el árbol bandas → productos → variantes que usan la
   caja, el inventario, la apertura y el cierre.

   arbol() devuelve solo lo activo: olvidarse de podar muestra de menos, no
   de más. Los tonos se reparten antes de podar, sobre todas las bandas
   (archivadas incluidas), para que archivar u ocultar una no le cambie el
   color a las demás. */

import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';

export async function arbol() {
  const todas = await bandas.listarBandas();
  const tonos = bandas.tonosPorNombre(todas);

  return Promise.all(todas.filter(bandas.estaActiva).map(async (banda) => ({
    ...banda,
    tono: tonos.get(banda.name),
    productos: await Promise.all(
      (await productos.listarProductosDeBanda(banda.id))
        .filter(productos.estaActivo)
        .map(async (producto) => ({
          ...producto,
          variantes: await variantes.listarVariantesDeProducto(producto.id),
        }))
    ),
  })));
}

export async function archivados() {
  const todas = await bandas.listarBandas();
  const tonos = bandas.tonosPorNombre(todas);

  const conProductos = await Promise.all(todas.map(async (banda) => ({
    banda,
    lista: await productos.listarProductosDeBanda(banda.id),
  })));

  const bandasArchivadas = [];
  const productosArchivados = [];

  for (const { banda, lista } of conProductos) {
    const tono = tonos.get(banda.name);
    if (!bandas.estaActiva(banda)) {
      bandasArchivadas.push({ ...banda, tono, productos: lista.length });
      continue;
    }
    for (const producto of lista.filter((p) => !productos.estaActivo(p))) {
      productosArchivados.push({ ...producto, tono, bandName: banda.name });
    }
  }

  return { bandas: bandasArchivadas, productos: productosArchivados };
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

// Lo que se lleva a esta tocata: saca lo marcado como oculto en el evento.
export function soloVisibles(arbolCatalogo, turno) {
  const ocultas = new Set(turno?.hiddenBands ?? []);
  const ocultos = new Set(turno?.hiddenProducts ?? []);
  if (ocultas.size === 0 && ocultos.size === 0) return arbolCatalogo;

  return arbolCatalogo
    .filter((banda) => !ocultas.has(banda.id))
    .map((banda) => ({
      ...banda,
      productos: banda.productos.filter((p) => !ocultos.has(p.id)),
    }));
}

export async function variantesPlanas() {
  return aplanar(await arbol());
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
