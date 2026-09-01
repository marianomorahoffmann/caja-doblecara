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
