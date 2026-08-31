/* ============================================================
   AUTH.MJS — Quién está hablando
   ------------------------------------------------------------
   Traduce el token de una petición al sello y al dispositivo que le
   corresponden. Es la pieza de la que cuelga el aislamiento entero.

   ------------------------------------------------------------
   La regla que no se negocia (SINCRONIZACION.md §4.11)
   ------------------------------------------------------------
   EL SELLO SALE DEL TOKEN, NUNCA DEL CUERPO DE LA PETICIÓN.

   Si un endpoint aceptara un sello_id mandado por el cliente, cualquiera
   con un token válido podría escribir en los datos de otro sello con
   solo cambiar un campo del JSON. Que la interfaz no ofrezca esa opción
   no alcanza: el pedido se puede armar a mano.

   Es la diferencia entre "no se ve" y "no se puede". Con ventas de
   terceros adentro, la primera no sirve.

   ------------------------------------------------------------
   Por qué un token opaco y no un JWT
   ------------------------------------------------------------
   Un JWT lleva la identidad firmada adentro, así que el servidor lo
   valida sin consultar nada. Suena mejor y acá es peor: lo que este
   proyecto necesita es poder REVOCAR un equipo prestado desde el panel
   (§4.8), y un JWT emitido no se puede retirar — sigue siendo válido
   hasta que vence. La solución habitual es una lista de revocados, que
   es una consulta a la base... o sea exactamente lo que el JWT venía a
   evitar.

   Un token opaco es una llave sin significado propio: el servidor la
   busca, y si el dispositivo está revocado no la encuentra. La
   revocación es inmediata porque es una columna.

   Y no vence, a propósito. Un evento empieza a las 21:00 y termina a
   las 03:00; una sesión que caduca a mitad de camino es un desastre
   garantizado.
   ============================================================ */

import { conectar } from './base.mjs';
import { hashearToken } from './clave.mjs';

/* Devuelve { selloId, dispositivoId } o null.

   Null significa "no sé quién sos", y cubre todos los casos de una: sin
   cabecera, token inventado, dispositivo revocado, sello desactivado.
   Los endpoints contestan lo mismo para los cuatro, que es lo correcto:
   distinguirlos le diría al que prueba cuál de sus intentos estuvo más
   cerca. */
export async function autenticar(peticion) {
  const cabecera = peticion.headers.get('authorization') ?? '';
  if (!cabecera.startsWith('Bearer ')) return null;

  const token = cabecera.slice('Bearer '.length).trim();
  if (!token) return null;

  const sql = conectar();

  /* Se busca por la HUELLA del token, no por el token: en la tabla no
     hay ninguna llave que sirva. Y el join con sello no es decorativo —
     es lo que hace que desactivar una cuenta (§4.14) apague todos sus
     equipos de una, sin tener que acordarse de revocarlos uno por uno. */
  const filas = await sql`
    select d.id as dispositivo_id, d.sello_id
      from dispositivo d
      join sello s on s.id = d.sello_id
     where d.token_hash = ${hashearToken(token)}
       and d.revocado = false
       and s.activo = true
  `;

  if (filas.length === 0) return null;
  return { selloId: filas[0].sello_id, dispositivoId: filas[0].dispositivo_id };
}
