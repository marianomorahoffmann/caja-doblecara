/* BANDAS.JS — las bandas del sello. No se borran: se archivan (active en
   false) y se recuperan con sus productos adentro. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import { generarSlug } from './ui.js';

const STORE = db.STORES.BANDAS;

async function guardarConOperacion(banda) {
  await db.escribirLote([
    { store: STORE, guardar: [banda] },
    operaciones.paraLote([operaciones.deBanda(banda)]),
  ]);
  return banda;
}

// Lo que no tiene el campo cuenta como activo.
export function estaActiva(banda) {
  return banda?.active !== false;
}

export async function listarBandas() {
  const bandas = await db.obtenerTodos(STORE);
  return bandas.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

const TONOS = 6;

// El tono de cada banda, por orden de creación y no por posición en pantalla:
// los órdenes de pantalla cambian solos y el color tiene que quedarse quieto.
// Va por nombre porque también lo buscan las ventas, que guardan el nombre.
export function tonosPorNombre(lista) {
  const porCreacion = [...lista].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
  return new Map(porCreacion.map((banda, i) => [banda.name, (i % TONOS) + 1]));
}

function validarNombre(name) {
  const nombre = (name ?? '').trim();
  if (!nombre) throw new Error('El nombre de la banda no puede estar vacío.');
  return nombre;
}

async function bandaConSlug(slug, exceptoId = null) {
  const choques = await db.buscarPorIndice(STORE, 'slug', slug);
  return choques.find((b) => b.id !== exceptoId) ?? null;
}

export async function crearBanda({ name }) {
  const nombre = validarNombre(name);
  const slug = generarSlug(nombre);

  const choque = await bandaConSlug(slug);
  if (choque) {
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
