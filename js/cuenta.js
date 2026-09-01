/* ============================================================
   CUENTA.JS — La cuenta entera, según el servidor
   ------------------------------------------------------------
   El complemento de sesion.js, y conviene no confundirlos:

     sesion.js  — la cuenta del sello EN ESTE EQUIPO. El token, entrar
                  y salir. Funciona sin señal porque no pregunta nada.
     cuenta.js  — la cuenta COMPLETA, que solo sabe el servidor: qué
                  equipos tiene el sello, cómo está cada uno y qué
                  quedó guardado allá (SINCRONIZACION.md §4.25).

   Es una consulta y nada más: no guarda, no cachea y no reintenta. Se
   pide cuando alguien abre el panel de Configuración y se muestra lo
   que conteste.

   ------------------------------------------------------------
   Que falle no es un problema que haya que anunciar
   ------------------------------------------------------------
   Sin señal esto no se puede contestar, y sin señal es exactamente el
   estado que esta app está hecha para aguantar. Un equipo offline no
   tiene nada roto: tiene menos información. La pantalla lo dice en una
   línea gris y sigue mostrando todo lo demás, que es local y no
   depende de nadie.

   Por eso devuelve { ok, datos } o { ok: false, mensaje } en vez de
   lanzar: quien llama necesita un texto para mostrar, no una excepción
   que atajar.
   ============================================================ */

import * as red from './red.js';
import * as sesion from './sesion.js';

/* Qué sabe el servidor de esta cuenta. */
export async function traer() {
  const laLlave = await sesion.token();
  if (!laLlave) return { ok: false, mensaje: 'Este equipo no tiene sesión iniciada.' };

  let respuesta;
  try {
    respuesta = await red.pedir('/api/cuenta', {
      headers: { authorization: `Bearer ${laLlave}` },
    });
  } catch (err) {
    return {
      ok: false,
      sinSenal: red.esFalloDeRed(err),
      mensaje: red.esFalloDeRed(err)
        ? 'Sin conexión: no se pudo consultar el estado de la cuenta.'
        : 'No se pudo consultar el estado de la cuenta.',
    };
  }

  /* Se consume el cuerpo siempre, aunque la respuesta sea un error: ver
     la advertencia de red.js sobre el AbortSignal que no se puede
     cancelar. Una respuesta sin leer termina abortada al vencer la
     espera y deja un error falso en la consola. */
  const cuerpo = await respuesta.json().catch(() => null);

  if (!respuesta.ok) {
    // El servidor ya redactó la frase, en castellano y para mostrar.
    return { ok: false, mensaje: cuerpo?.error ?? 'No se pudo consultar el estado de la cuenta.' };
  }

  return { ok: true, datos: cuerpo };
}

/* ------------------------------------------------------------
   Presentación
   ------------------------------------------------------------ */

/* "hace 3 min", "hace 2 h", "ayer". Vive acá y no en ui.js porque es lo
   único de la app que muestra una fecha así: en todo el resto —el
   informe, la bitácora, los eventos— la hora exacta es el dato, y "hace
   un rato" sería perderla.

   Acá es al revés. Nadie quiere saber que un equipo latió a las 21:47;
   quiere saber si fue recién o si ese notebook está apagado desde el
   jueves. */
export function hace(iso) {
  if (!iso) return null;

  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;

  /* Un futuro cercano no es un error: es el reloj del otro equipo
     adelantado unos minutos, que es justamente uno de los datos que el
     latido existe para delatar. Se lee como "recién" en vez de como un
     "hace -3 min" que no significa nada. */
  const minutos = Math.round(ms / 60_000);
  if (minutos < 2) return 'recién';
  if (minutos < 60) return `hace ${minutos} min`;

  const horas = Math.round(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;

  const dias = Math.round(horas / 24);
  return dias === 1 ? 'ayer' : `hace ${dias} días`;
}

/* La versión que corre un equipo, sin el prefijo. En la base se guarda
   el nombre del caché entero ('caja-doblecara-v64') porque es de donde
   sale (ver dispositivo.versionDeLaApp); en una lista de equipos el
   nombre del producto se repite en todas las filas y lo único que
   distingue una de otra es el número. */
export function version(cache) {
  if (!cache) return null;
  return cache.replace(/^caja-doblecara-/, '');
}
