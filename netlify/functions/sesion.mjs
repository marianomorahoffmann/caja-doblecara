/* POST /api/sesion — usuario y contraseña de un sello → un token propio
   de este equipo. Con límite de intentos (servidor/limite.mjs). */


import { conectar } from '../../servidor/base.mjs';
import { verificar, crearToken, hashearToken } from '../../servidor/clave.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';
import * as limite from '../../servidor/limite.mjs';

const SEÑUELO = 'scrypt$32768$8$1$Quyvvgn2AV0SRODkt0OzrA==$AwXpk33alFhw4vAjASEqLEkDBSKy/NR4RMhwRhfWhyQ=';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RECHAZO = 'Usuario o contraseña incorrectos.';

export default async (peticion, contexto) => {
  const noEsPost = exigirPost(peticion);
  if (noEsPost) return noEsPost;

  const { datos, fallo } = await leerJson(peticion);
  if (fallo) return fallo;

  const usuario = String(datos.usuario ?? '').trim();
  const clave = String(datos.clave ?? '');
  const equipo = datos.dispositivo ?? {};

  if (!usuario || !clave) return error('Faltan el usuario o la contraseña.');
  if (!ES_UUID.test(String(equipo.id ?? ''))) {
    return error('Falta el identificador del equipo, o no es un UUID.');
  }

  try {
    const sql = conectar();

    const ip = contexto?.ip ?? peticion.headers.get('x-nf-client-connection-ip');
    const claves = limite.claves(ip, usuario);

    const bloqueadoPor = await limite.revisar(sql, claves);
    if (bloqueadoPor) {
      return error(
        `Demasiados intentos. Probá de nuevo en ${Math.ceil(bloqueadoPor / 60)} minuto(s).`,
        429
      );
    }

    const [sello] = await sql`
      select id, nombre, clave_hash, activo
        from sello
       where lower(usuario) = lower(${usuario})
    `;

    const coincide = await verificar(clave, sello?.activo ? sello.clave_hash : SEÑUELO);
    if (!sello || !sello.activo || !coincide) {
      await limite.anotarFallo(sql, claves);
      return error(RECHAZO, 401);
    }

    await limite.perdonar(sql, claves);

    const [existente] = await sql`
      select sello_id, revocado from dispositivo where id = ${equipo.id}
    `;

    if (existente && existente.sello_id !== sello.id) {
      return error('Ese identificador de equipo ya está en uso.', 409);
    }

    if (existente?.revocado) {
      return error('Este equipo fue dado de baja. Pedile al sello que lo habilite.', 403);
    }

    const token = crearToken();

    await sql`
      insert into dispositivo (id, sello_id, nombre, plataforma, version, token_hash, visto_en)
      values (
        ${equipo.id}, ${sello.id},
        ${equipo.nombre ?? null}, ${equipo.plataforma ?? null}, ${equipo.version ?? null},
        ${hashearToken(token)}, now()
      )
      on conflict (id) do update set
        -- Un login no pisa el nombre que puso el operador.
        nombre      = coalesce(dispositivo.nombre, excluded.nombre),
        plataforma  = excluded.plataforma,
        version     = excluded.version,
        -- Entrar de nuevo emite un token nuevo y jubila el anterior.
        token_hash  = excluded.token_hash,
        visto_en    = now()
    `;

    return json({
      token,
      sello: { id: sello.id, nombre: sello.nombre },
      dispositivo: { id: equipo.id },
    });
  } catch (err) {
    return fallaInterna(err, 'POST /api/sesion');
  }
};
