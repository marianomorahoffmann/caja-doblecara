/* ============================================================
   POST /api/operador-sesion — entrar al panel
   ------------------------------------------------------------
   El login del rol que administra el servicio (§4.12), separado del de
   las cajas y contra otra tabla. No es una caja: no registra ningún
   dispositivo, no aparece en la lista de equipos de ningún sello, y no
   puede subir operaciones.

   Pide:     { usuario, clave }
   Devuelve: { token, vence, operador: { id, nombre } }

   ------------------------------------------------------------
   Esta sesión VENCE, y la de una caja no
   ------------------------------------------------------------
   La asimetría es deliberada y las dos mitades tienen la misma forma:
   qué pasa si el token se pierde a mitad de camino.

   En una caja, un token que caduca durante un evento —que va de las
   21:00 a las 03:00— deja a alguien sin poder cobrar en el peor momento
   posible, y el beneficio de haberlo vencido es cero: ese equipo es un
   notebook que vive en una mochila.

   Acá es al revés. Lo que se abre es el teléfono de quien administra el
   servicio, y lo que hay del otro lado son las ventas de todos los
   sellos. Volver a entrar cuesta tipear una contraseña estando parado
   en cualquier lado con señal, que es la situación normal de este rol.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { verificar, crearToken, hashearToken } from '../../servidor/clave.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';
import * as limite from '../../servidor/limite.mjs';

/* Treinta días. Es la escala del uso real: se mira el panel cuando hay
   un evento o cuando alguien avisa que algo se rompió, o sea cada varias
   semanas. Con una sesión de horas, este rol sería un formulario de
   login con un panel detrás. */
const DIAS_DE_SESION = 30;

/* El mismo señuelo y el mismo motivo que en /api/sesion: verificar
   contra un usuario que no existe tiene que costar los mismos 200 ms que
   contra uno que sí, o el login se convierte en una lista de qué cuentas
   hay. */
const SEÑUELO = 'scrypt$32768$8$1$Quyvvgn2AV0SRODkt0OzrA==$AwXpk33alFhw4vAjASEqLEkDBSKy/NR4RMhwRhfWhyQ=';

const RECHAZO = 'Usuario o contraseña incorrectos.';

export default async (peticion, contexto) => {
  const noEsPost = exigirPost(peticion);
  if (noEsPost) return noEsPost;

  const { datos, fallo } = await leerJson(peticion);
  if (fallo) return fallo;

  const usuario = String(datos.usuario ?? '').trim();
  const clave = String(datos.clave ?? '');
  if (!usuario || !clave) return error('Faltan el usuario o la contraseña.');

  try {
    const sql = conectar();

    const ip = contexto?.ip ?? peticion.headers.get('x-nf-client-connection-ip');

    /* El usuario va prefijado para que el contador viva en su propio
       espacio: un sello y un operador podrían llamarse igual, y sin el
       prefijo los fallos de uno bloquearían al otro. La clave por IP en
       cambio se comparte con /api/sesion a propósito — quien está
       martillando los dos logins desde el mismo lugar es el mismo
       problema, y contarlo por separado le regalaría el doble de
       intentos. */
    const claves = limite.claves(ip, `operador:${usuario}`);

    // Antes de scrypt, que es lo que hace que el límite sirva de algo.
    const bloqueadoPor = await limite.revisar(sql, claves);
    if (bloqueadoPor) {
      return error(
        `Demasiados intentos. Probá de nuevo en ${Math.ceil(bloqueadoPor / 60)} minuto(s).`,
        429
      );
    }

    const [operador] = await sql`
      select id, nombre, clave_hash, activo
        from operador
       where lower(usuario) = lower(${usuario})
    `;

    const coincide = await verificar(clave, operador?.activo ? operador.clave_hash : SEÑUELO);
    if (!operador || !operador.activo || !coincide) {
      await limite.anotarFallo(sql, claves);
      return error(RECHAZO, 401);
    }

    await limite.perdonar(sql, claves);

    const token = crearToken();

    /* El agente sirve para que quien mire su lista de sesiones reconozca
       cuál es cuál. Se recorta porque un user-agent moderno son 150
       caracteres de los que los primeros pocos dicen todo, y esta
       columna no es un lugar donde valga la pena guardar texto ajeno sin
       tope. */
    const agente = (peticion.headers.get('user-agent') ?? '').slice(0, 200) || null;

    const [sesion] = await sql`
      insert into sesion_operador (operador_id, token_hash, agente, vence_en, visto_en)
      values (
        ${operador.id}, ${hashearToken(token)}, ${agente},
        now() + ${`${DIAS_DE_SESION} days`}::interval, now()
      )
      returning vence_en
    `;

    /* Las vencidas se barren acá, aprovechando el viaje. No hay ningún
       proceso de limpieza en este proyecto y no hace falta inventarlo:
       una fila vencida ya no autentica nada (autenticarOperador la
       descarta), así que borrarlas es higiene, no seguridad. */
    sql`delete from sesion_operador where vence_en < now() - interval '30 days'`
      .catch((err) => console.error('No se pudieron barrer sesiones vencidas:', err));

    return json({
      token,
      vence: sesion.vence_en,
      operador: { id: operador.id, nombre: operador.nombre },
    });
  } catch (err) {
    return fallaInterna(err, 'POST /api/operador-sesion');
  }
};
