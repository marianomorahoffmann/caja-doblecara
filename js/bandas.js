/* ============================================================
   BANDAS.JS — Dominio: bandas
   ------------------------------------------------------------
   Capa intermedia entre la pantalla y la base de datos. db.js
   sabe guardar y leer objetos, pero no sabe que es una "banda":
   no conoce el slug, ni que dos bandas no pueden generar el mismo,
   ni que una banda no se borra sino que se archiva. Todo ese
   conocimiento —las REGLAS del negocio— vive aca.

   Separar dominio (este archivo) de datos (db.js) y de interfaz
   (vista-productos.js) es lo que permite, por ejemplo, cambiar
   como se ven las bandas en pantalla sin tocar ninguna regla, o
   reusar estas reglas desde otra pantalla sin copiar codigo.
   ============================================================ */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.BANDAS;

/* Guardar una banda es guardar TAMBIÉN su operación, en la misma
   transacción. No es una comodidad: es la condición del §4.5. Si la
   banda entrara y la operación no, el servidor no se enteraría nunca —
   y no habría forma de saber que falta, porque del lado de acá todo se
   vería bien. */
async function guardarConOperacion(banda) {
  await db.escribirLote([
    { store: STORE, guardar: [banda] },
    operaciones.paraLote([operaciones.deBanda(banda)]),
  ]);
  return banda;
}


/* ------------------------------------------------------------
   estaActiva — si la banda sigue en el catálogo
   ------------------------------------------------------------
   'active' se guarda en true desde el primer dia y hasta ahora no lo
   leia nadie. Lo estrena la baja logica (ver archivarBanda).

   Se compara contra false y no contra true a proposito: un registro
   viejo sin el campo cuenta como activo. La duda se resuelve a favor de
   que la banda siga estando, que es el error reversible de los dos.
   ------------------------------------------------------------ */
export function estaActiva(banda) {
  return banda?.active !== false;
}

/* ------------------------------------------------------------
   listarBandas — todas, ordenadas por nombre
   ------------------------------------------------------------
   IndexedDB devuelve los registros por orden de clave (el id, que
   es un UUID: orden aleatorio para una persona). Ordenar por nombre
   es cosa de la interfaz, asi que lo hacemos aca. localeCompare con
   'es' respeta el orden del español (la ñ despues de la n, etc.).

   Devuelve TODAS, archivadas incluidas. Podar es cosa de quien
   pregunta —catalogo.js—, y hay una razon concreta: el reparto de
   tonos se hace sobre esta lista, asi que si faltaran las archivadas,
   archivar una banda le cambiaria el color a las que vinieron despues.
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
   movimiento, donde la banda quedo guardada por su nombre.

   Se reparte sobre TODAS, archivadas incluidas, y esa es la razon de
   que listarBandas las devuelva: una banda archivada conserva su tono
   y sigue ocupando su lugar en el reparto. Si saliera de la lista, dar
   de baja una banda le correria el color a todas las creadas despues.
   Una banda que no esta en el mapa —el nombre de una que ya no existe,
   guardado en el snapshot de una venta vieja— se queda sin tono, que es
   lo correcto.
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

// La OTRA banda que ya usa ese slug, si la hay. El indice unico de
// db.js igual impediria guardarla, pero atrapar el error de la
// transaccion da un mensaje feo; chequear antes nos deja dar uno claro.
//
// Devuelve la banda y no un booleano porque el mensaje depende de si
// esta archivada: una banda que no aparece en ninguna lista chocando
// con la que se quiere crear no se explica sola.
async function bandaConSlug(slug, exceptoId = null) {
  const choques = await db.buscarPorIndice(STORE, 'slug', slug);
  return choques.find((b) => b.id !== exceptoId) ?? null;
}

/* ------------------------------------------------------------
   crearBanda
   ------------------------------------------------------------ */
export async function crearBanda({ name }) {
  const nombre = validarNombre(name);
  const slug = generarSlug(nombre);

  const choque = await bandaConSlug(slug);
  if (choque) {
    /* Recuperarla no es lo mismo que crearla de nuevo: la banda archivada
       se queda con sus productos y con las ventas de todos los eventos
       anteriores. Una homonima parte el historial en dos, que es
       exactamente lo que la baja logica vino a evitar. */
    throw new Error(estaActiva(choque)
      ? `Ya existe una banda que genera el identificador «${slug}».`
      : `«${choque.name}» está archivada. Recupérala en vez de crearla de nuevo.`);
  }

  const banda = {
    id: db.crearId(),
    name: nombre,
    slug,
    active: true,
    createdAt: new Date().toISOString(),
  };

  return guardarConOperacion(banda);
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

  const choque = await bandaConSlug(slug, id);
  if (choque) {
    throw new Error(estaActiva(choque)
      ? `Ya existe otra banda que genera el identificador «${slug}».`
      : `«${choque.name}» está archivada y ya usa ese nombre. Recupérala o elige otro.`);
  }

  return guardarConOperacion({ ...actual, name: nombre, slug });
}

/* ------------------------------------------------------------
   archivarBanda / recuperarBanda — la baja es LOGICA
   ------------------------------------------------------------
   Una banda no se borra nunca. Se marca active: false y sale del
   catalogo, pero sigue existiendo con su id, su tono y sus productos
   adentro; recuperarla la devuelve entera, tal como estaba.

   Antes se borraba de verdad, y solo si estaba vacia: dejar productos
   apuntando a una banda inexistente era peor. Esa guarda se cae sola
   —la banda no se va a ningun lado, asi que se archiva con sus
   productos adentro—, y la que hacia falta era la otra: una banda
   borrada y vuelta a crear es una banda NUEVA, con las ventas de antes
   colgando de un id que ya no existe.
   ------------------------------------------------------------ */
async function marcarActiva(id, active) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('La banda ya no existe.');

  return guardarConOperacion({ ...actual, active });
}

export function archivarBanda(id) {
  return marcarActiva(id, false);
}

export function recuperarBanda(id) {
  return marcarActiva(id, true);
}
