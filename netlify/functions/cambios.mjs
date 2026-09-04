/* ============================================================
   GET /api/cambios — qué hicieron los OTROS equipos
   ------------------------------------------------------------
   La Fase 5, y la primera vez que el log viaja hacia abajo. Hasta acá
   el servidor recibía operaciones, las guardaba y las materializaba; lo
   único que un equipo podía traerse era el ESTADO ya resuelto —el
   catálogo (§3b) y el evento abierto (§3c)—, en valores absolutos y
   apretando un botón.

   Esto es lo contrario y por eso hace falta: el estado absoluto PISA, y
   pisar a mitad de un evento es cambiar unidades bajo el dedo de quien
   está cobrando (§11.4). Un delta no pisa: se suma. Bajar operaciones
   es la única forma de que la segunda caja se entere de lo que vendió la
   primera sin arriesgar lo que vendió ella.

   Pide, con Authorization: Bearer <token>:
     ?desde=<seq>   la última seq que este equipo ya aplicó

   Devuelve:
     { hasta, hayMas, operaciones: [ { seq, id, tipo, shiftId, payload,
                                       deviceId, deviceNombre, createdAt } ] }

   ------------------------------------------------------------
   SIN 'desde' no se manda nada, y eso es una respuesta
   ------------------------------------------------------------
   Es "ponete en hora": devuelve el tope y ninguna operación. Lo usa el
   equipo que nunca refrescó.

   Podría parecer más útil mandarle todo el log desde el principio, y
   sería un desastre: ese equipo ya tiene su catálogo —bajado en
   absoluto, con el stock ya descontado— así que aplicarle encima los
   deltas que produjeron ese mismo stock lo descontaría dos veces. El
   log no es el estado inicial de nadie; es lo que pasó DESDE que uno se
   puso en hora.

   ------------------------------------------------------------
   Lo que este equipo mandó NO le vuelve
   ------------------------------------------------------------
   Se filtra por device_id, y no es una optimización: es correctitud.
   Las operaciones propias ya están aplicadas acá —se escribieron en la
   misma transacción que el dato (§4.5)— así que devolvérselas sería
   pedirle que se sume a sí mismo el stock que ya se restó.

   Para las ventas habría alcanzado con el id (una venta que ya está no
   se inserta dos veces), pero un delta de VARIANTES no tiene ese
   candado: es una suma, y sumar dos veces da otro número. La compuerta
   tiene que estar acá.

   ------------------------------------------------------------
   'seq' y no una fecha
   ------------------------------------------------------------
   Por lo mismo que se aplica en orden de seq (§5.1): 'creada_en' es el
   reloj del equipo que la generó, y dos relojes de dos notebooks no
   coinciden nunca. Un "dame lo de después de las 23:40" se saltearía en
   silencio lo que mandó el equipo que tiene la hora atrasada.

   ------------------------------------------------------------
   Solo una CAJA
   ------------------------------------------------------------
   Como /api/catalogo y /api/eventos: esto existe para que un equipo se
   copie lo que pasó a su base local, que es justo lo que un panel que
   mira de lejos no tiene que poder hacer.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { autenticar } from '../../servidor/auth.mjs';
import { json, error, exigirGet, fallaInterna } from '../../servidor/http.mjs';

/* Cuántas por vuelta. El cliente pide de nuevo mientras 'hayMas' venga
   en true, así que el tope no pierde nada: parte una cola larga en
   varias respuestas chicas en vez de una gigante que puede cortarse a
   mitad. Una noche entera de dos cajas son unos cientos de
   operaciones. */
const POR_VUELTA = 200;

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    const equipo = await autenticar(peticion);
    if (!equipo) return error('Token inválido o equipo dado de baja.', 401);

    const sql = conectar();
    const sello = equipo.selloId;

    /* El tope de la cola del sello. Se pide siempre, aunque no haya
       nada que mandar: es lo que deja al equipo en hora cuando lo único
       que pasó fue lo suyo propio. Sin esto, un equipo que vende solo
       volvería a preguntar por su propio pasado en cada vuelta.

       bigserial vuelve como texto en el driver de Postgres —int8 no
       entra en un Number sin perder precisión— y acá sí entra: harían
       falta nueve mil billones de operaciones para que importe. Se
       convierte en el borde, que es donde se sabe por qué. */
    const [{ tope }] = await sql`
      select coalesce(max(seq), 0)::text as tope
        from operacion where sello_id = ${sello}`;

    const crudo = new URL(peticion.url).searchParams.get('desde');
    if (crudo == null) {
      // "Ponete en hora": el tope y nada que aplicar (ver la cabecera).
      return json({ hasta: Number(tope), hayMas: false, operaciones: [] });
    }

    const desde = Number(crudo);
    if (!Number.isFinite(desde) || desde < 0) {
      return error('El parámetro "desde" tiene que ser un número.');
    }

    /* El join con dispositivo trae el NOMBRE del equipo que la mandó.
       Lo pide §4.17: cada venta lleva la marca de quién la registró, y
       del otro lado esa marca tiene que ser algo que se pueda leer en
       una fila —"la caja de la barra"— y no un uuid. Va con el id al
       lado igual, porque lo que decide si esta caja puede anular una
       venta es el id y no el nombre, que una persona puede cambiar. */
    const filas = await sql`
      select o.seq::text as seq, o.id, o.evento_id, o.tipo, o.payload,
             o.creada_en, o.device_id, d.nombre as device_nombre
        from operacion o
        join dispositivo d on d.id = o.device_id
       where o.sello_id = ${sello}
         and o.seq > ${desde}
         and o.device_id <> ${equipo.dispositivoId}
       order by o.seq
       limit ${POR_VUELTA}`;

    /* Si vino el lote completo puede haber más detrás, así que el
       cursor se queda en la última que se mandó y el cliente vuelve a
       preguntar. Si vino menos, se llegó al final: el cursor salta al
       tope, que incluye las operaciones de este mismo equipo —las que
       el where dejó afuera— y por eso no vuelven a mirarse nunca. */
    const completo = filas.length === POR_VUELTA;

    return json({
      hasta: completo ? Number(filas[filas.length - 1].seq) : Number(tope),
      hayMas: completo,
      operaciones: filas.map((f) => ({
        seq: Number(f.seq),
        id: f.id,
        tipo: f.tipo,
        // 'shiftId' y no 'eventoId': del otro lado esto se guarda en un
        // Shift, y la traducción va en el borde (como /api/catalogo).
        shiftId: f.evento_id,
        payload: f.payload,
        deviceId: f.device_id,
        deviceNombre: f.device_nombre,
        createdAt: f.creada_en,
      })),
    });
  } catch (err) {
    return fallaInterna(err, 'GET /api/cambios');
  }
};
