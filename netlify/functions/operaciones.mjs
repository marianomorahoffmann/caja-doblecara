/* ============================================================
   POST /api/operaciones — recibir lo que hizo un equipo
   ------------------------------------------------------------
   El otro extremo de la bandeja de salida (js/operaciones.js). Recibe
   un lote de operaciones, las apila y las aplica.

   Pide, con Authorization: Bearer <token>:
     { operaciones: [ { id, tipo, shiftId, payload, createdAt }, … ] }

   Devuelve:
     { recibidas, nuevas, aplicadas }

   'nuevas' es cuántas no estaban. La diferencia entre las dos es cuántas
   ya habían llegado en un intento anterior, y no es un error: es la
   idempotencia funcionando.

   ------------------------------------------------------------
   Guardar y aplicar son dos cosas, y en ese orden
   ------------------------------------------------------------
   Hasta la Fase 2 esto solo guardaba, y las tablas del estado las
   llenaba únicamente la importación del historial. Desde la Fase 3 el
   log se materializa (servidor/aplicar.mjs) — pero después de haber
   contestado que sí, nunca antes.

   'aplicadas' cuenta la cola ENTERA del sello, no solo este lote:
   incluye lo que quedó pendiente de una vez anterior. Puede ser mayor
   que 'recibidas', y no es un error: es la cola drenándose.

   ------------------------------------------------------------
   Por qué se puede reintentar sin miedo
   ------------------------------------------------------------
   El insert va con ON CONFLICT (id) DO NOTHING, y el id es el que
   generó el cliente (§5.1). Una subida que se cortó a mitad —el caso
   que ?red=corta simula: el servidor recibió y aplicó, la respuesta se
   perdió en el camino de vuelta— se reintenta entera y no duplica nada.

   Es la propiedad de la que cuelga toda la cola de envío. Sin ella, la
   única forma segura de reintentar sería preguntar antes qué llegó, y
   esa pregunta también se puede cortar.
   ------------------------------------------------------------ */

import { conectar } from '../../servidor/base.mjs';
import { autenticar } from '../../servidor/auth.mjs';
import { aplicarPendientes } from '../../servidor/aplicar.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';

/* La lista sale del MISMO archivo que usa el cliente para armarlas. Antes
   estaba copiada acá, y esa copia era una trampa: agregar un tipo del
   lado del cliente y olvidarse de este no rompía nada al escribirlo ni
   al desplegar, y fallaba recién cuando alguien vendía — con un 400 que
   trababa la cola entera y sin ninguna pista de por qué.

   tipos-de-operacion.js no importa nada justamente para poder cargarse
   en el navegador y en Node. */
import { TIPOS_VALIDOS } from '../../js/tipos-de-operacion.js';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* Un tope al lote. No es por la base sino por el camino: una función
   serverless tiene un límite de tamaño de petición y otro de tiempo, y
   pasarse de cualquiera de los dos falla de una forma fea —a mitad, sin
   decir cuánto entró—. Con un tope, el que se pasa se entera antes de
   mandar nada, y la cola parte el lote y sigue. */
const MAXIMO = 500;

/* Revisa una operación y devuelve el motivo del rechazo, o null.

   Un lote con una sola operación mal formada se rechaza ENTERO. Aceptar
   las buenas y descartar las malas obligaría al cliente a averiguar
   cuáles quedaron afuera, y esa reconciliación es más código —y más
   frágil— que simplemente no mandar basura. */
function revisar(op) {
  if (!op || typeof op !== 'object') return 'no es un objeto';
  if (!ES_UUID.test(String(op.id ?? ''))) return 'el id no es un UUID';
  if (!TIPOS_VALIDOS.includes(op.tipo)) return `tipo desconocido: ${op.tipo}`;
  if (!op.payload || typeof op.payload !== 'object') return 'el payload no es un objeto';
  if (op.shiftId != null && !ES_UUID.test(String(op.shiftId))) return 'el shiftId no es un UUID';
  if (Number.isNaN(Date.parse(op.createdAt))) return 'createdAt no es una fecha';
  return null;
}

