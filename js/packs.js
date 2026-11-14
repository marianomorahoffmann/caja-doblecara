/* PACKS.JS — las promociones de un evento.

   Tres tipos:
   · POR CANTIDAD: lleva N, mezclados como quiera, de los productos
     marcados («2 poleras por $22.000», 3×2 en stickers, 20% menos).
   · COMBO: productos exactos que se venden juntos, uno de cada uno.
   · REBAJA: un producto pasa a costar menos.

   Se guardan como Pack: grupos en `items` ([{ cantidad, productos }]),
   `price` es el precio o el porcentaje, y `name` es la frase de la promo
   al guardarla (la que queda en cada línea vendida).

   No tienen stock propio: se venden como sus productos, cada unidad con su
   parte del precio. En el carrito se aplican solas, gana la que más ahorra
   y se repite mientras alcance. Solo se aplica una que ahorra. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';
import { formatearCLP } from './ui.js';

const STORE = db.STORES.PACKS;

export const POR_CANTIDAD = 'CANTIDAD';
export const COMBO = 'COMBO';
export const REBAJA = 'REBAJA';

export const PRECIO = 'PRECIO';
export const PORCENTAJE = 'PORCENTAJE';
export const GRATIS = 'GRATIS';

export const TITULOS = { [POR_CANTIDAD]: 'Por cantidad', [COMBO]: 'Combo', [REBAJA]: 'Rebaja' };

const NOMBRES_TIPO = {
  POLERA: ['polera', 'poleras'],
  CD: ['CD', 'CDs'],
  VINILO: ['vinilo', 'vinilos'],
  CASSETTE: ['cassette', 'cassettes'],
  POSTER: ['afiche', 'afiches'],
  STICKER: ['sticker', 'stickers'],
  FANZINE: ['fanzine', 'fanzines'],
  OTHER: ['producto', 'productos'],
};

// Los packs de antes eran [{ productId, cantidad }] con un precio.
function normalizar(pack) {
  if (pack.tipo) return { ...pack, activa: pack.activa !== false, items: pack.items ?? [] };
  const viejos = pack.items ?? [];
  return {
    ...pack,
    tipo: viejos.length > 1 ? COMBO : POR_CANTIDAD,
    premio: PRECIO,
    activa: true,
    items: viejos.map((i) => ({ cantidad: i.cantidad, productos: [i.productId] })),
  };
}

export async function listarPromosDeEvento(shiftId) {
  const lista = await db.packsDeTurno(shiftId);
  return lista.map(normalizar).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
}

/* ---------- La frase ---------- */

// «poleras de cualquier banda», «stickers de Niebla» o la lista de nombres.
// 'productos' es el inventario del evento: [{ id, name, type, bandName }].
function descGrupo(ids, cantidad, productos) {
  const ps = ids.map((id) => productos.find((p) => p.id === id)).filter(Boolean);
  if (!ps.length) return '…';
  if (ps.length === 1) return `${ps[0].name} de ${ps[0].bandName}`;
  const tipos = new Set(ps.map((p) => p.type ?? 'OTHER'));
  const bandas = new Set(ps.map((p) => p.bandName));
  const todos = (f) => productos.filter(f).every((p) => ids.includes(p.id));
  if (tipos.size === 1) {
    const [t] = tipos;
    const nombre = (NOMBRES_TIPO[t] ?? NOMBRES_TIPO.OTHER)[cantidad === 1 ? 0 : 1];
    const delTipo = (p) => (p.type ?? 'OTHER') === t;
    if (todos(delTipo)) return `${nombre} de cualquier banda`;
    if (bandas.size === 1) {
      const [b] = bandas;
      if (todos((p) => delTipo(p) && p.bandName === b)) return `${nombre} de ${b}`;
    }
  }
  const nombres = ps.map((p) => p.name);
  return `entre ${nombres.slice(0, -1).join(', ')} o ${nombres.at(-1)}`;
}

// «Polera + Vinilo de Niebla» cuando todo es de la misma banda.
function fraseCombo(grupos, productos) {
  const ps = grupos.map((g) => productos.find((p) => p.id === g.productos[0]));
  if (ps.length && ps.every(Boolean) && new Set(ps.map((p) => p.bandName)).size === 1) {
    return `${ps.map((p) => p.name).join(' + ')} de ${ps[0].bandName}`;
  }
  return grupos.map((g) => descGrupo(g.productos, 1, productos)).join(' + ');
}

