/* POST /api/operador-equipo — lo único que escribe el operador: el nombre
   de un equipo y su baja (para el notebook perdido). Cada cambio queda en
   acceso_operador. */


import { conectar } from '../../servidor/base.mjs';
import { autenticarOperador } from '../../servidor/auth.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_NOMBRE = 60;

export default async (peticion) => {
  const noEsPost = exigirPost(peticion);
  if (noEsPost) return noEsPost;

  try {
    const operador = await autenticarOperador(peticion);
    if (!operador) return error('Token inválido o sesión vencida.', 401);

    const { datos, fallo } = await leerJson(peticion);
    if (fallo) return fallo;

    const id = typeof datos.id === 'string' ? datos.id.trim() : '';
    if (!ES_UUID.test(id)) return error('Falta el equipo, o su id no es un UUID.');

    const pideNombre = Object.hasOwn(datos, 'nombre');
    const pideRevocado = Object.hasOwn(datos, 'revocado');

    if (!pideNombre && !pideRevocado) {
      return error('No hay nada que cambiar: mandá "nombre", "revocado", o los dos.');
    }

    let nombre = null;
    if (pideNombre) {
      if (datos.nombre !== null && typeof datos.nombre !== 'string') {
        return error('El nombre tiene que ser texto, o null para borrarlo.');
      }
      nombre = (datos.nombre ?? '').trim().slice(0, MAX_NOMBRE) || null;
    }

    if (pideRevocado && typeof datos.revocado !== 'boolean') {
      return error('"revocado" tiene que ser true o false.');
    }
    const revocado = pideRevocado ? datos.revocado : false;

    const sql = conectar();

    const [antes] = await sql`
      select id, sello_id, nombre, revocado from dispositivo where id = ${id}`;
    if (!antes) return error('Ese equipo no existe.', 404);

    const cambios = [];
    if (pideNombre && nombre !== antes.nombre) {
      cambios.push({ accion: 'NOMBRE', detalle: nombre });
    }
    if (pideRevocado && revocado !== antes.revocado) {
      cambios.push({ accion: revocado ? 'BAJA' : 'ALTA', detalle: null });
    }

    if (cambios.length === 0) {
      return json({ equipo: await leerEquipo(sql, id), cambios: [] });
    }

    await sql.transaction([
      sql`
        update dispositivo
           set nombre   = case when ${pideNombre}   then ${nombre}::text    else nombre   end,
               revocado = case when ${pideRevocado} then ${revocado}::boolean else revocado end
         where id = ${id}`,
      ...cambios.map((c) => sql`
        insert into acceso_operador (operador_id, sello_id, dispositivo_id, accion, detalle)
        values (${operador.operadorId}, ${antes.sello_id}, ${id}, ${c.accion}, ${c.detalle})`),
    ]);

    return json({
      equipo: await leerEquipo(sql, id),
      cambios: cambios.map((c) => c.accion),
    });
  } catch (err) {
    return fallaInterna(err, 'POST /api/operador-equipo');
  }
};

async function leerEquipo(sql, id) {
  const [d] = await sql`
    select id, nombre, plataforma, version, visto_en, revocado
      from dispositivo where id = ${id}`;

  return d && {
    id: d.id,
    nombre: d.nombre,
    plataforma: d.plataforma,
    version: d.version,
    vistoEn: d.visto_en,
    revocado: d.revocado,
  };
}
