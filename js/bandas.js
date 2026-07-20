/* ============================================================
   BANDAS.JS — Dominio: bandas
   ------------------------------------------------------------
   Capa intermedia entre la pantalla y la base de datos. db.js
   sabe guardar y leer objetos, pero no sabe que es una "banda":
   no conoce la comision, ni el slug, ni la regla de que no se
   puede borrar una banda con productos. Todo ese conocimiento
   —las REGLAS del negocio— vive aca.

   Separar dominio (este archivo) de datos (db.js) y de interfaz
   (vista-productos.js) es lo que permite, por ejemplo, cambiar
   como se ven las bandas en pantalla sin tocar ninguna regla, o
   reusar estas reglas desde otra pantalla sin copiar codigo.
   ============================================================ */

import * as db from './db.js';

const STORE = db.STORES.BANDAS;

/* ------------------------------------------------------------
   generarSlug — nombre legible -> identificador para URL/cruce
   ------------------------------------------------------------
   "Los Bunkers" -> "los-bunkers". El slug es el mismo campo que usa
   la tienda, y es lo que permitiria cruzar una banda del evento con
   su ficha online. Lo derivamos del nombre para que el usuario no
   tenga que escribirlo.

   El normalize('NFD') + replace separa los acentos de las letras y
   despues los borra ("Naña" -> "nana"), porque un slug con tilde o
   ñ es fragil en URLs.
   ------------------------------------------------------------ */
export function generarSlug(nombre) {
  return nombre
    .toLowerCase()
    .normalize('NFD').replace(/\p{Diacritic}/gu, '') // saca acentos: á->a, ñ->n
    .replace(/[^a-z0-9]+/g, '-')                       // no-alfanumerico -> guion
    .replace(/^-+|-+$/g, '');                          // sin guiones al borde
}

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

// Igual que listarBandas, pero adjunta cuantos productos tiene cada
// una. La pantalla lo necesita para mostrar el conteo y para saber
// si la banda se puede borrar. Se resuelve en paralelo (Promise.all)
// para no consultar una banda despues de otra en serie.
export async function listarBandasConConteo() {
  const bandas = await listarBandas();
  return Promise.all(bandas.map(async (banda) => ({
    ...banda,
    numProductos: (await db.productosDeBanda(banda.id)).length,
  })));
}

/* ------------------------------------------------------------
   Validacion compartida por crear y actualizar.
   Devuelve los datos limpios o lanza un error con un mensaje que
   se puede mostrar tal cual al usuario.
   ------------------------------------------------------------ */
function validar({ name, commissionPct }) {
  const nombre = (name ?? '').trim();
  if (!nombre) throw new Error('El nombre de la banda no puede estar vacío.');

  // El operador coma no: Number('') es 0, asi que chequeamos vacio antes.
  const pct = Number(commissionPct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    throw new Error('La comisión debe ser un número entre 0 y 100.');
  }

  return { nombre, pct };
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
export async function crearBanda(datos) {
  const { nombre, pct } = validar(datos);
  const slug = generarSlug(nombre);

  if (!(await slugLibre(slug))) {
    throw new Error(`Ya existe una banda que genera el identificador «${slug}».`);
  }

  const banda = {
    id: db.crearId(),
    name: nombre,
    slug,
    commissionPct: pct,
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
export async function actualizarBanda(id, datos) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('La banda ya no existe.');

  const { nombre, pct } = validar(datos);
  const slug = generarSlug(nombre);

  if (!(await slugLibre(slug, id))) {
    throw new Error(`Ya existe otra banda que genera el identificador «${slug}».`);
  }

  const actualizada = { ...actual, name: nombre, slug, commissionPct: pct };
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
