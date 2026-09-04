/* ============================================================
   GET /api/cuenta — qué sabe el servidor de esta cuenta
   ------------------------------------------------------------
   Lo que hasta ahora solo se podía averiguar con una consulta a mano en
   Neon: qué equipos tiene el sello y cómo está cada uno, y qué guardó
   el servidor de lo que le subieron (SINCRONIZACION.md §4.25).

   Lo contestan dos identidades distintas, y la diferencia es la única
   excepción al §4.11 de todo el proyecto:

     Una CAJA        GET /api/cuenta
                     El sello sale del token y de ningún otro lado. No
                     hay forma de que nombre un sello, ni el suyo.

     Un OPERADOR     GET /api/cuenta?sello=<id>
                     Nombra el sello que quiere mirar, porque su trabajo
                     es justamente ese (§4.12). Queda registrado.

   ------------------------------------------------------------
   Es de LECTURA, y por eso es el único endpoint con token que es GET
   ------------------------------------------------------------
   El resto son POST por una razón concreta, escrita en http.mjs: un GET
   puede dispararlo un link, un preload o un crawler, y ninguno de esos
   tiene que poder crear una sesión ni escribir operaciones. Acá no hay
   nada que escribir. Un GET accidental sin cabecera es un 401 y se
   terminó, igual que /api/salud, que también es GET.

   ------------------------------------------------------------
   Por qué el operador reusa ESTE endpoint y no tiene el suyo
   ------------------------------------------------------------
   Porque la pregunta es literalmente la misma —«¿cómo está este
   sello?»— y dos endpoints que contestan lo mismo son dos que algún día
   van a contestar distinto. Es la misma razón por la que en el cliente
   se eliminó la exportación a CSV cuando el informe ya decía lo mismo.

   Lo que cambia entre los dos casos es UNA línea: de dónde sale el
   sello. Todo lo que viene después no sabe quién preguntó, y eso es
   deliberado: si el cuerpo de la consulta dependiera del rol, la
   pantalla del operador y la de la caja empezarían a divergir sin que
   nadie lo decidiera.

   ------------------------------------------------------------
   Los eventos salen de las tablas, y las tablas ya están al día
   ------------------------------------------------------------
   Hasta la Fase 2 esto había que aclararlo: 'evento' y 'venta' las
   llenaba una sola cosa —la importación del historial (§4.21)— y lo que
   pasaba desde que un equipo iniciaba sesión se apilaba en 'operacion'
   sin que nadie lo aplicara. Un evento en curso no aparecía en la lista.

   Desde la Fase 3a el servidor aplica el log (servidor/aplicar.mjs), así
   que la lista incluye lo que está pasando ahora mismo.

   El contador de operaciones se queda igual de visible, y no quedó
   redundante: cambió de pregunta. Ahora es lo que distingue "este equipo
   no subió nada" de "subió y todavía no hay ningún evento que mostrar",
   y con 'ultimaOperacion' al lado dice cuándo fue el último contacto —
   que es lo que uno quiere saber después de un evento con mala señal.

   ------------------------------------------------------------
   Y ESTA es la lista de eventos de la cuenta. No hay otra
   ------------------------------------------------------------
   La Fase 4c estaba escrita como «GET /api/eventos pasa a saber listar»,
   con la advertencia de resolver antes una duda de forma: este endpoint
   ya devolvía los últimos eventos con lo vendido. La duda se resolvió a
   favor de no escribir la segunda lista.

   Dos endpoints que contestan lo mismo son dos que algún día contestan
   distinto, y es la tercera vez que este proyecto llega a esa
   conclusión: el operador reusa este mismo endpoint en vez de tener el
   suyo (Fase 2), y la exportación a CSV se eliminó cuando el informe ya
   decía lo mismo. Lo único que la Fase 4 necesitaba era que la lista
   llegara más lejos que diez (ver MAX_EVENTOS), y eso es un número, no
   un endpoint.

   /api/eventos se queda con la pregunta que sí es suya y que ninguna
   lista contesta: «dame el evento abierto ENTERO para copiármelo» —el
   efectivo inicial, la comisión, el orden de las bandas, la foto del
   stock—, que es unirse (Fase 3c). Son dos preguntas distintas: una
   lista para mirar y un evento para replicar.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { autenticar, autenticarOperador } from '../../servidor/auth.mjs';
import { json, error, exigirGet, fallaInterna } from '../../servidor/http.mjs';

/* Cuántos eventos vuelven. Eran diez, con este argumento: «es una lista
   que se mira, no un informe; el histórico completo se lee en la app,
   que lo tiene entero». La Fase 4 invirtió justamente ese supuesto — la
   app ya NO lo tiene entero, porque la pantalla principal pasó a ser la
   de la cuenta y hay eventos que solo viven acá (§11.3.e). Con diez, un
   sello con dos temporadas encima veía diez.

   Doscientos no es un número pensado para paginar sino para no tener
   que hacerlo: son unas cuantas temporadas de tocatas, cada fila pesa
   seis campos, y el día que un sello los pase, lo que hará falta es una
   pantalla que sepa pedir "más viejos" — no un límite más grande. */
const MAX_EVENTOS = 200;

/* Cada cuánto una mirada del operador cuenta como una VISITA nueva. El
   panel se refresca solo; sin esta ventana, tener un sello abierto media
   hora dejaría sesenta filas idénticas en el registro de accesos y lo
   volvería ilegible justo cuando alguien lo necesite (ver sql/05). */
