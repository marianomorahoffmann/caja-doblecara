/* ============================================================
   ¿Andan los endpoints? — el banco de pruebas de la API

       node probar-api.mjs

   Corre las funciones de netlify/functions/ EN ESTA MÁQUINA, con
   peticiones armadas a mano, contra la base que diga el .env. No hay
   servidor de por medio: se importa la función y se la llama.

   POR QUÉ ASÍ Y NO PUBLICANDO. Porque publicar para averiguar si un
   endpoint anda cuesta un build, y los builds son finitos. Lo único que
   esto NO prueba es el enrutado de /api/* y el empaquetado de Netlify —
   y eso ya quedó probado con /api/salud en la Fase 0. Todo lo demás
   —las consultas, el aislamiento, la idempotencia, los rechazos— es el
   mismo código que va a correr allá.

   ⚠️  ESCRIBE EN LA BASE. Crea dos sellos de prueba, los usa y los
   borra. Solo toca filas que creó él mismo (el usuario lleva un prefijo
   reservado), pero aun así: corrélo contra la rama dev, que es para
   esto. Abajo de todo imprime contra qué endpoint de Neon trabajó.
   ============================================================ */

import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { hashear } from './servidor/clave.mjs';

/* ------------------------------------------------------------
   Preparación
   ------------------------------------------------------------ */

const linea = readFileSync('.env', 'utf8')
  .split(/\r?\n/)
  .find((l) => l.startsWith('DATABASE_URL='));

if (!linea) {
  console.error('No hay DATABASE_URL en el .env de esta carpeta.');
  process.exit(1);
}

const cadena = linea.slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');

// Las funciones la leen de acá, igual que en Netlify.
process.env.DATABASE_URL = cadena;

const sql = neon(cadena);

// Todo lo que este script crea empieza así, para poder borrarlo sin
// tocar nada de nadie.
const PREFIJO = 'zz-prueba-api-';
const CLAVE_A = 'clave-de-prueba-' + randomBytes(6).toString('hex');
const CLAVE_B = 'clave-de-prueba-' + randomBytes(6).toString('hex');

const uuid = () => crypto.randomUUID();

// Importar la función es importar el archivo: lo que se prueba es
// exactamente lo que Netlify va a correr.
const { default: sesion } = await import('./netlify/functions/sesion.mjs');
const { default: operaciones } = await import('./netlify/functions/operaciones.mjs');

function peticion(cuerpo, { metodo = 'POST', token = null, crudo = null } = {}) {
  const cabeceras = { 'content-type': 'application/json' };
  if (token) cabeceras.authorization = `Bearer ${token}`;
  return new Request('https://prueba.local/api/x', {
    method: metodo,
    headers: cabeceras,
    body: metodo === 'POST' ? (crudo ?? JSON.stringify(cuerpo)) : undefined,
  });
}

const llamar = async (fn, ...args) => {
  const r = await fn(peticion(...args));
  return { estado: r.status, cuerpo: await r.json().catch(() => null) };
};

/* ------------------------------------------------------------
   El marcador
   ------------------------------------------------------------ */

let bien = 0;
let mal = 0;

function comprobar(descripcion, condicion, detalle = '') {
  if (condicion) {
    bien += 1;
    console.log(`  ok   ${descripcion}`);
  } else {
    mal += 1;
    console.log(`  MAL  ${descripcion}${detalle ? '  → ' + detalle : ''}`);
  }
}

const titulo = (t) => console.log(`\n${t}`);

async function limpiar() {
  // El cascade se lleva dispositivos y operaciones.
  await sql`delete from sello where usuario like ${PREFIJO + '%'}`;
}

/* ------------------------------------------------------------
   Las pruebas
   ------------------------------------------------------------ */

