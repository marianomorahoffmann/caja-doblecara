/* ============================================================
   BANDAS.JS — Dominio: bandas
   ------------------------------------------------------------
   Capa intermedia entre la pantalla y la base de datos. db.js
   sabe guardar y leer objetos, pero no sabe que es una "banda":
   no conoce el slug, ni la regla de que no se puede borrar una
   banda que todavia tiene productos. Todo ese conocimiento
   —las REGLAS del negocio— vive aca.

   Separar dominio (este archivo) de datos (db.js) y de interfaz
   (vista-productos.js) es lo que permite, por ejemplo, cambiar
   como se ven las bandas en pantalla sin tocar ninguna regla, o
   reusar estas reglas desde otra pantalla sin copiar codigo.
   ============================================================ */

import * as db from './db.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.BANDAS;

/* ------------------------------------------------------------
   listarBandas — todas, ordenadas por nombre
   ------------------------------------------------------------
   IndexedDB devuelve los registros por orden de clave (el id, que
   es un UUID: orden aleatorio para una persona). Ordenar por nombre
   es cosa de la interfaz, asi que lo hacemos aca. localeCompare con
   'es' respeta el orden del español (la ñ despues de la n, etc.).
   ------------------------------------------------------------ */
export async function listarBandas() {
  const bandas = await db.obtenerTodos(STORE);
  return bandas.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/* ------------------------------------------------------------
   TONOS — el color con el que se identifica cada banda
   ------------------------------------------------------------
   Hay seis tonos (--banda-1..6 en tokens.css) y se reparten por
   ORDEN DE CREACION, no por el orden en que se muestran.

   La diferencia importa: las pantallas ordenan las bandas por nombre
   o por lo que vendieron, y esos dos ordenes cambian —una banda vende
   mas y sube, se agrega otra que empieza con A—. Si el tono saliera de
   la posicion en pantalla, el color de una banda cambiaria sola, que es
   exactamente lo contrario de lo que un color de identidad tiene que
   hacer. Por orden de creacion, una banda conserva su tono para
   siempre y la que se agrega toma el siguiente.

   El mapa va por NOMBRE y no por id porque tambien lo consultan las
   pantallas que solo tienen el snapshot de una venta o de un
   movimiento, donde la banda quedo guardada por su nombre. Una banda
   borrada no esta en el mapa: se queda sin tono, que es lo correcto —
   ya no es una banda del catalogo.
   ------------------------------------------------------------ */
const TONOS = 6;

export function tonosPorNombre(lista) {
  const porCreacion = [...lista].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
  return new Map(porCreacion.map((banda, i) => [banda.name, (i % TONOS) + 1]));
}

/* ------------------------------------------------------------
   Validacion compartida por crear y actualizar.
   Devuelve el nombre limpio o lanza un error con un mensaje que se
   puede mostrar tal cual al usuario.
   ------------------------------------------------------------ */
function validarNombre(name) {
  const nombre = (name ?? '').trim();
  if (!nombre) throw new Error('El nombre de la banda no puede estar vacío.');
  return nombre;
}

// Falla si ya existe OTRA banda con el mismo slug. El indice unico de
// db.js igual lo impediria, pero atrapar el error de la transaccion
// da un mensaje feo; chequear antes nos deja dar uno claro.
async function slugLibre(slug, exceptoId = null) {
  const choques = await db.buscarPorIndice(STORE, 'slug', slug);
  return choques.every((b) => b.id === exceptoId);
}

/* ------------------------------------------------------------
   crearBanda
   ------------------------------------------------------------ */
export async function crearBanda({ name }) {
  const nombre = validarNombre(name);
  const slug = generarSlug(nombre);

  if (!(await slugLibre(slug))) {
    throw new Error(`Ya existe una banda que genera el identificador «${slug}».`);
  }

  const banda = {
    id: db.crearId(),
    name: nombre,
    slug,
    active: true,
    createdAt: new Date().toISOString(),
  };

  await db.guardar(STORE, banda);
  return banda;
}

/* ------------------------------------------------------------
   actualizarBanda — edita una existente
   ------------------------------------------------------------
   Lee la banda actual, le aplica los cambios y la vuelve a guardar.
   Preserva id y createdAt (no se tocan al editar). Si cambio el
   nombre, se recalcula el slug y se revalida su unicidad.
   ------------------------------------------------------------ */
export async function actualizarBanda(id, { name }) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('La banda ya no existe.');

  const nombre = validarNombre(name);
  const slug = generarSlug(nombre);

  if (!(await slugLibre(slug, id))) {
    throw new Error(`Ya existe otra banda que genera el identificador «${slug}».`);
  }

  const actualizada = { ...actual, name: nombre, slug };
  await db.guardar(STORE, actualizada);
  return actualizada;
}

/* ------------------------------------------------------------
   eliminarBanda — con guarda
   ------------------------------------------------------------
   No se borra una banda que todavia tiene productos: dejaria
   productos "huerfanos" apuntando a una banda inexistente, y con
   ellos ventas historicas sin banda. Antes de borrar, exigimos que
   la banda este vacia. La pantalla ademas desactiva el boton en ese
   caso, pero la regla se hace cumplir aca, que es donde importa.
   ------------------------------------------------------------ */
export async function eliminarBanda(id) {
  const productos = await db.productosDeBanda(id);
  if (productos.length > 0) {
    throw new Error(`No se puede eliminar: la banda tiene ${productos.length} producto(s). Quítalos primero.`);
  }
  await db.eliminar(STORE, id);
}
