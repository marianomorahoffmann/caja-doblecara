/* GET /api/salud — sin token. Dice que el servidor existe, en qué entorno
   corre (production, deploy-preview, local) y si la base contesta. */


import { neon } from '@neondatabase/serverless';

export default async (_peticion, contexto) =>
  Response.json(
    {
      ok: true,

      entorno: contexto?.deploy?.context ?? 'local',

      deploy: contexto?.deploy?.id ?? null,

      base: await estadoDeLaBase(),
    },
    {
      headers: { 'Cache-Control': 'no-store' },
    }
  );

async function estadoDeLaBase() {
  if (!process.env.DATABASE_URL) return 'sin configurar';

  try {
    const sql = neon(process.env.DATABASE_URL);
    await sql`select 1`;
    return 'viva';
  } catch (err) {
    console.error('La base no contesta:', err);
    return 'caida';
  }
}
