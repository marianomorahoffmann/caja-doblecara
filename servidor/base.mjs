/* La conexión a Postgres, la única. La cadena tiene que ser la POOLED de
   Neon: cada invocación serverless abre su conexión y la directa se agota
   con varias cajas a la vez (probar-base.mjs avisa). */


import { neon } from '@neondatabase/serverless';

let _sql = null;

export function conectar() {
  if (!process.env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL en este contexto de deploy.');
  }
  _sql ??= neon(process.env.DATABASE_URL);
  return _sql;
}
