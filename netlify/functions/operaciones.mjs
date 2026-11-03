/* POST /api/operaciones — recibe la cola de un equipo y la aplica.

   Cada operación se guarda una sola vez (por su id), y lo guardado se
   aplica a las tablas después (servidor/aplicar.mjs). Un lote vacío sirve
   para pedir que se aplique lo pendiente. Si una operación está mal, el
   400 dice cuál ('indice'). */


import { conectar } from '../../servidor/base.mjs';
import { autenticar } from '../../servidor/auth.mjs';
import { aplicarPendientes } from '../../servidor/aplicar.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';

import { TIPOS_VALIDOS } from '../../js/tipos-de-operacion.js';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAXIMO = 500;

// jsonb no acepta el carácter nulo: con uno, el insert fallaba siempre y la
// cola del equipo no avanzaba más.
const comoJson = (x) => JSON.stringify(x, (_, v) => (typeof v === 'string' ? v.replaceAll('\0', '') : v));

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
      if (motivo) return error(`La operación ${i} está mal: ${motivo}.`, 400, { indice: i });
    }

    const sql = conectar();

    const resultados = lote.length === 0 ? [] : await sql.transaction(
      lote.map((op) => sql`
        insert into operacion (id, sello_id, evento_id, device_id, tipo, payload, creada_en)
        values (
          ${op.id}, ${quien.selloId}, ${op.shiftId ?? null}, ${quien.dispositivoId},
          ${op.tipo}, ${comoJson(op.payload)}::jsonb, ${op.createdAt}
        )
        on conflict (id) do nothing
        returning id
      `)
    );

    const nuevas = resultados.reduce((suma, filas) => suma + filas.length, 0);

    await sql`update dispositivo set visto_en = now() where id = ${quien.dispositivoId}`;

    const aplicado = await aplicarPendientes(sql, quien.selloId);

    return json({ recibidas: lote.length, nuevas, aplicadas: aplicado.aplicadas });
  } catch (err) {
    return fallaInterna(err, 'POST /api/operaciones');
  }
};
