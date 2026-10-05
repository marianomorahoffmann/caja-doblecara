/* DEV-SELLO.MJS — un sello de prueba para entrar a la app local.

       node dev-sello.mjs          crea (o recrea) el sello zz-dev
       node dev-sello.mjs borrar   lo borra con todo lo suyo

   Escribe en la base del .env (usarlo contra 'dev'). El usuario y la
   contraseña quedan en .dev-sello.json, que git ignora. */

import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { hashear } from './servidor/clave.mjs';

const linea = readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
const sql = neon(linea.slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, ''));
const USUARIO = 'zz-dev';

await sql`delete from sello where usuario = ${USUARIO}`;

if (process.argv[2] === 'borrar') {
  rmSync('.dev-sello.json', { force: true });
  console.log('Sello de prueba borrado.');
} else {
  const clave = 'dev-' + randomBytes(6).toString('hex');
  await sql`
    insert into sello (nombre, usuario, clave_hash)
    values ('Sello de prueba', ${USUARIO}, ${await hashear(clave)})`;
  writeFileSync('.dev-sello.json', JSON.stringify({ usuario: USUARIO, clave }, null, 2));
  console.log('Sello de prueba listo. Usuario y clave en .dev-sello.json');
}
