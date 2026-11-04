/* PACKS.JS — las promos de un evento.

   Un pack es un nombre, un precio y una lista de productos con cantidades
   ({ productId, cantidad }): «2 poleras por $25.000» es un pack de
   2 × Polera. No tiene stock propio: se vende como sus productos, cada uno
   con su parte del precio del pack. Así el stock y el informe por banda
   funcionan igual que con una venta suelta.

   En el carrito se aplica solo: si lo cargado calza con un pack, se cobra
   el pack. Si calza con varios, gana el que más ahorra. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';

const STORE = db.STORES.PACKS;

export async function listarPacksDeEvento(shiftId) {
  const lista = await db.packsDeTurno(shiftId);
  return lista.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function validar({ name, price, productos }) {
  const nombre = (name ?? '').trim();
  if (!nombre) throw new Error('Ponle un nombre al pack.');

  const texto = String(price ?? '').trim();
  const precio = Number(texto);
  if (texto === '' || !Number.isInteger(precio) || precio <= 0) {
    throw new Error('El precio del pack debe ser un número entero mayor que 0.');
  }

  const lista = (productos ?? [])
    .map((p) => ({ productId: p.productId, cantidad: Number(p.cantidad) }))
    .filter((p) => p.productId && p.cantidad > 0);
  if (lista.some((p) => !Number.isInteger(p.cantidad))) {
    throw new Error('Las cantidades del pack deben ser números enteros.');
  }
  const unidades = lista.reduce((s, p) => s + p.cantidad, 0);
  if (unidades < 2) throw new Error('Un pack necesita al menos dos unidades: dos productos, o dos del mismo.');

  return { nombre, precio, lista };
}

async function guardarConOperacion(pack) {
  await db.escribirLote([
    { store: STORE, guardar: [pack] },
    operaciones.paraLote([operaciones.dePack(pack)]),
  ]);
  return pack;
}

export async function crearPack({ shiftId, name, price, productos }) {
  const { nombre, precio, lista } = validar({ name, price, productos });
  return guardarConOperacion({
    id: db.crearId(),
    shiftId,
    name: nombre,
    price: precio,
    items: lista,
    createdAt: new Date().toISOString(),
  });
}

export async function actualizarPack(id, { name, price, productos }) {
  const actual = await db.obtener(STORE, id);
  if (!actual) throw new Error('El pack ya no existe.');
  const { nombre, precio, lista } = validar({ name, price, productos });
  return guardarConOperacion({ ...actual, name: nombre, price: precio, items: lista });
}

export async function eliminarPack(id) {
  const pack = await db.obtener(STORE, id);
  if (!pack) return;
  await db.escribirLote([
    { store: STORE, eliminar: [id] },
    operaciones.paraLote([operaciones.dePackEliminado(pack)]),
  ]);
}

/* Reparte el carrito en packs y sueltas.

   'unidades' es el carrito desarmado de a una: [{ variantId, productId,
   precio }]. Devuelve { grupos: [{ pack, unidades }], sueltas, total }.
   Un pack solo se aplica si ahorra algo. */
export function aplicarPacks(unidades, packs) {
  let libres = [...unidades];
  const grupos = [];

  for (;;) {
    let mejor = null;
    for (const pack of packs) {
      const elegidas = tomar(libres, pack);
      if (!elegidas) continue;
      const ahorro = elegidas.reduce((s, u) => s + u.precio, 0) - pack.price;
      if (ahorro > 0 && (!mejor || ahorro > mejor.ahorro)) mejor = { pack, elegidas, ahorro };
    }
    if (!mejor) break;

    grupos.push({ pack: mejor.pack, unidades: mejor.elegidas, ahorro: mejor.ahorro });
    const usadas = new Set(mejor.elegidas);
    libres = libres.filter((u) => !usadas.has(u));
  }

  const total = grupos.reduce((s, g) => s + g.pack.price, 0)
    + libres.reduce((s, u) => s + u.precio, 0);
  return { grupos, sueltas: libres, total };
}

// Las unidades que llenan el pack, o null si no alcanza. Toma las más
// caras de cada producto: así el pack ahorra lo más posible.
function tomar(libres, pack) {
  const elegidas = [];
  for (const { productId, cantidad } of pack.items ?? []) {
    const delProducto = libres
      .filter((u) => u.productId === productId && !elegidas.includes(u))
      .sort((a, b) => b.precio - a.precio);
    if (delProducto.length < cantidad) return null;
    elegidas.push(...delProducto.slice(0, cantidad));
  }
  return elegidas.length > 0 ? elegidas : null;
}

// El precio del pack repartido entre sus unidades, en proporción a sus
// precios normales. Los pesos que sobran del redondeo van a las de mayor
// resto, para que la suma dé exacto el precio del pack.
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
