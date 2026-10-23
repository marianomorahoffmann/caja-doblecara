/* DISPOSITIVO.JS — quién es este equipo para el servidor: un id por cada
   cuenta con la que entró (queda en config), un nombre que describe el
   navegador y la versión de la app (el nombre del caché del service worker). */

import * as db from './db.js';

/* El servidor ata cada id a un sello. Uno por usuario hace que volver a una
   cuenta sea volver al mismo equipo, no sumar uno nuevo en su lista. */
const CLAVE_IDS = 'deviceIds';
// El id único de versiones anteriores: sirve para la cuenta a la que ya está atado.
const CLAVE_VIEJA = 'deviceId';

const normalizar = (usuario) => String(usuario).trim().toLowerCase();

export async function idPara(usuario) {
  const ids = (await db.leerConfig(CLAVE_IDS)) ?? {};
  return ids[normalizar(usuario)] ?? (await db.leerConfig(CLAVE_VIEJA)) ?? db.crearId();
}

export async function recordar(usuario, id) {
  const ids = (await db.leerConfig(CLAVE_IDS)) ?? {};
  await db.guardarConfig(CLAVE_IDS, { ...ids, [normalizar(usuario)]: id });
  if ((await db.leerConfig(CLAVE_VIEJA)) === id) await db.guardarConfig(CLAVE_VIEJA, null);
}

export const idNuevo = () => db.crearId();

export function nombrePorDefecto() {
  const datos = navigator.userAgentData;

  const sistema = datos?.platform || (() => {
    const ua = navigator.userAgent;
    if (/Windows/.test(ua)) return 'Windows';
    if (/Android/.test(ua)) return 'Android';
    if (/iPhone|iPad/.test(ua)) return 'iOS';
    if (/Mac/.test(ua)) return 'macOS';
    if (/Linux/.test(ua)) return 'Linux';
    return 'Equipo';
  })();

  const navegador = (() => {
    const marcas = (datos?.brands ?? []).map((m) => m.brand)
      .filter((m) => !/not.*a.*brand/i.test(m));
    return marcas.find((m) => m !== 'Chromium' && m !== 'Google Chrome')
      ?? marcas[0]
      ?? (/Edg\//.test(navigator.userAgent) ? 'Edge'
        : /Firefox/.test(navigator.userAgent) ? 'Firefox'
        : /Chrome/.test(navigator.userAgent) ? 'Chrome'
        : /Safari/.test(navigator.userAgent) ? 'Safari'
        : 'Navegador');
  })();

  return `${sistema} · ${navegador}`;
}

export async function versionDeLaApp() {
  try {
    const nombres = await caches.keys();
    return nombres.find((n) => n.startsWith('caja-doblecara-')) ?? null;
  } catch {
    return null;
  }
}

export async function datosParaElServidor(id) {
  return {
    id,
    nombre: nombrePorDefecto(),
    plataforma: navigator.userAgentData?.platform ?? navigator.platform ?? null,
    version: await versionDeLaApp(),
  };
}
