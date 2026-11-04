/* BANDAS.JS — las bandas de un evento. Cada evento tiene las suyas:
   eliminar una se lleva sus productos y tallas. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.BANDAS;

export async function listarBandasDeEvento(shiftId) {
  const bandas = await db.bandasDeTurno(shiftId);
  return bandas.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

const TONOS = 6;

// El tono de cada banda, por orden de creación dentro del evento y no por
// posición en pantalla: los órdenes de pantalla cambian solos y el color
// tiene que quedarse quieto. Va por nombre porque también lo buscan las
// ventas, que guardan el nombre.
export function tonosPorNombre(lista) {
  const porCreacion = [...lista].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
  return new Map(porCreacion.map((banda, i) => [banda.name, (i % TONOS) + 1]));
}

function validarNombre(name) {
  const nombre = (name ?? '').trim();
  if (!nombre) throw new Error('El nombre de la banda no puede estar vacío.');
  return nombre;
}

async function revisarRepetida(shiftId, nombre, exceptoId = null) {
  const slug = generarSlug(nombre);
  const repetida = (await db.bandasDeTurno(shiftId))
    .find((b) => b.id !== exceptoId && generarSlug(b.name) === slug);
  if (repetida) throw new Error(`«${repetida.name}» ya está en este evento.`);
  return slug;
}

async function guardarConOperacion(banda) {
  await db.escribirLote([
    { store: STORE, guardar: [banda] },
    operaciones.paraLote([operaciones.deBanda(banda)]),
  ]);
  return banda;
}

export async function crearBanda({ shiftId, name }) {
  if (!shiftId) throw new Error('La banda tiene que ser de un evento.');
  const nombre = validarNombre(name);
  const slug = await revisarRepetida(shiftId, nombre);

  return guardarConOperacion({
    id: db.crearId(),
    shiftId,
    name: nombre,
    slug,
    createdAt: new Date().toISOString(),
  });
}

export async function actualizarBanda(id, { name }) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('La banda ya no existe.');

  const nombre = validarNombre(name);
  const slug = await revisarRepetida(actual.shiftId, nombre, id);
  return guardarConOperacion({ ...actual, name: nombre, slug });
}

export async function eliminarBanda(id) {
  const banda = await db.obtener(STORE, id);
  if (!banda) throw new Error('La banda ya no existe.');

  const productos = await db.productosDeBanda(id);
  const variantes = (await Promise.all(productos.map((p) => db.variantesDeProducto(p.id)))).flat();

  await db.escribirLote([
    { store: STORE, eliminar: [id] },
    { store: db.STORES.PRODUCTOS, eliminar: productos.map((p) => p.id) },
    { store: db.STORES.VARIANTES, eliminar: variantes.map((v) => v.id) },
    operaciones.paraLote([operaciones.deBandaEliminada(banda)]),
  ]);
}
