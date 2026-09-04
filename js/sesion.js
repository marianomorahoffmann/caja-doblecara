/* ============================================================
   SESION.JS — La cuenta del sello en este equipo
   ------------------------------------------------------------
   Guarda el token que devuelve POST /api/sesion y lo pone al alcance de
   quien lo necesite. Es una pieza chica a propósito: lo único que hace
   es entrar, salir y contestar si hay sesión.

   ------------------------------------------------------------
   La contraseña se tipea UNA VEZ POR EQUIPO
   ------------------------------------------------------------
   Y de ahí en adelante el equipo funciona offline para siempre (§4.8,
   §4.10). El token no vence: un evento empieza a las 21:00 y termina a
   las 03:00, y una sesión que caduca a mitad de camino es un desastre
   garantizado.

   La consecuencia práctica, que es la que importa: token vencido,
   servidor caído, sin señal, lo que sea — un equipo que alguna vez
   inició sesión COBRA IGUAL y encola. El límite está en la primera vez.

   ------------------------------------------------------------
   Dónde vive el token
   ------------------------------------------------------------
   En el almacén 'config', que no entra al respaldo. Igual que el
   deviceId, y por el mismo motivo: restaurar un .json en otra máquina no
   puede convertirla en la primera. Serían dos equipos con el mismo
   token, o sea dos que el servidor no puede distinguir.
   ============================================================ */

import * as db from './db.js';
import * as red from './red.js';
import * as dispositivo from './dispositivo.js';

const CLAVE = 'sesion';

/* Quien quiera enterarse de que se entró o se salió se anota acá. Lo
   usan el panel (para repintar) y el motor de envío (para arrancar
   apenas hay token, en vez de esperar al próximo ciclo). */
const oyentes = new Set();
export function alCambiar(fn) { oyentes.add(fn); return () => oyentes.delete(fn); }
const avisar = () => oyentes.forEach((fn) => fn());

/* La sesión guardada, o null. Se lee de la base cada vez en vez de
   cachearse: son microsegundos, y una copia en memoria es una cosa más
   que puede quedar desincronizada con lo que hay en disco. */
export async function actual() {
  return (await db.leerConfig(CLAVE)) ?? null;
}

export async function hayToken() {
  return Boolean((await actual())?.token);
}

/* El token para la cabecera Authorization, o null. */
export async function token() {
  return (await actual())?.token ?? null;
}

/* De quién es este equipo, por id. Lo usa lo que tiene que ESTAMPAR un
   dato local con su dueño (turnos.abrirTurno, eventos-remotos.unirse) y
   lo que tiene que comprobar que un dato guardado hace meses pertenece a
   la cuenta que está entrando ahora (historial.subirEvento, §11.3.e).

   Ojo con lo que NO es: esto nunca viaja al servidor. Allá el sello sale
   del token y de ningún otro lado (§4.11), así que mandarlo en el cuerpo
   sería escribir la forma de la escalada esperando a que alguien algún
   día se olvide de compararlo. Acá sirve para lo contrario: para que
   este equipo se niegue a subir lo que no es suyo. */
export async function selloId() {
  return (await actual())?.sello?.id ?? null;
}

/* Iniciar sesión. Devuelve { ok } o { ok: false, mensaje }.

   No lanza: entrar mal es una cosa que pasa —una contraseña tipeada a
   las once de la noche— y la pantalla necesita un texto que mostrar, no
   una excepción que atajar. Las excepciones quedan para lo que no debería
   pasar nunca. */
export async function entrar({ usuario, clave }) {
  const equipo = await dispositivo.datosParaElServidor();

  let respuesta;
  try {
    respuesta = await red.pedir('/api/sesion', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ usuario, clave, dispositivo: equipo }),
    });
  } catch (err) {
    /* Sin señal no se puede entrar por primera vez, y no hay código que
       lo arregle: el token lo emite el servidor. Lo que sí se puede es
       decirlo con todas las letras, en vez de un "error de red" que deja
       a cualquiera revisando la contraseña. */
    return red.esFalloDeRed(err)
      ? { ok: false, mensaje: 'No hay conexión con el servidor. La primera vez que entra un equipo hace falta internet.' }
      : { ok: false, mensaje: 'No se pudo iniciar sesión.' };
  }

  const cuerpo = await respuesta.json().catch(() => null);

  if (!respuesta.ok) {
    // El servidor ya redactó la frase, en castellano y para mostrar.
    return { ok: false, mensaje: cuerpo?.error ?? 'No se pudo iniciar sesión.' };
  }

  await db.guardarConfig(CLAVE, {
    token: cuerpo.token,
    sello: cuerpo.sello,
    dispositivoId: cuerpo.dispositivo?.id ?? equipo.id,
    desde: new Date().toISOString(),
  });

  avisar();
  return { ok: true, sello: cuerpo.sello };
}

/* Cerrar sesión en ESTE equipo. Borra el token de acá y nada más: no
   avisa al servidor y no revoca nada.

   Es deliberado. Revocar es una decisión del sello, se toma desde el
   panel y afecta a un equipo que capaz no tenés a mano; esto es "este
   navegador se olvida de la cuenta". Mezclarlas haría que cerrar sesión
   para prestarle el notebook a alguien apagara un equipo que está en
   otra ciudad.

   Lo que NO borra es la bandeja de salida. Si quedaron ventas sin subir,
   siguen ahí esperando: son datos del evento, no de la sesión. */
export async function salir() {
  await db.guardarConfig(CLAVE, null);
  avisar();
}
