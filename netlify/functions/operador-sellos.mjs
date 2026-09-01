/* ============================================================
   GET /api/operador-sellos — la portada del panel
   ------------------------------------------------------------
   La lista de sellos del servicio, cada uno con lo justo para decidir
   cuál abrir. El detalle de uno lo contesta GET /api/cuenta?sello=<id>,
   que es el mismo endpoint que usa una caja para mirarse a sí misma
   (§4.12, Fase 2).

   Pide, con Authorization: Bearer <token de operador>. Un token de caja
   acá es un 401: no es que no tenga permiso para este sello, es que este
   endpoint no habla su idioma.

   ------------------------------------------------------------
   NO cuenta como visita, y por eso no queda registrado
   ------------------------------------------------------------
   El registro del §4.12 es «cuándo el operador entra a un sello ajeno».
   Esta lista no entra a ninguno: son nombres y un par de números por
   fila, lo mismo que ve quien administra el servicio con solo tener la
   base delante. Anotar una visita a cada sello cada vez que alguien
   carga la portada convertiría el registro en ruido —quince filas por
   pantallazo— y arruinaría justo la pregunta que tiene que contestar:
   «¿alguien miró LO MÍO, y cuándo?».

   ------------------------------------------------------------
   Qué muestra, y por qué las operaciones van al lado de los eventos
   ------------------------------------------------------------
   Por la misma razón que en /api/cuenta, y acá se nota más. La tabla
   'evento' hoy la llena solo la importación del historial (§4.21); lo
   que está pasando esta noche se apila en 'operacion' y nadie lo aplica
   hasta la Fase 3.

   Así que "el último evento" de un sello puede ser de hace tres meses
   mientras el sello está vendiendo ahora mismo. Lo que delata eso es la
   fecha de la última operación recibida, y por eso viaja en la misma
   fila y con el mismo peso. El día que la Fase 3 aplique el log, esta
   columna va a dejar de ser la importante — y va a seguir estando bien.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { autenticarOperador } from '../../servidor/auth.mjs';
import { json, error, exigirGet, fallaInterna } from '../../servidor/http.mjs';

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    /* Solo el operador. No se prueba con autenticar() primero ni como
       respaldo: un endpoint que acepta las dos identidades es un
       endpoint donde algún día se cuela la equivocada. */
    const operador = await autenticarOperador(peticion);
    if (!operador) return error('Token inválido o sesión vencida.', 401);

    const sql = conectar();

    /* Una consulta y no una por sello. Con laterales, cada fila trae sus
       agregados sin que la cantidad de viajes dependa de cuántos sellos
       haya: son quince hoy y no van a ser mil, pero una portada cuyo
       costo crece con la lista es una portada que se pone lenta sin que
       nadie cambie nada. */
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

      /* Los desactivados van al final y no se esconden: un sello que se
         fue (§4.14) conserva sus datos, y el día que pregunte por ellos
         tiene que poder encontrarse en esta lista. */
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
