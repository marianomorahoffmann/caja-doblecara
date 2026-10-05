/* POST /api/operador-sesion — el login del operador. Su sesión vence a
   los 30 días (la de una caja no vence nunca). */


import { conectar } from '../../servidor/base.mjs';
import { verificar, crearToken, hashearToken } from '../../servidor/clave.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';
import * as limite from '../../servidor/limite.mjs';

const DIAS_DE_SESION = 30;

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

    const claves = limite.claves(ip, `operador:${usuario}`);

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

    const agente = (peticion.headers.get('user-agent') ?? '').slice(0, 200) || null;

    const [sesion] = await sql`
      insert into sesion_operador (operador_id, token_hash, agente, vence_en, visto_en)
      values (
        ${operador.id}, ${hashearToken(token)}, ${agente},
        now() + ${`${DIAS_DE_SESION} days`}::interval, now()
      )
      returning vence_en
    `;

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
