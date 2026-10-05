/* GET /api/operador-sellos — la portada del panel: todos los sellos con
   sus equipos, sus operaciones y su último evento. Solo el operador. */


import { conectar } from '../../servidor/base.mjs';
import { autenticarOperador } from '../../servidor/auth.mjs';
import { json, error, exigirGet, fallaInterna } from '../../servidor/http.mjs';

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    const operador = await autenticarOperador(peticion);
    if (!operador) return error('Token inválido o sesión vencida.', 401);

    const sql = conectar();

    const sellos = await sql`
      select
        s.id, s.nombre, s.usuario, s.activo, s.creado_en,
        eq.equipos, eq.ultimo_latido, eq.revocados,
        op.operaciones, op.ultima_operacion,
        ev.eventos, ev.ultimo_titulo, ev.ultimo_abierto_en, ev.ultimo_cerrado_en
      from sello s

      left join lateral (
        select count(*)::int                                as equipos,
               count(*) filter (where revocado)::int        as revocados,
               max(visto_en)                                as ultimo_latido
          from dispositivo where sello_id = s.id
      ) eq on true

      left join lateral (
        select count(*)::int      as operaciones,
               max(recibida_en)   as ultima_operacion
          from operacion where sello_id = s.id
      ) op on true

      /* El último evento y cuántos hay, de una. 'ultimo' sale por
         abierto_en y no por creado_en: lo que se quiere saber es cuándo
         fue la tocata, no cuándo entró la fila. */
      left join lateral (
        select (select count(*)::int from evento where sello_id = s.id) as eventos,
               e.titulo    as ultimo_titulo,
               e.abierto_en as ultimo_abierto_en,
               e.cerrado_en as ultimo_cerrado_en
          from evento e
         where e.sello_id = s.id
         order by e.abierto_en desc nulls last
         limit 1
      ) ev on true

      /* Los desactivados van al final, sin esconderse. */
      order by s.activo desc, s.nombre
    `;

    return json({
      operador: { id: operador.operadorId, nombre: operador.nombre },
      sellos: sellos.map((s) => ({
        id: s.id,
        nombre: s.nombre,
        usuario: s.usuario,
        activo: s.activo,
        creadoEn: s.creado_en,
        equipos: {
          total: s.equipos ?? 0,
          revocados: s.revocados ?? 0,
          ultimoLatido: s.ultimo_latido,
        },
        operaciones: {
          total: s.operaciones ?? 0,
          ultima: s.ultima_operacion,
        },
        eventos: {
          total: s.eventos ?? 0,
          ultimo: s.ultimo_abierto_en
            ? {
              titulo: s.ultimo_titulo,
              abiertoEn: s.ultimo_abierto_en,
              cerradoEn: s.ultimo_cerrado_en,
            }
            : null,
        },
      })),
    });
  } catch (err) {
    return fallaInterna(err, 'GET /api/operador-sellos');
  }
};
