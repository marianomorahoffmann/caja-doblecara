/* ============================================================
   DISPOSITIVO.JS — Quién es este equipo
   ------------------------------------------------------------
   La caja deja de ser una sola máquina y pasa a ser varias hablando con
   un servidor, así que cada una necesita poder decir cuál es. Este
   archivo guarda esa identidad.

   Vive en el almacén 'config', que NO entra al respaldo (ver
   db.ALMACENES_DATOS). Es lo correcto y no una limitación: restaurar un
   .json en otra máquina no puede convertirla en la primera. Serían dos
   equipos con el mismo id, o sea dos equipos que el servidor no puede
   distinguir — y uno de los dos dejaría de poder entrar.
   ============================================================ */

import * as db from './db.js';

const CLAVE_ID = 'deviceId';

/* El id de este equipo. Se crea la primera vez que alguien lo pide y no
   cambia nunca más.

   Es un UUID que genera el CLIENTE, igual que los de las ventas y por el
   mismo motivo: un equipo tiene que poder identificarse antes de hablar
   con nadie. Si lo asignara el servidor, un equipo sin señal no tendría
   nombre, y justamente lo que hay que sostener es que funcione sin
   señal. */
export async function idDeEsteEquipo() {
  const guardado = await db.leerConfig(CLAVE_ID);
  if (guardado) return guardado;

  const nuevo = db.crearId();
  await db.guardarConfig(CLAVE_ID, nuevo);
  return nuevo;
}

/* Un nombre legible mientras nadie le ponga uno.

   El nombre de verdad lo escribe una persona desde el panel (§4.25),
   porque "el notebook de la barra" dice algo que ninguna cadena
   automática va a poder decir. Pero hasta que eso pase, mostrar un UUID
   en una lista de equipos sería mostrar nada.

   userAgentData es lo primero que se intenta porque es lo que los
   navegadores mantienen; el userAgent quedó congelado hace años a
   propósito y hoy miente en varios campos. Igual se lee como respaldo:
   para "Windows · Chrome" alcanza y sobra. */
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
    /* De la lista de "marcas" hay que descartar las de mentira: los
       navegadores mandan entradas inventadas —"Not(A:Brand"— justamente
       para que nadie asuma que la lista tiene un formato fijo. */
    const marcas = (datos?.brands ?? []).map((m) => m.brand)
      .filter((m) => !/not.*a.*brand/i.test(m));
    // Edge también dice ser Chrome, así que gana el más específico.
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

/* Qué versión de la app está corriendo.

   Sale del nombre del caché del service worker, que es donde YA vive
   (CACHE_VERSION en sw.js). Guardarla en una constante aparte sería un
   segundo lugar que actualizar cada vez, y el día que alguien se olvide
   de uno de los dos el panel mostraría una versión que no existe.

   Null si todavía no hay caché: es el primer arranque, o el navegador no
   soporta service workers. */
export async function versionDeLaApp() {
  try {
    const nombres = await caches.keys();
    return nombres.find((n) => n.startsWith('caja-doblecara-')) ?? null;
  } catch {
    return null;
  }
}

/* ¿Está instalada como PWA, o es una pestaña más?

   Importa para la revisión de antes de un evento (§4.25): una caja que
   se abre desde una pestaña depende de que nadie cierre el navegador ni
   toque la barra de direcciones, y de que el equipo tenga a mano la URL.
   Instalada arranca sola desde el 'start_url' del manifest.

   Se pregunta al display-mode y no a una marca guardada porque es la
   pregunta correcta: no interesa si alguna vez se instaló, interesa cómo
   está abierta AHORA. navigator.standalone es el equivalente de iOS, que
   nunca implementó el display-mode de esta consulta. */
export function estaInstalada() {
  try {
    return window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: window-controls-overlay)').matches
      || navigator.standalone === true;
  } catch {
    return false;
  }
}

/* Cuánto espacio hay, en MB. El mismo dato que mira el diagnóstico, pero
   en números: del otro lado esto se compara entre equipos y se ordena,
   y una cadena como «12.3 MB usados de 60000 MB» no se puede comparar
   con nada.

   Null si el navegador no sabe estimarlo. */
export async function espacio() {
  try {
    if (!navigator.storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const aMB = (b) => Math.round(b / 1024 / 1024);
    return { usadoMB: aMB(usage), totalMB: aMB(quota) };
  } catch {
    return null;
  }
}

// Lo que se le manda al servidor al iniciar sesión.
export async function datosParaElServidor() {
  return {
    id: await idDeEsteEquipo(),
    nombre: nombrePorDefecto(),
    plataforma: navigator.userAgentData?.platform ?? navigator.platform ?? null,
    version: await versionDeLaApp(),
  };
}
