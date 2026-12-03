/* PROBAR-BASE.MJS — ¿sirve la cadena del .env? ¿está el esquema?

       node probar-base.mjs

   Hace un select 1, avisa si la cadena no es la pooled y revisa que cada
   archivo de sql/ esté corrido. No escribe nada. */

import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

function leerCadena() {
  let texto;
  try {
    texto = readFileSync('.env', 'utf8');
  } catch {
    return { error: 'No hay archivo .env en esta carpeta. Crea uno con una línea: DATABASE_URL=...' };
  }

  const linea = texto.split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
  if (!linea) return { error: 'El .env existe pero no tiene ninguna línea que empiece con DATABASE_URL=' };

  const cadena = linea.slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');
  if (!cadena || cadena.startsWith('pega-aca')) {
    return { error: 'El .env todavía tiene el texto de relleno. Reemplázalo por tu cadena de Neon.' };
  }
  return { cadena };
}

const { cadena, error } = leerCadena();
if (error) {
  console.log('caida:', error);
  process.exit(1);
}

const esPooled = (() => {
  try {
    return new URL(cadena).hostname.includes('-pooler');
  } catch {
    return null;
  }
})();

const ESQUEMA = [
  {
    archivo: 'sql/01-cuentas-y-operaciones.sql',
    tablas: ['sello', 'dispositivo', 'operacion'],
  },
  {
    archivo: 'sql/02-token-unico.sql',
    indices: ['dispositivo_token_unico'],
  },
  {
    archivo: 'sql/03-limite-de-intentos.sql',
    tablas: ['intento_login'],
    indices: ['intento_login_vencidas'],
  },
  {
    archivo: 'sql/04-historial.sql',
    tablas: ['banda', 'producto', 'variante', 'evento', 'venta', 'venta_item',
      'movimiento'],
  },
  {
    archivo: 'sql/05-operador.sql',
    tablas: ['operador', 'sesion_operador', 'acceso_operador'],
  },
  {
    archivo: 'sql/06-acciones-del-operador.sql',
    columnas: [['acceso_operador', 'accion']],
  },
  {
    archivo: 'sql/07-aplicar-el-log.sql',
    indices: ['operacion_sin_aplicar'],
    columnas: [['operacion', 'aplicada_en']],
  },
  {
    archivo: 'sql/08-que-se-lleva-a-la-tocata.sql',
  },
  {
    archivo: 'sql/09-error-al-aplicar.sql',
    columnas: [['operacion', 'error_al_aplicar']],
  },
  {
    archivo: 'sql/10-inventario-por-evento.sql',
    tablas: ['pack', 'movimiento_caja'],
    columnas: [['evento', 'creado_en'], ['evento', 'fecha'], ['banda', 'evento_id'],
      ['venta_item', 'pack_nombre']],
  },
  {
    archivo: 'sql/11-promociones.sql',
    columnas: [['pack', 'tipo'], ['pack', 'premio'], ['pack', 'activa']],
  },
  {
    archivo: 'sql/12-limpieza.sql',
    sinTablas: ['importacion'],
    sinColumnas: [['evento', 'bandas_ocultas'], ['evento', 'productos_ocultos']],
  },
];

const TABLAS = ESQUEMA.flatMap((e) => [...(e.tablas ?? []), ...(e.sinTablas ?? [])]);
const INDICES = ESQUEMA.flatMap((e) => e.indices ?? []);
const COLUMNAS = ESQUEMA.flatMap((e) => [...(e.columnas ?? []), ...(e.sinColumnas ?? [])]);

try {
  const sql = neon(cadena);
  await sql.query('select 1');
  console.log('viva');

  const puestas = (await sql.query(
    `select table_name from information_schema.tables
      where table_schema = 'public' and table_name = any($1)`,
    [TABLAS]
  )).map((f) => f.table_name);

  const indicesPuestos = (await sql.query(
    `select indexname from pg_indexes
      where schemaname = 'public' and indexname = any($1)`,
    [INDICES]
  )).map((f) => f.indexname);

  const columnasPuestas = (await sql.query(
    `select table_name, column_name from information_schema.columns
      where table_schema = 'public' and table_name = any($1)`,
    [[...new Set(COLUMNAS.map(([t]) => t))]]
  )).map((f) => `${f.table_name}.${f.column_name}`);

  const sinCorrer = ESQUEMA.filter((e) =>
    (e.tablas ?? []).some((t) => !puestas.includes(t))
    || (e.indices ?? []).some((i) => !indicesPuestos.includes(i))
    || (e.columnas ?? []).some(([t, c]) => !columnasPuestas.includes(`${t}.${c}`))
    || (e.sinTablas ?? []).some((t) => puestas.includes(t))
    || (e.sinColumnas ?? []).some(([t, c]) => columnasPuestas.includes(`${t}.${c}`)));

  if (sinCorrer.length === ESQUEMA.length) {
    console.log('\nesquema: NO está puesto en esta base.');
    console.log('Corre los archivos de sql/ en el editor de Neon, en orden.');
  } else if (sinCorrer.length > 0) {
    console.log('\nesquema: faltan archivos por correr en esta base:');
    for (const e of sinCorrer) console.log(`  - ${e.archivo}`);
    console.log('Se corren en el editor de Neon, en orden. Son idempotentes.');
  } else {
    const [{ cuentas }] = await sql.query('select count(*)::int as cuentas from sello');
    console.log(`\nesquema: al día (${ESQUEMA.length} archivos de sql/).`);
    console.log(cuentas === 0
      ? 'cuentas: ninguna todavía. Crea una con: node hash-clave.mjs'
      : `cuentas: ${cuentas}.`);
  }
} catch (err) {
  console.log('caida:', /not a valid URL/.test(err.message)
    ? 'la cadena no parece una URL. Revisa que esté completa y en una sola línea.'
    : err.message);
}

if (esPooled === false) {
  console.log('\nOJO: esta cadena NO es la pooled (al host le falta "-pooler").');
  console.log('En Neon: Connect -> prende "Connection pooling" -> copia esa.');
}
