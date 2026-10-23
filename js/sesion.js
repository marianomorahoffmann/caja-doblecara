/* SESION.JS — la cuenta del sello en este equipo.

   Saber si hay sesión es local (lee IndexedDB, no toca la red): un equipo
   que entró una vez arranca siempre, con o sin señal. Entrar sí necesita
   internet, porque el token lo emite el servidor. */

import * as db from './db.js';
import * as red from './red.js';
import * as dispositivo from './dispositivo.js';

const CLAVE = 'sesion';

const oyentes = new Set();
export function alCambiar(fn) { oyentes.add(fn); return () => oyentes.delete(fn); }
const avisar = () => oyentes.forEach((fn) => fn());

export async function actual() {
  return (await db.leerConfig(CLAVE)) ?? null;
}

export async function hayToken() {
  return Boolean((await actual())?.token);
}

export async function token() {
  return (await actual())?.token ?? null;
}

export async function entrar({ usuario, clave }) {
  let equipo, respuesta;
  const pedir = async (id) => {
    equipo = await dispositivo.datosParaElServidor(id);
    respuesta = await red.pedir('/api/sesion', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ usuario, clave, dispositivo: equipo }),
    });
  };

  try {
    await pedir(await dispositivo.idPara(usuario));
    // 409: ese id ya es de otro sello. Para esta cuenta, este equipo es otro.
    if (respuesta.status === 409) await pedir(dispositivo.idNuevo());
  } catch (err) {
    return red.esFalloDeRed(err)
      ? { ok: false, mensaje: 'No hay conexión con el servidor. La primera vez que entra un equipo hace falta internet.' }
      : { ok: false, mensaje: 'No se pudo iniciar sesión.' };
  }

  const cuerpo = await respuesta.json().catch(() => null);
  if (!respuesta.ok) {
    return { ok: false, mensaje: cuerpo?.error ?? 'No se pudo iniciar sesión.' };
  }

  await dispositivo.recordar(usuario, equipo.id);
  // Lo que hubiera de otra cuenta en este equipo no se mezcla con esta.
  await db.borrarCopia();
  await db.guardarConfig(CLAVE, {
    token: cuerpo.token,
    sello: cuerpo.sello,
    dispositivoId: cuerpo.dispositivo?.id ?? equipo.id,
    desde: new Date().toISOString(),
  });

  avisar();
  return { ok: true, sello: cuerpo.sello };
}

/* Cerrar sesión borra la copia de la cuenta de este equipo. Con algo en la
   cola no se puede: eso solo existe acá y se perdería. La excepción es un
   equipo dado de baja, cuya cola ya no puede subir nunca. */
export async function salir({ perderPendientes = false } = {}) {
  const pendientes = await db.contar(db.STORES.OUTBOX);
  if (pendientes > 0 && !perderPendientes) {
    throw new Error(`Hay ${pendientes} cambio${pendientes === 1 ? '' : 's'} sin subir. Espera a tener señal para cerrar sesión.`);
  }
  await db.borrarCopia();
  await db.guardarConfig(CLAVE, null);
  avisar();
}
