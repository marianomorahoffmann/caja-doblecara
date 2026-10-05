/* DISPOSITIVO.JS — quién es este equipo para el servidor: un id que se
   crea una vez y queda en config, un nombre que describe el navegador y la
   versión de la app (el nombre del caché del service worker). */

import * as db from './db.js';

const CLAVE_ID = 'deviceId';

export async function idDeEsteEquipo() {
  const guardado = await db.leerConfig(CLAVE_ID);
  if (guardado) return guardado;

  const nuevo = db.crearId();
  await db.guardarConfig(CLAVE_ID, nuevo);
  return nuevo;
}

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

export async function datosParaElServidor() {
  return {
    id: await idDeEsteEquipo(),
    nombre: nombrePorDefecto(),
    plataforma: navigator.userAgentData?.platform ?? navigator.platform ?? null,
    version: await versionDeLaApp(),
  };
}
