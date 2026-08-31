/* ============================================================
   ¿Anda la cadena de conexión a Postgres?

       node probar-base.mjs

   Lee DATABASE_URL del archivo .env de esta carpeta (que git ignora)
   y le hace a la base la pregunta más tonta posible: 'select 1'. No
   lee ninguna tabla, no escribe y no crea nada.

   POR QUÉ EXISTE, SI /api/salud YA HACE ESTO. Porque /api/salud corre
   en el servidor, y para llegar hasta ahí hay que publicar. Este corre
   en tu máquina y contesta antes: si la cadena está mal, te enterás
   ahora y no gastando un deploy en averiguarlo.

   Son dos preguntas distintas, no la misma dos veces. Esta es "¿la
   credencial que tengo sirve?". La de /api/salud es "¿el sitio
   publicado llega a la base?", que además depende de que la variable
   esté bien puesta en Netlify, y eso este archivo no lo puede saber.

   LA CADENA NUNCA SE IMPRIME. Adentro viene la contraseña de la base,
   y la salida de esto es justo lo que uno copia y pega para pedir
   ayuda. Por eso los errores se cuentan sin citarla.
   ============================================================ */

import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

function leerCadena() {
  let texto;
  try {
    texto = readFileSync('.env', 'utf8');
  } catch {
    return { error: 'No hay archivo .env en esta carpeta. Creá uno con una línea: DATABASE_URL=...' };
  }

  const linea = texto.split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
  if (!linea) return { error: 'El .env existe pero no tiene ninguna línea que empiece con DATABASE_URL=' };

  /* Las comillas se comen a mano: pegar la cadena entre comillas es el
     error más fácil de cometer y el más difícil de ver, porque el
     mensaje de abajo diría "no parece una URL" sin explicar por qué. */
  const cadena = linea.slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');
  if (!cadena || cadena.startsWith('pega-aca')) {
    return { error: 'El .env todavía tiene el texto de relleno. Reemplazalo por tu cadena de Neon.' };
  }
  return { cadena };
}

const { cadena, error } = leerCadena();
if (error) {
  console.log('caida:', error);
  process.exit(1);
}

/* El error más caro de todos, porque NO falla: una cadena directa
   conecta perfecto desde acá y recién se rompe en producción, cuando
   varias funciones a la vez agotan las conexiones de Postgres. Se
   avisa siempre, ande o no ande.

   El parseo va en su propio try: si la cadena está tan rota que ni
   URL la entiende, el error de Node la imprime entera —con la
   contraseña— y encima corta el programa antes de intentar conectar.
   null = no se pudo saber, y entonces no se avisa nada. */
const esPooled = (() => {
  try {
    return new URL(cadena).hostname.includes('-pooler');
  } catch {
    return null;
  }
})();

try {
  const sql = neon(cadena);
  await sql.query('select 1');
  console.log('viva');
} catch (err) {
  /* Cuando la cadena no parsea, la librería la incluye entera en su
     mensaje —con la contraseña—, así que ese caso se cuenta aparte. */
  console.log('caida:', /not a valid URL/.test(err.message)
    ? 'la cadena no parece una URL. Revisá que esté completa y en una sola línea.'
    : err.message);
}

if (esPooled === false) {
  console.log('\nOJO: esta cadena NO es la pooled (al host le falta "-pooler").');
  console.log('En Neon: Connect -> prendé "Connection pooling" -> copiá esa.');
}