const MINUTOS_ENTRE_VISITAS = 30;

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    const sql = conectar();

    const sello = await queSello(peticion, sql);
    if (sello.fallo) return sello.fallo;

    /* Las tres en una transacción: el driver HTTP de Neon las manda en
       un solo viaje. Sueltas serían tres idas y vueltas a us-east-1 para
       pintar una pantalla — la clase de cosa que hace que un panel se
       sienta lento sin que ninguna consulta sea lenta. */
    const [[guardado], equipos, eventos] = await sql.transaction([
      /* Cada subconsulta con su where propio. Podrían salir de joins,
         pero §4.11 dice que el aislamiento es una condición de CADA
         consulta: con el sello_id al lado, olvidarse del filtro es una
         consulta que no compila contra la costumbre del resto del
         código. */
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

      /* El token_hash NO se selecciona, y no es un olvido afortunado:
         esta respuesta la lee cualquier equipo del sello, y la llave de
         otro equipo no es asunto suyo. Las columnas van por nombre
         justamente para que agregar una a la tabla no la publique acá. */
      sql`
        select id, nombre, plataforma, version, visto_en, revocado, salud
          from dispositivo
         where sello_id = ${sello.id}
         order by visto_en desc nulls last`,

      /* Se cuentan y se suman las ventas VIGENTES. El servidor no
         recalcula el arqueo —eso lo hace el informe, con el efectivo
         inicial, la comisión y las devoluciones por medio de pago— y
         reproducir esa aritmética acá sería el segundo lugar donde se
         calcula la misma plata, o sea la garantía de que algún día digan
         cosas distintas. Esto es "cuánto se vendió", la columna del
         boceto del §4.25, y nada más que eso. */
      sql`
        select e.id, e.titulo, e.abierto_en, e.cerrado_en, e.activo,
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
      /* Solo cuando pregunta el operador. Para una caja el campo no
         existe, que es la forma más barata de que su pantalla no tenga
         que saber que este rol existe. */
      ...(sello.comoOperador ? { comoOperador: sello.comoOperador } : {}),

      equipos: equipos.map((d) => ({
        id: d.id,
        nombre: d.nombre,
        plataforma: d.plataforma,
        version: d.version,
        vistoEn: d.visto_en,
        revocado: d.revocado,
        /* Lo último que reportó el latido, tal como lo armó el servidor
           (ver latido.mjs). Null si ese equipo todavía no latió nunca:
           entró antes de que el latido existiera, o entró y se cerró. */
        salud: d.salud,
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
        /* Los archivados SE MANDAN igual, marcados (sql/09). Filtrarlos
           acá sería más corto y estaría mal por dos razones: el que los
           archivó tiene que poder verlos para recuperarlos, y este mismo
           endpoint lo lee el panel del operador, que administra el
           servicio y no puede tener una lista de eventos con agujeros
           que no sabe que tiene. Quien decide qué esconder es la
           pantalla. */
        activo: e.activo !== false,
      })),
    });
  } catch (err) {
    return fallaInterna(err, 'GET /api/cuenta');
  }
};

/* ------------------------------------------------------------
   De quién son los datos que se van a leer
   ------------------------------------------------------------
   La única línea del proyecto donde un sello puede venir de afuera, y
   por eso está sola en una función en vez de repartida en el cuerpo del
   endpoint: se lee entera de una vez y se ve que las dos ramas no se
   tocan.

   Se pregunta PRIMERO por la caja. Es el caso de todos los días, y
   dejarlo primero significa que el camino normal no paga la consulta a
   la tabla de operadores.
   ------------------------------------------------------------ */
async function queSello(peticion, sql) {
  const caja = await autenticar(peticion);

  if (caja) {
    /* Un token de caja NO puede nombrar un sello, ni siquiera el suyo.
       Aceptarlo "porque igual va a coincidir" sería dejar escrita la
       forma de la escalada, esperando a que alguien algún día se olvide
       de comparar. */
    if (new URL(peticion.url).searchParams.has('sello')) {
      return { fallo: error('Un equipo no puede pedir el estado de un sello por id.', 403) };
    }
    return { id: caja.selloId };
  }

  const operador = await autenticarOperador(peticion);
  if (!operador) return { fallo: error('Token inválido o equipo dado de baja.', 401) };

  const pedido = new URL(peticion.url).searchParams.get('sello') ?? '';
  if (!ES_UUID.test(pedido)) {
    return { fallo: error('Falta el sello a mirar, o no es un UUID.') };
  }

  /* Que el sello exista se comprueba acá y no se deduce de que la
     consulta grande devuelva ceros: un sello inexistente y uno vacío se
     ven idénticos en esos números, y son cosas muy distintas. */
  const [existe] = await sql`select id from sello where id = ${pedido}`;
  if (!existe) return { fallo: error('Ese sello no existe.', 404) };

  /* El registro del §4.12, coalescido por visita. El insert ... select
     con el not exists hace la decisión y la escritura en un solo viaje:
     con un select y después un insert, dos refrescos simultáneos del
     panel escribirían dos filas igual.

     El 'accion = VISITA' del not exists no es decorativo: desde sql/06
     la misma tabla guarda también lo que el operador CAMBIA, y esas
     filas no se coalescen. Sin ese filtro, una baja reciente taparía la
     próxima visita — el registro perdería la mitad más inocente
     justamente por haber anotado bien la más grave. */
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