try {
  await limpiar();   // por si una corrida anterior murió a mitad

  const [selloA] = await sql`
    insert into sello (nombre, usuario, clave_hash)
    values ('Sello A de prueba', ${PREFIJO + 'a'}, ${await hashear(CLAVE_A)})
    returning id`;
  const [selloB] = await sql`
    insert into sello (nombre, usuario, clave_hash)
    values ('Sello B de prueba', ${PREFIJO + 'b'}, ${await hashear(CLAVE_B)})
    returning id`;

  const equipoA = uuid();
  const equipoB = uuid();

  /* --- Login --------------------------------------------------- */
  titulo('POST /api/sesion');

  const entraA = await llamar(sesion, {
    usuario: PREFIJO + 'a', clave: CLAVE_A,
    dispositivo: { id: equipoA, nombre: 'Equipo de prueba', plataforma: 'Node', version: 'test' },
  });
  comprobar('la contraseña correcta devuelve un token',
    entraA.estado === 200 && typeof entraA.cuerpo?.token === 'string', JSON.stringify(entraA));
  comprobar('y devuelve el nombre del sello',
    entraA.cuerpo?.sello?.nombre === 'Sello A de prueba');

  const tokenA = entraA.cuerpo?.token;

  const malaClave = await llamar(sesion, {
    usuario: PREFIJO + 'a', clave: 'no-es-la-clave',
    dispositivo: { id: uuid() },
  });
  comprobar('la contraseña incorrecta da 401', malaClave.estado === 401);

  const noExiste = await llamar(sesion, {
    usuario: PREFIJO + 'no-existe', clave: CLAVE_A, dispositivo: { id: uuid() },
  });
  comprobar('un usuario que no existe da 401', noExiste.estado === 401);
  comprobar('y con EL MISMO mensaje que la contraseña mala',
    noExiste.cuerpo?.error === malaClave.cuerpo?.error,
    'decir cuál falló regala la mitad del trabajo');

  const sinUuid = await llamar(sesion, {
    usuario: PREFIJO + 'a', clave: CLAVE_A, dispositivo: { id: 'no-soy-un-uuid' },
  });
  comprobar('un id de equipo que no es UUID da 400', sinUuid.estado === 400);

  const porGet = await llamar(sesion, {}, { metodo: 'GET' });
  comprobar('un GET da 405', porGet.estado === 405);

  const basura = await llamar(sesion, null, { crudo: 'esto no es json' });
  comprobar('un cuerpo que no es JSON da 400, no 500', basura.estado === 400);

  /* El mismo id de equipo, con las credenciales de OTRO sello. */
  const robo = await llamar(sesion, {
    usuario: PREFIJO + 'b', clave: CLAVE_B, dispositivo: { id: equipoA },
  });
  comprobar('un sello no puede apropiarse del equipo de otro', robo.estado === 409);

  const entraB = await llamar(sesion, {
    usuario: PREFIJO + 'b', clave: CLAVE_B, dispositivo: { id: equipoB },
  });
  const tokenB = entraB.cuerpo?.token;
  comprobar('el otro sello entra con su propio equipo', entraB.estado === 200 && !!tokenB);

  /* --- Subir operaciones --------------------------------------- */
  titulo('POST /api/operaciones');

  const evento = uuid();
  const lote = [
    { id: uuid(), tipo: 'VENTA', shiftId: evento, payload: { venta: { total: 10000 }, items: [] }, createdAt: new Date().toISOString() },
    { id: uuid(), tipo: 'MOVIMIENTO', shiftId: evento, payload: { movimiento: { tipo: 'STOCK' } }, createdAt: new Date().toISOString() },
  ];

  const sinToken = await llamar(operaciones, { operaciones: lote });
  comprobar('sin token da 401', sinToken.estado === 401);

  const tokenFalso = await llamar(operaciones, { operaciones: lote }, { token: 'inventado' });
  comprobar('con un token inventado da 401', tokenFalso.estado === 401);

  const sube = await llamar(operaciones, { operaciones: lote }, { token: tokenA });
  comprobar('el lote entra', sube.estado === 200 && sube.cuerpo?.nuevas === 2, JSON.stringify(sube));

  const otraVez = await llamar(operaciones, { operaciones: lote }, { token: tokenA });
  comprobar('IDEMPOTENCIA: el mismo lote otra vez no duplica nada',
    otraVez.cuerpo?.recibidas === 2 && otraVez.cuerpo?.nuevas === 0, JSON.stringify(otraVez));

  const [{ total }] = await sql`
    select count(*)::int as total from operacion where sello_id = ${selloA.id}`;
  comprobar('y en la base hay 2, no 4', total === 2, `hay ${total}`);

  const vacio = await llamar(operaciones, { operaciones: [] }, { token: tokenA });
  comprobar('un lote vacío no es un error', vacio.estado === 200 && vacio.cuerpo?.nuevas === 0);

  const malFormado = await llamar(operaciones, {
    operaciones: [lote[0], { id: uuid(), tipo: 'INVENTADO', payload: {}, createdAt: new Date().toISOString() }],
  }, { token: tokenA });
  comprobar('un tipo desconocido rechaza el lote ENTERO', malFormado.estado === 400);
  comprobar('y dice cuál y por qué',
    /operación 1/.test(malFormado.cuerpo?.error ?? ''), malFormado.cuerpo?.error);

  const [{ total: sigueEn2 }] = await sql`
    select count(*)::int as total from operacion where sello_id = ${selloA.id}`;
  comprobar('el rechazo no dejó nada a medias', sigueEn2 === 2, `hay ${sigueEn2}`);

  const enorme = await llamar(operaciones, {
    operaciones: Array.from({ length: 501 }, () => ({
      id: uuid(), tipo: 'VENTA', payload: {}, createdAt: new Date().toISOString(),
    })),
  }, { token: tokenA });
  comprobar('un lote de más de 500 se rechaza con 413', enorme.estado === 413);

  /* --- El aislamiento (§4.11) ---------------------------------- */
  titulo('Aislamiento por sello (§4.11)');

  await llamar(operaciones, {
    operaciones: [{ id: uuid(), tipo: 'VENTA', shiftId: uuid(), payload: {}, createdAt: new Date().toISOString() }],
  }, { token: tokenB });

  const [{ deA }] = await sql`select count(*)::int as "deA" from operacion where sello_id = ${selloA.id}`;
  const [{ deB }] = await sql`select count(*)::int as "deB" from operacion where sello_id = ${selloB.id}`;
  comprobar('cada operación quedó bajo su propio sello', deA === 2 && deB === 1, `A=${deA} B=${deB}`);

  /* Lo que de verdad hay que probar: que el sello NO se pueda mandar en
     el cuerpo. Si el endpoint lo aceptara, un token cualquiera podría
     escribir en los datos ajenos cambiando un campo del JSON. */
  const inyectado = uuid();
  await llamar(operaciones, {
    sello_id: selloA.id, selloId: selloA.id, sello: selloA.id,
    operaciones: [{ id: inyectado, tipo: 'VENTA', shiftId: null, payload: {}, createdAt: new Date().toISOString() }],
  }, { token: tokenB });

  const [fila] = await sql`select sello_id from operacion where id = ${inyectado}`;
  comprobar('mandar sello_id en el cuerpo NO cambia nada: manda el token',
    fila?.sello_id === selloB.id, `quedó bajo ${fila?.sello_id === selloA.id ? 'A (¡MAL!)' : fila?.sello_id}`);

  /* --- Revocar (§4.8) ------------------------------------------ */
  titulo('Revocar un equipo (§4.8)');

  await sql`update dispositivo set revocado = true where id = ${equipoA}`;

  const revocadoSube = await llamar(operaciones, { operaciones: lote }, { token: tokenA });
  comprobar('un equipo revocado no puede subir', revocadoSube.estado === 401);

  const revocadoEntra = await llamar(sesion, {
    usuario: PREFIJO + 'a', clave: CLAVE_A, dispositivo: { id: equipoA },
  });
  comprobar('y no puede volver a entrar, aunque sepa la contraseña',
    revocadoEntra.estado === 403,
    'si pudiera, el botón de revocar sería una mentira');

  /* --- Desactivar el sello (§4.14) ----------------------------- */
  titulo('Desactivar una cuenta (§4.14)');

  await sql`update sello set activo = false where id = ${selloB.id}`;

  const desactivadoSube = await llamar(operaciones, { operaciones: lote }, { token: tokenB });
  comprobar('desactivar el sello apaga sus equipos sin revocarlos uno por uno',
    desactivadoSube.estado === 401);

  const desactivadoEntra = await llamar(sesion, {
    usuario: PREFIJO + 'b', clave: CLAVE_B, dispositivo: { id: uuid() },
  });
  comprobar('y no puede iniciar sesión', desactivadoEntra.estado === 401);

} finally {
  await limpiar();
  console.log('\n(datos de prueba borrados)');
}

console.log(`\nendpoint de Neon: ${new URL(cadena).hostname.split('.')[0]}`);
console.log(`${bien} bien, ${mal} mal.\n`);
process.exit(mal === 0 ? 0 : 1);
