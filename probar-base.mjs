/* ============================================================
   ¿Anda la cadena de conexión a Postgres?

       node probar-base.mjs

   Lee DATABASE_URL del archivo .env de esta carpeta (que git ignora),
   le hace a la base la pregunta más tonta posible ('select 1') y de
   paso le pregunta si tiene puesto el esquema. No escribe nada y no
   crea nada.

   Lo del esquema está acá por una razón concreta: hay DOS bases —la
   rama de producción y la rama 'dev' de Neon— y los archivos de sql/
   se corren a mano en cada una. La pregunta "¿ya lo corrí en esta?" va
   a volver, y contestarla mirando el panel de Neon es más lento que
   correr esto.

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

/* Las tablas que sql/01 tiene que haber creado. Si mañana hay un sql/02,
   sus tablas se suman acá: es la lista de "lo que deberia estar puesto". */
const TABLAS = [
  'sello', 'dispositivo', 'operacion', 'intento_login',
  // El historial (sql/04): el estado ya armado, que es lo que lee el panel.
  'banda', 'producto', 'variante', 'evento', 'venta', 'venta_item',
  'movimiento', 'importacion',
];

/* Y los indices que NO vienen con la tabla: los de sql/02 en adelante.
   Van aparte porque su ausencia se nota distinto — todo sigue andando,
   solo que sin la garantia que el indice imponia, y eso no se descubre
   hasta que algo la necesita. */
const INDICES = ['dispositivo_token_unico', 'intento_login_vencidas'];

try {
  const sql = neon(cadena);
  await sql.query('select 1');
  console.log('viva');

  /* Se pregunta por el catálogo del sistema en vez de hacerle un select
     a cada tabla: una tabla que no existe hace fallar la transacción, y
     entonces la primera que falte taparía a las demás. */
  const puestas = (await sql.query(
    `select table_name from information_schema.tables
      where table_schema = 'public' and table_name = any($1)`,
    [TABLAS]
  )).map((f) => f.table_name);

  const faltan = TABLAS.filter((t) => !puestas.includes(t));

  if (faltan.length === TABLAS.length) {
    console.log('\nesquema: NO está puesto en esta base.');
    console.log('Corré los archivos de sql/ en el editor de Neon, en orden.');
  } else if (faltan.length > 0) {
    console.log(`\nesquema: a medias. Faltan: ${faltan.join(', ')}.`);
    console.log('Volvé a correr sql/01 entero — es idempotente, no rompe lo que ya está.');
  } else {
    /* Solo la CANTIDAD de cuentas. Ni los usuarios ni —jamás— las
       huellas de las contraseñas: la salida de esto es exactamente lo
       que uno copia y pega para pedir ayuda. */
    const indicesPuestos = (await sql.query(
      `select indexname from pg_indexes
        where schemaname = 'public' and indexname = any($1)`,
      [INDICES]
    )).map((f) => f.indexname);
    const indicesQueFaltan = INDICES.filter((i) => !indicesPuestos.includes(i));

    const [{ cuentas }] = await sql.query('select count(*)::int as cuentas from sello');
    console.log('\nesquema: las tablas están.');
    if (indicesQueFaltan.length > 0) {
      console.log(`OJO: faltan índices (${indicesQueFaltan.join(', ')}).`);
      console.log('Corré los archivos de sql/ que todavía no hayas corrido acá.');
    }
    console.log(cuentas === 0
      ? 'cuentas: ninguna todavía. Creá una con: node hash-clave.mjs'
      : `cuentas: ${cuentas}.`);
  }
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