export default async (peticion) => {
  const noEsPost = exigirPost(peticion);
  if (noEsPost) return noEsPost;

  try {
    /* El sello y el equipo salen del TOKEN, nunca del cuerpo (§4.11).
       Si vinieran en el JSON, cualquiera con un token válido escribiría
       en los datos de otro sello cambiando un campo. */
    const quien = await autenticar(peticion);
    if (!quien) return error('Token inválido o equipo dado de baja.', 401);

    const { datos, fallo } = await leerJson(peticion);
    if (fallo) return fallo;

    const lote = datos.operaciones;
    if (!Array.isArray(lote)) return error('Falta el arreglo "operaciones".');
    if (lote.length > MAXIMO) {
      return error(`El lote no puede pasar de ${MAXIMO} operaciones. Mandá menos por vez.`, 413);
    }

    for (const [i, op] of lote.entries()) {
      const motivo = revisar(op);
      /* Se dice CUÁL y POR QUÉ: un "lote inválido" a secas obliga a
         adivinar sobre 500 elementos.

         Y el índice va también como CAMPO, no solo dentro de la frase.
         Un 400 traba la cola de ese equipo para siempre —las
         operaciones se aplican en orden— así que del otro lado hay que
         poder señalar la que sobra y sacarla. Leer un número de un
         texto en castellano funciona hasta el día que alguien mejora la
         redacción. */
      if (motivo) return error(`La operación ${i} está mal: ${motivo}.`, 400, { indice: i });
    }

    const sql = conectar();

    /* Todo el lote en UNA transacción. Si algo falla, no entra nada y el
       cliente reintenta el lote entero — que es seguro justamente por el
       ON CONFLICT. Media subida aplicada sería el peor estado posible:
       el cliente no sabría desde dónde seguir. */
    /* Un lote vacío no es un error, y desde la Fase 3 además sirve para
       algo: es la forma de decir "no tengo nada nuevo, pero drená lo que
       te quedó pendiente". Sin eso, una cola con atraso solo se
       destrabaría cuando alguien vendiera algo — o sea, justo cuando
       menos ganas hay de estar mirando el servidor.

       Va con el ternario y no con un return temprano porque
       sql.transaction([]) no tiene nada que hacer y el resto del camino
       —el visto_en, el aplicador— sí. */
    const resultados = lote.length === 0 ? [] : await sql.transaction(
      lote.map((op) => sql`
        insert into operacion (id, sello_id, evento_id, device_id, tipo, payload, creada_en)
        values (
          ${op.id}, ${quien.selloId}, ${op.shiftId ?? null}, ${quien.dispositivoId},
          ${op.tipo}, ${JSON.stringify(op.payload)}::jsonb, ${op.createdAt}
        )
        on conflict (id) do nothing
        returning id
      `)
    );

    // Cada insert devuelve una fila si entró y ninguna si ya estaba.
    const nuevas = resultados.reduce((suma, filas) => suma + filas.length, 0);

    /* El equipo acaba de dar señales de vida, así que se anota. Es la
       mitad barata del latido (§4.25): lo que reemplazó al concepto de
       "sesión" es justamente la fecha del último contacto de cada
       equipo, y subir operaciones ES contacto. */
    await sql`update dispositivo set visto_en = now() where id = ${quien.dispositivoId}`;

    /* Recién acá, y a propósito al final: si esto falla, la subida ya
       está guardada y contestada igual. Son dos promesas de tamaños muy
       distintos —"tu venta no se pierde" contra "el resumen está al
       día"— y hacer que la chica pueda tumbar a la grande sería trabar
       la cola de un equipo por algo que se arregla solo en la próxima
       pasada. Por eso aplicarPendientes no lanza. */
    const aplicado = await aplicarPendientes(sql, quien.selloId);

    return json({ recibidas: lote.length, nuevas, aplicadas: aplicado.aplicadas });
  } catch (err) {
    return fallaInterna(err, 'POST /api/operaciones');
  }
};