export function frase(promo, productos) {
  const grupos = promo.items ?? [];
  const monto = promo.price ? formatearCLP(promo.price) : '$…';
  if (promo.tipo === REBAJA) return `${descGrupo(grupos[0]?.productos ?? [], 1, productos)} a ${monto}`;
  const que = promo.tipo === COMBO
    ? fraseCombo(grupos, productos)
    : grupos.map((g) => `${g.cantidad} ${descGrupo(g.productos, g.cantidad, productos)}`).join(' + ');
  if (promo.premio === PORCENTAJE) return `${que} con ${promo.price || '…'}% menos`;
  if (promo.premio === GRATIS) return `${que}, el más barato gratis`;
  return `${que} por ${monto}`;
}

// Lo corto que va pegado al producto en la caja. La rebaja no lleva: se ve
// en el precio.
export function etiqueta(promo) {
  const cantidad = promo.items?.[0]?.cantidad ?? 1;
  if (promo.tipo === REBAJA) return null;
  if (promo.tipo === COMBO) return `combo ${formatearCLP(promo.price)}`;
  if (promo.premio === PORCENTAJE) return `−${promo.price}%`;
  if (promo.premio === GRATIS) return `${cantidad}×${cantidad - 1}`;
  return `${cantidad} × ${formatearCLP(promo.price)}`;
}

export const incluye = (promo, productId) => (promo.items ?? []).some((g) => g.productos.includes(productId));

/* ---------- Guardar ---------- */

function validar(promo) {
  const grupos = promo.items ?? [];
  if (!grupos.length || grupos.some((g) => !g.productos?.length)) {
    throw new Error(promo.tipo === COMBO ? 'Elige un producto para cada lugar del combo.' : 'Elige al menos un producto.');
  }
  if (grupos.some((g) => !Number.isInteger(g.cantidad) || g.cantidad < 1)) {
    throw new Error('Las cantidades van en números enteros, desde 1.');
  }
  if (promo.tipo === COMBO && grupos.length < 2) throw new Error('Un combo lleva al menos dos productos.');
  if (promo.premio === PRECIO && !(Number.isSafeInteger(promo.price) && promo.price > 0)) {
    throw new Error('Falta el precio, en pesos sin decimales (ej.: 25.000).');
  }
  if (promo.premio === PORCENTAJE && !(Number.isInteger(promo.price) && promo.price > 0 && promo.price < 100)) {
    throw new Error('El porcentaje va entre 1 y 99.');
  }
  if (promo.premio === GRATIS && grupos[0].cantidad < 2) {
    throw new Error('Para regalar el más barato tiene que llevar al menos 2.');
  }
}

async function guardarConOperacion(pack) {
  await db.escribirLote([
    { store: STORE, guardar: [pack] },
    operaciones.paraLote([operaciones.dePack(pack)]),
  ]);
  return pack;
}

export async function guardarPromo(promo, productos) {
  validar(promo);
  const actual = promo.id ? await db.obtener(STORE, promo.id) : null;
  return guardarConOperacion({
    id: promo.id ?? db.crearId(),
    shiftId: promo.shiftId,
    tipo: promo.tipo,
    premio: promo.premio,
    price: promo.premio === GRATIS ? 0 : promo.price,
    items: promo.items.map((g) => ({ cantidad: g.cantidad, productos: [...g.productos] })),
    activa: promo.activa !== false,
    name: frase(promo, productos),
    createdAt: actual?.createdAt ?? new Date().toISOString(),
  });
}

export async function activar(id, activa) {
  const actual = await db.obtener(STORE, id);
  if (!actual) return;
  await guardarConOperacion({ ...normalizar(actual), activa });
}

export async function eliminarPromo(id) {
  const pack = await db.obtener(STORE, id);
  if (!pack) return;
  await db.escribirLote([
    { store: STORE, eliminar: [id] },
    operaciones.paraLote([operaciones.dePackEliminado(pack)]),
  ]);
}

/* ---------- En el carrito ---------- */

