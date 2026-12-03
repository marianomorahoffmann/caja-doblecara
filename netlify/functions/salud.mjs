/* GET /api/salud — sin token. Dice que el servidor existe, en qué entorno
   corre (production, deploy-preview, local) y si la base contesta. */

import { conectar } from '../../servidor/base.mjs';
import { json } from '../../servidor/http.mjs';

export default async (_peticion, contexto) => json({
  ok: true,
  entorno: contexto?.deploy?.context ?? 'local',
  deploy: contexto?.deploy?.id ?? null,
  base: await estadoDeLaBase(),
});

async function estadoDeLaBase() {
  if (!process.env.DATABASE_URL) return 'sin configurar';
  try {
    await conectar()`select 1`;
    return 'viva';
  } catch (err) {
    console.error('La base no contesta:', err);
    return 'caida';
  }
}
