
/* GET /api/cuenta?sello=<id> — un sello visto por el operador (panel/).

   Es la única excepción a «el sello sale del token»: el trabajo del
   operador es mirar sellos ajenos. Cada visita queda en acceso_operador,
   juntando las de la misma media hora (el panel se refresca solo). */

import { conectar } from '../../servidor/base.mjs';
import { autenticarOperador } from '../../servidor/auth.mjs';
import { json, error, exigirGet, fallaInterna } from '../../servidor/http.mjs';

const MAX_EVENTOS = 50;
const MINUTOS_ENTRE_VISITAS = 30;

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    const sql = conectar();

    const sello = await queSello(peticion, sql);
    if (sello.fallo) return sello.fallo;

    const [[guardado], equipos, eventos] = await sql.transaction([
      sql`
        select
          (select nombre from sello where id = ${sello.id})                     as sello,
          (select count(*)::int from banda      where sello_id = ${sello.id})   as bandas,
          (select count(*)::int from producto   where sello_id = ${sello.id})   as productos,
          (select count(*)::int from variante   where sello_id = ${sello.id})   as variantes,
          (select count(*)::int from evento     where sello_id = ${sello.id})   as eventos,
          (select count(*)::int from venta      where sello_id = ${sello.id})   as ventas,
          (select count(*)::int from movimiento where sello_id = ${sello.id})   as movimientos,
          (select count(*)::int from operacion  where sello_id = ${sello.id})   as operaciones,
          (select max(recibida_en) from operacion where sello_id = ${sello.id}) as ultima_operacion`,

      sql`
        select id, nombre, plataforma, version, visto_en, revocado
          from dispositivo
         where sello_id = ${sello.id}
         order by visto_en desc nulls last`,

      sql`
        select e.id, e.titulo, e.abierto_en, e.cerrado_en,
               (count(v.id) filter (where v.anulada_en is null))::int as ventas,
               (coalesce(sum(v.total) filter (where v.anulada_en is null), 0))::int as vendido
          from evento e
          left join venta v on v.evento_id = e.id and v.sello_id = ${sello.id}
         where e.sello_id = ${sello.id}
         group by e.id
         order by e.abierto_en desc nulls last
         limit ${MAX_EVENTOS}`,
    ]);

    return json({
      sello: guardado.sello,
      comoOperador: sello.comoOperador,

      equipos: equipos.map((d) => ({
        id: d.id,
        nombre: d.nombre,
        plataforma: d.plataforma,
        version: d.version,
        vistoEn: d.visto_en,
        revocado: d.revocado,
      })),

      guardado: {
        bandas: guardado.bandas,
        productos: guardado.productos,
        variantes: guardado.variantes,
        eventos: guardado.eventos,
        ventas: guardado.ventas,
        movimientos: guardado.movimientos,
        operaciones: guardado.operaciones,
        ultimaOperacion: guardado.ultima_operacion,
      },

      eventos: eventos.map((e) => ({
        id: e.id,
        titulo: e.titulo,
        abiertoEn: e.abierto_en,
        cerradoEn: e.cerrado_en,
        ventas: e.ventas,
        vendido: e.vendido,
      })),
    });
  } catch (err) {
    return fallaInterna(err, 'GET /api/cuenta');
  }
};

async function queSello(peticion, sql) {
  const operador = await autenticarOperador(peticion);
  if (!operador) return { fallo: error('Token inválido o equipo dado de baja.', 401) };

  const pedido = new URL(peticion.url).searchParams.get('sello') ?? '';
  if (!ES_UUID.test(pedido)) {
    return { fallo: error('Falta el sello a mirar, o no es un UUID.') };
  }

  const [existe] = await sql`select id from sello where id = ${pedido}`;
  if (!existe) return { fallo: error('Ese sello no existe.', 404) };

  await sql`
    insert into acceso_operador (operador_id, sello_id, accion)
    select ${operador.operadorId}, ${pedido}, 'VISITA'
     where not exists (
       select 1 from acceso_operador
        where sello_id = ${pedido}
          and operador_id = ${operador.operadorId}
          and accion = 'VISITA'
          and entrado_en > now() - ${`${MINUTOS_ENTRE_VISITAS} minutes`}::interval
     )
  `;

  return { id: pedido, comoOperador: { id: operador.operadorId, nombre: operador.nombre } };
}