// Las unidades que llenan la promo (las más caras), o null si no alcanza.
function tomar(libres, promo) {
  const elegidas = [];
  for (const g of promo.items ?? []) {
    const candidatas = libres
      .filter((u) => !elegidas.includes(u) && g.productos.includes(u.productId))
      .sort((a, b) => b.precio - a.precio);
    if (candidatas.length < g.cantidad) return null;
    elegidas.push(...candidatas.slice(0, g.cantidad));
  }
  return elegidas.length ? elegidas : null;
}

function precioCon(promo, unidades) {
  const suma = unidades.reduce((s, u) => s + u.precio, 0);
  if (promo.premio === PORCENTAJE) return Math.round(suma * (1 - promo.price / 100));
  if (promo.premio === GRATIS) return suma - Math.min(...unidades.map((u) => u.precio));
  return promo.price;
}

/* Reparte el carrito en promos y sueltas.

   'unidades' es el carrito desarmado de a una: [{ variantId, productId,
   precio }]. Devuelve { grupos: [{ promo, unidades, precio, ahorro }],
   sueltas, total }. */
export function aplicarPromos(unidades, promos) {
  const activas = promos.filter((p) => p.activa !== false);
  let libres = [...unidades];
  const grupos = [];

  for (;;) {
    let mejor = null;
    for (const promo of activas) {
      const elegidas = tomar(libres, promo);
      if (!elegidas) continue;
      const precio = precioCon(promo, elegidas);
      const ahorro = elegidas.reduce((s, u) => s + u.precio, 0) - precio;
      if (ahorro > 0 && (!mejor || ahorro > mejor.ahorro)) mejor = { promo, unidades: elegidas, precio, ahorro };
    }
    if (!mejor) break;

    grupos.push(mejor);
    const usadas = new Set(mejor.unidades);
    libres = libres.filter((u) => !usadas.has(u));
  }

  const total = grupos.reduce((s, g) => s + g.precio, 0)
    + libres.reduce((s, u) => s + u.precio, 0);
  return { grupos, sueltas: libres, total };
}

// Lo que ahorra la promo en el mejor caso, para mostrarlo al crearla; null
// si todavía no se puede calcular.
export function ahorroMaximo(promo, productos, precioDe) {
  const maximo = (promo.items ?? []).reduce((s, g) => s + g.cantidad, 0);
  const unidades = productos.flatMap((p) =>
    Array.from({ length: maximo }, () => ({ productId: p.id, precio: precioDe(p) })));
  const elegidas = tomar(unidades, promo);
  if (!elegidas) return null;
  return elegidas.reduce((s, u) => s + u.precio, 0) - precioCon(promo, elegidas);
}

// Las promos a las que les falta una sola unidad, con algo suyo ya en el
// carrito: «Con 1 sticker más: …».
export function casiPromos(sueltas, promos, productos) {
  const avisos = [];
  for (const promo of promos.filter((p) => p.activa !== false && p.tipo !== REBAJA)) {
    const usadas = [];
    let falta = 0, tiene = 0, grupoQueFalta = null;
    for (const g of promo.items ?? []) {
      const calzan = sueltas.filter((u) => !usadas.includes(u) && g.productos.includes(u.productId)).slice(0, g.cantidad);
      usadas.push(...calzan);
      tiene += calzan.length;
      if (calzan.length < g.cantidad) { falta += g.cantidad - calzan.length; grupoQueFalta = g; }
    }
    if (falta === 1 && tiene > 0) {
      avisos.push(`Con 1 ${descGrupo(grupoQueFalta.productos, 1, productos)} más: ${frase(promo, productos)}`);
    }
  }
  return avisos;
}

// El precio de la promo repartido entre sus unidades, en proporción a sus
// precios normales. Los pesos que sobran del redondeo van a las de mayor
// resto, para que la suma dé exacto el precio de la promo.
export function repartir(precioPack, precios) {
  const base = precios.reduce((s, p) => s + p, 0);
  if (base <= 0) {
    const parte = Math.floor(precioPack / precios.length);
    return precios.map((_, i) => parte + (i < precioPack - parte * precios.length ? 1 : 0));
  }
  const exactos = precios.map((p) => (precioPack * p) / base);
  const partes = exactos.map(Math.floor);
  let resto = precioPack - partes.reduce((s, p) => s + p, 0);
  const porResto = exactos
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .sort((a, b) => b.r - a.r);
  for (const { i } of porResto) {
    if (resto <= 0) break;
    partes[i] += 1;
    resto -= 1;
  }
  return partes;
}
