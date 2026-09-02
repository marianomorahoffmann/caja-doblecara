/* ============================================================
   CATALOGO.JS — Armar el árbol de bandas → productos → variantes
   ------------------------------------------------------------
   Tres pantallas necesitan lo mismo: el inventario completo con sus
   nombres y su stock. La caja (para vender), el inventario (para
   editarlo) y el cierre (para contarlo).

   Estaba escrito dos veces; con la tercera pasó a vivir acá. No es
   dominio nuevo: solo junta lo que ya saben bandas.js, productos.js
   y variantes.js, en la forma en que las pantallas lo consumen.
   ============================================================ */

import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';

/* Árbol completo: bandas, con sus productos, con sus variantes.
   Las consultas de cada nivel van en paralelo (Promise.all): son
   locales y por índice, así que sale barato.

   Cada banda viaja con su 'tono' (1..6): el color con el que se la
   identifica en pantalla. Se calcula acá, una vez, porque depende de
   TODAS las bandas —es un reparto, no una propiedad de cada una— y
   las tres pantallas que consumen el árbol lo necesitan igual. */
export async function arbol() {
  const lista = await bandas.listarBandas();
  const tonos = bandas.tonosPorNombre(lista);
  return Promise.all(lista.map(async (banda) => ({
    ...banda,
    tono: tonos.get(banda.name),
    productos: await Promise.all(
      (await productos.listarProductosDeBanda(banda.id)).map(async (producto) => ({
        ...producto,
        variantes: await variantes.listarVariantesDeProducto(producto.id),
      }))
    ),
  })));
}

/* La misma información, pero aplanada: una entrada por variante, con
   el nombre de su producto y su banda al lado. Es lo que necesita el
   conteo del cierre, donde lo que importa es recorrer todas las
   variantes una por una sin perder de vista a qué producto pertenecen. */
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

/* El árbol podado a lo que se lleva a UN evento.
   ------------------------------------------------------------
   Un sello puede tener cinco bandas en el catálogo y llevar dos a la
   tocata del sábado. Lo que no se lleva no tiene por qué estar en la
   caja: cada botón de más es uno que hay que esquivar cobrando, con
   gente esperando.

   Se guarda lo OCULTO y no lo visible (Shift.hiddenBands y
   hiddenProducts), y la diferencia importa. Con una lista de lo
   visible, un producto creado a mitad de evento no estaría en ella y
   nacería invisible —habría que acordarse de sumarlo—. Con una de lo
   oculto, lo nuevo se ve, que es lo que uno espera de algo que acaba de
   crear. Y una lista vacía significa "todo", así que los eventos de
   antes de este cambio funcionan igual sin migrar nada.

   Los tonos NO se recalculan acá: llegan repartidos desde arbol(),
   sobre todas las bandas. Si se repartieran sobre las visibles,
   esconder una banda le cambiaría el color a las demás, que es lo
   contrario de lo que un color de identidad tiene que hacer. */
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

// Atajo para cuando solo hace falta la lista plana.
export async function variantesPlanas() {
  return aplanar(await arbol());
}

/* Índice variantId -> { variante, producto, banda }, para buscar los
   datos de una variante al vuelo (lo usa el carrito de la caja). */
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
