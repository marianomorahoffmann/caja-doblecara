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

   Las variantes NO se crean ni se editan de a una: siempre se pasa por
   sincronizarTallas, que recibe la grilla entera del formulario y deja
   las variantes exactamente como dice. Hubo un CRUD por variante
   (crearVariante/actualizarVariante/eliminarVariante) que ninguna
   pantalla llegó a usar, y se quitó.

   Un efecto lindo de esa decisión: la regla de "una talla, una variante"
   ya no hace falta comprobarla. El objetivo se arma en un Map con la
   talla de clave, así que una talla repetida es imposible de construir.
   ============================================================ */

import * as db from './db.js';
import * as operaciones from './operaciones.js';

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
   con el mismo mapa deja el mismo resultado.

   Los cambios se JUNTAN primero y se escriben todos al final, en una sola
   transacción. Antes se escribían de a uno dentro del bucle, y cada uno
   iba en su propia transacción: si fallaba a mitad, quedaban unas tallas
   con el stock nuevo y otras con el viejo. Y como la bitácora se escribe
   recién después de que esto termina, un fallo así no dejaba ninguna
   línea: un cambio de stock invisible, justo lo que la bitácora existe
   para impedir. O entran todas las tallas, o no entra ninguna.

   Y de acá sale también la operación que sube (Fase 3b), en esa misma
   transacción (§4.5). Se arma con lo que este cálculo YA sabe —qué
   talla es nueva, cuál cambió y por cuánto, cuál se fue— porque
   recalcularlo del otro lado obligaría al servidor a mirar el stock
   anterior, que es justo lo que no puede hacer: entre que este equipo
   leyó y el servidor aplica, otra caja pudo haber vendido. */
export async function sincronizarTallas(productId, mapa) {
  const objetivo = parsearCantidades(mapa);

  const existentes = await db.variantesDeProducto(productId);
  const porTalla = new Map(existentes.map((v) => [v.size ?? null, v]));

  const guardar = [];
  const eliminar = [];
  const altas = [];
  const deltas = [];

  // Crear las tallas nuevas y actualizar las que cambiaron de stock.
  for (const [size, stock] of objetivo) {
    const actual = porTalla.get(size);
    if (actual) {
      if (actual.stock !== stock) {
        guardar.push({ ...actual, stock });
        // La DIFERENCIA, no el número: ver operaciones.deVariantes.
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

  // Borrar las que existían pero ya no están en el objetivo.
  for (const [size, variante] of porTalla) {
    if (!objetivo.has(size)) eliminar.push(variante.id);
  }

  const lote = [{ store: STORE, guardar, eliminar }];

  /* Sin cambios no hay operación. Esto se llama en cada "Guardar",
     también cuando solo se corrigió el precio, y una operación que no
     cuenta ningún hecho es una fila de más en las dos puntas. */
  if (guardar.length > 0 || eliminar.length > 0) {
    lote.push(operaciones.paraLote([
      operaciones.deVariantes({ productId, altas, deltas, bajas: eliminar }),
    ]));
  }

  await db.escribirLote(lote);
}
