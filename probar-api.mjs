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
const CLAVE_C = 'clave-de-prueba-' + randomBytes(6).toString('hex');
const CLAVE_D = 'clave-de-prueba-' + randomBytes(6).toString('hex');

const uuid = () => crypto.randomUUID();

// Importar la función es importar el archivo: lo que se prueba es
// exactamente lo que Netlify va a correr.
const { default: sesion } = await import('./netlify/functions/sesion.mjs');
const { default: operaciones } = await import('./netlify/functions/operaciones.mjs');
const { default: latido } = await import('./netlify/functions/latido.mjs');
const { default: historial } = await import('./netlify/functions/historial.mjs');
const { default: cuenta } = await import('./netlify/functions/cuenta.mjs');
const { default: catalogoApi } = await import('./netlify/functions/catalogo.mjs');
const { default: eventosApi } = await import('./netlify/functions/eventos.mjs');
const { default: cambiosApi } = await import('./netlify/functions/cambios.mjs');
const { default: operadorSesion } = await import('./netlify/functions/operador-sesion.mjs');
const { default: operadorSellos } = await import('./netlify/functions/operador-sellos.mjs');
const { default: operadorEquipo } = await import('./netlify/functions/operador-equipo.mjs');

/* Cada bloque de pruebas usa su propia IP. Sin eso se pisarían: el
   límite de intentos cuenta por dirección además de por usuario, así que
   los logins fallidos de una prueba irían sumando al contador de la
   siguiente. Se usan direcciones del rango 198.51.100.0/24, reservado
   por la norma justamente para ejemplos. */
let siguienteIp = 0;
const ipNueva = () => `198.51.100.${++siguienteIp}`;

function peticion(cuerpo, { metodo = 'POST', token = null, crudo = null, ip = null, query = null } = {}) {
  const cabeceras = { 'content-type': 'application/json' };
  if (token) cabeceras.authorization = `Bearer ${token}`;
  if (ip) cabeceras['x-nf-client-connection-ip'] = ip;
  /* La query importa desde que el operador nombra el sello que mira
     (§4.12): es el único dato que estos endpoints leen de la URL, y hay
     que poder probar tanto que llega como que a una caja se le rechaza. */
  const url = new URL('https://prueba.local/api/x');
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return new Request(url, {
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
  // Y el del operador se lleva sus sesiones y sus accesos, por lo mismo.
  await sql`delete from operador where usuario like ${PREFIJO + '%'}`;
  // Los contadores del límite no cuelgan de ningún sello, así que hay
  // que barrerlos aparte: los de los usuarios de prueba y los de las
  // direcciones de ejemplo.
  await sql`
    delete from intento_login
     where clave like ${'usuario:' + PREFIJO + '%'}
        or clave like ${'usuario:operador:' + PREFIJO + '%'}
        or clave like 'ip:198.51.100.%'`;
}

/* Que el esquema esté al día es una PRECONDICIÓN, no algo que este
   script arregle. Si faltara una tabla, las pruebas fallarían con un
   error de Postgres y haría falta leerlo entero para entender que lo
   único que pasa es que falta correr un archivo de sql/. */
async function exigirEsquema() {
  /* Las de sql/04 entran a la lista desde que se prueban /api/historial
     y /api/cuenta; las de sql/05 desde que existe el operador. Sin
     ellas las pruebas fallarían con un error crudo de Postgres, que es
     exactamente lo que esta función existe para evitar. */
  const necesarias = [
    'sello', 'dispositivo', 'operacion', 'intento_login',
    'banda', 'producto', 'variante', 'evento', 'venta', 'venta_item',
    'movimiento', 'importacion',
    'operador', 'sesion_operador', 'acceso_operador',
  ];
  const hay = (await sql`
    select table_name from information_schema.tables
     where table_schema = 'public' and table_name = any(${necesarias})`
  ).map((f) => f.table_name);

  const faltan = necesarias.filter((t) => !hay.includes(t));
  if (faltan.length > 0) {
    console.error(`
Faltan tablas en esta base: ${faltan.join(', ')}.`);
    console.error('Corré los archivos de sql/ que falten en esta rama de Neon.\n');
    process.exit(1);
  }

  /* Y las columnas, cuando un archivo de sql/ no trae tabla nueva sino
     campos sobre una que ya está. La lista de tablas no lo nota: la
     tabla existe, y el error aparece recién a mitad de las pruebas, con
     un mensaje de Postgres sobre una columna que nadie sabe de dónde
     salió. Se comprueba una por archivo, que alcanza — los alter van
     todos juntos o no va ninguno. */
  const columnas = [
    ['acceso_operador', 'accion', 'sql/06-acciones-del-operador.sql'],
    ['operacion', 'aplicada_en', 'sql/07-aplicar-el-log.sql'],
    ['evento', 'bandas_ocultas', 'sql/08-que-se-lleva-a-la-tocata.sql'],
  ];

  for (const [tabla, columna, archivo] of columnas) {
    const [existe] = await sql`
      select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = ${tabla}
         and column_name = ${columna}`;
    if (!existe) {
      console.error(`\nA la tabla '${tabla}' le falta la columna '${columna}'.`);
      console.error(`Corré ${archivo} en esta rama de Neon.\n`);
      process.exit(1);
    }
  }
}

/* ------------------------------------------------------------
   Las pruebas
   ------------------------------------------------------------ */

try {
  await exigirEsquema();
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

  /* --- La vida del evento --------------------------------------- */
  titulo('Las operaciones del evento en sí');

  const otroEvento = uuid();
  const delEvento = [
    { id: uuid(), tipo: 'EVENTO_ABIERTO',   shiftId: otroEvento, payload: { turno: { id: otroEvento, openingFloat: 50000, cardFeePct: 2.95 } }, createdAt: new Date().toISOString() },
    { id: uuid(), tipo: 'EVENTO_CERRADO',   shiftId: otroEvento, payload: { countedCash: 74000, difference: 0 }, createdAt: new Date().toISOString() },
    { id: uuid(), tipo: 'EVENTO_REABIERTO', shiftId: otroEvento, payload: { reabiertoEn: new Date().toISOString() }, createdAt: new Date().toISOString() },
    { id: uuid(), tipo: 'EVENTO_COMISION',  shiftId: otroEvento, payload: { cardFeePct: 3.2 }, createdAt: new Date().toISOString() },
  ];
  const subeEvento = await llamar(operaciones, { operaciones: delEvento }, { token: tokenA });
  comprobar('el servidor acepta los cuatro tipos del evento',
    subeEvento.estado === 200 && subeEvento.cuerpo?.nuevas === 4, JSON.stringify(subeEvento));

  const [{ delTurno }] = await sql`
    select count(*)::int as "delTurno" from operacion where evento_id = ${otroEvento}`;
  comprobar('y las cuatro quedan colgando del mismo evento', delTurno === 4, `hay ${delTurno}`);

  /* La prueba que impide que las dos listas de tipos se desincronicen: el
     servidor tiene que aceptar EXACTAMENTE los que el cliente sabe armar.
     Si alguien agrega uno en js/tipos-de-operacion.js y el endpoint no lo
     acepta, esto falla acá y no en un evento. */
  const { TIPOS_VALIDOS } = await import('./js/tipos-de-operacion.js');
  const unaDeCada = TIPOS_VALIDOS.map((tipo) => ({
    id: uuid(), tipo, shiftId: null, payload: {}, createdAt: new Date().toISOString(),
  }));
  const todosLosTipos = await llamar(operaciones, { operaciones: unaDeCada }, { token: tokenA });
  comprobar(`el servidor acepta los ${TIPOS_VALIDOS.length} tipos que el cliente sabe armar`,
    todosLosTipos.estado === 200, JSON.stringify(todosLosTipos));

  /* --- El latido (§4.25) --------------------------------------- */
  titulo('POST /api/latido');

  const verEquipo = async (id) => (await sql`
    select nombre, version, plataforma, salud,
           extract(epoch from (now() - visto_en)) as hace
      from dispositivo where id = ${id}`)[0];

  comprobar('sin token no late', (await llamar(latido, {})).estado === 401);
  comprobar('GET no sirve', (await llamar(latido, {}, { metodo: 'GET' })).estado === 405);

  /* El nombre lo pone una persona (§4.25). Se le pone uno a mano y se
     comprueba que ningún latido se lo lleve por delante — es la clase de
     cosa que se rompe sin que nadie la note hasta que el panel muestra
     "Windows · Chrome" donde decía "la caja de la barra". */
  await sql`update dispositivo set nombre = 'la caja de la barra' where id = ${equipoA}`;

  const late = await llamar(latido, {
    version: 'caja-doblecara-v63',
    plataforma: 'Windows',
    en: new Date().toISOString(),
    instalada: true,
    espacio: { usadoMB: 12, totalMB: 60000 },
    pendientes: 7,
    trabada: null,
    chequeos: { ok: 5, warn: 1, error: 0, problemas: [{ id: 'espacio', estado: 'warn', titulo: '¿Ventana de incógnito?' }] },
  }, { token: tokenA });

  comprobar('un latido entra', late.estado === 200 && late.cuerpo?.ok === true,
    JSON.stringify(late));

  const trasLatir = await verEquipo(equipoA);
  comprobar('deja visto_en recién puesto', Number(trasLatir.hace) < 5,
    `hace ${trasLatir.hace} s`);
  comprobar('guarda la salud tal como se armó',
    trasLatir.salud?.instalada === true
    && trasLatir.salud?.pendientes === 7
    && trasLatir.salud?.espacio?.totalMB === 60000
    && trasLatir.salud?.chequeos?.problemas?.[0]?.id === 'espacio',
    JSON.stringify(trasLatir.salud));
  comprobar('actualiza la versión que corre el equipo',
    trasLatir.version === 'caja-doblecara-v63', trasLatir.version);
  comprobar('NO pisa el nombre que puso una persona',
    trasLatir.nombre === 'la caja de la barra', trasLatir.nombre);

  /* Un equipo que todavía no pudo leer el nombre del caché manda null, y
     null no puede borrar lo que anotó el login: el panel mostraría la
     versión en blanco por un motivo que no tiene nada que ver con el
     equipo. */
  await llamar(latido, { version: null, plataforma: null, pendientes: 0 }, { token: tokenA });
  const trasNulos = await verEquipo(equipoA);
  comprobar('mandar null no borra la versión ni la plataforma',
    trasNulos.version === 'caja-doblecara-v63' && trasNulos.plataforma === 'Windows',
    `${trasNulos.version} / ${trasNulos.plataforma}`);

  /* La decisión que este bloque existe para probar: el jsonb lo arma el
     SERVIDOR. Que la columna sea jsonb es para que la forma cambie sin
     migración, no para que el cliente escriba lo que quiera adentro de
     la base. */
  await llamar(latido, {
    pendientes: 'un montón',
    trabada: 'x'.repeat(3000),
    espacio: 'no es un objeto',
    chequeos: { ok: 'muchos', problemas: new Array(500).fill({ id: 'y'.repeat(300), titulo: 'z'.repeat(900) }) },
    basura: 'w'.repeat(100000),
  }, { token: tokenA });

  const trasBasura = (await verEquipo(equipoA)).salud;
  comprobar('el servidor arma el jsonb: lo que no está en la lista no entra',
    trasBasura.basura === undefined
    && trasBasura.pendientes === 0
    && trasBasura.espacio === null
    && trasBasura.trabada.length === 500
    && trasBasura.chequeos.ok === 0
    && trasBasura.chequeos.problemas.length === 20
    && trasBasura.chequeos.problemas[0].id.length === 40,
    JSON.stringify(trasBasura).slice(0, 200));

  /* --- El historial y la cuenta (§4.21, §4.25) ----------------- */
  titulo('POST /api/historial + GET /api/cuenta');

  comprobar('la cuenta sin token da 401',
    (await llamar(cuenta, {}, { metodo: 'GET' })).estado === 401);

  /* El único endpoint con token que es GET, así que vale probar el otro
     lado: que por POST no conteste. Un endpoint que acepta cualquier
     verbo es uno que algún día va a recibir un cuerpo y hacer algo
     con él. */
  comprobar('y por POST da 405: este solo lee',
    (await llamar(cuenta, {}, { token: tokenA })).estado === 405);

  const bandaId = uuid();
  const productoId = uuid();
  const varianteId = uuid();
  const eventoViejo = uuid();
  const ventaVigente = uuid();
  const ventaAnulada = uuid();
  const ahora = new Date().toISOString();

  /* Un evento entero como lo manda js/historial.js: el turno, sus ventas
     con las líneas de cada una, su bitácora, y el catálogo aparte. Se
     arma una sola vez para poder mandarlo DOS veces y comprobar que la
     segunda no duplica nada. */
  const elHistorial = {
    catalogo: {
      bandas: [
        { id: bandaId, name: 'Banda de prueba', slug: 'banda-de-prueba', active: true, createdAt: ahora },
      ],
      productos: [
        { id: productoId, bandId: bandaId, name: 'Polera', slug: 'polera', basePrice: 12000, type: 'SHIRT', active: true, createdAt: ahora, updatedAt: ahora },
      ],
      variantes: [
        { id: varianteId, productId: productoId, size: 'M', stock: 5, priceOverride: null },
      ],
    },
    eventos: [{
      turno: {
        id: eventoViejo, title: 'Tocata de prueba',
        openedAt: ahora, closedAt: ahora,
        openingFloat: 50000, cardFeePct: 2.95,
        countedCash: 74000, difference: 0,
        bandOrder: [bandaId], openingStock: [], closingStock: [],
      },
      ventas: [
        {
          venta: { id: ventaVigente, total: 12000, payments: [{ method: 'CASH', amount: 12000 }], createdAt: ahora },
          items: [{
            id: uuid(), saleId: ventaVigente,
            productId: productoId, variantId: varianteId,
            productName: 'Polera', productType: 'SHIRT', variantDescription: 'M',
            bandName: 'Banda de prueba', bandId: bandaId,
            quantity: 1, unitPrice: 12000,
          }],
        },
        {
          // Anulada por ERROR: nunca ocurrió, así que no cuenta ni suma.
          venta: { id: ventaAnulada, total: 9000, payments: [{ method: 'CASH', amount: 9000 }], createdAt: ahora, voidedAt: ahora, voidReason: 'ERROR', refunds: [] },
          items: [],
        },
      ],
      movimientos: [{
        id: uuid(), tipo: 'STOCK', productName: 'Polera', bandName: 'Banda de prueba',
        talla: 'M', desde: '5', hasta: '4', motivo: 'faltó una', createdAt: ahora,
      }],
    }],
  };

  const subeHistorial = await llamar(historial, elHistorial, { token: tokenA });
  comprobar('el historial de un equipo entra',
    subeHistorial.estado === 200 && subeHistorial.cuerpo?.eventos === 1 && subeHistorial.cuerpo?.ventas === 2,
    JSON.stringify(subeHistorial));
  comprobar('y trae el catálogo, porque el sello no tenía ninguno',
    subeHistorial.cuerpo?.catalogo === 'importado', JSON.stringify(subeHistorial.cuerpo));

  const otraVezHistorial = await llamar(historial, elHistorial, { token: tokenA });
  comprobar('subirlo de nuevo no duplica nada: se puede reintentar sin miedo',
    otraVezHistorial.estado === 200 && otraVezHistorial.cuerpo?.eventos === 0 && otraVezHistorial.cuerpo?.ventas === 0,
    JSON.stringify(otraVezHistorial.cuerpo));
  comprobar('y el catálogo de la segunda vez se ignora',
    otraVezHistorial.cuerpo?.catalogo === 'ya-estaba',
    'lo decide el servidor, no la pantalla');

  const vista = await llamar(cuenta, {}, { metodo: 'GET', token: tokenA });
  comprobar('la cuenta contesta, con el nombre del sello',
    vista.estado === 200 && vista.cuerpo?.sello === 'Sello A de prueba',
    JSON.stringify(vista).slice(0, 200));

  /* DOS eventos y no uno: el que trajo el historial, y el que dejó el
     EVENTO_ABIERTO de más arriba. Desde la Fase 3 el servidor aplica el
     log, así que un evento que nació como operación también es un
     evento — que era exactamente lo que faltaba. */
  comprobar('y dice qué quedó guardado del otro lado',
    vista.cuerpo?.guardado?.eventos === 2
    && vista.cuerpo?.guardado?.ventas === 2
    && vista.cuerpo?.guardado?.bandas === 1
    && vista.cuerpo?.guardado?.productos === 1
    && vista.cuerpo?.guardado?.movimientos === 1,
    JSON.stringify(vista.cuerpo?.guardado));

  /* El contador sigue estando aunque desde la Fase 3 los eventos se
     apliquen: es lo que distingue "no subió nada" de "subió y todavía no
     hay ningún evento que mostrar". */
  comprobar('cuenta las operaciones recibidas y cuándo llegó la última',
    vista.cuerpo?.guardado?.operaciones > 0 && Boolean(vista.cuerpo?.guardado?.ultimaOperacion),
    JSON.stringify(vista.cuerpo?.guardado));

  const [elEvento] = vista.cuerpo?.eventos ?? [];
  comprobar('el evento trae lo vendido, sin contar la venta anulada',
    elEvento?.ventas === 1 && elEvento?.vendido === 12000,
    JSON.stringify(elEvento));

  const equipoEnLaLista = (vista.cuerpo?.equipos ?? []).find((e) => e.id === equipoA);
  comprobar('el equipo aparece con el nombre que le puso una persona',
    equipoEnLaLista?.nombre === 'la caja de la barra', JSON.stringify(equipoEnLaLista));
  comprobar('y con lo que reportó su último latido',
    equipoEnLaLista?.salud?.pendientes === 0 && equipoEnLaLista?.version === 'caja-doblecara-v63',
    JSON.stringify(equipoEnLaLista?.salud));

  /* La llave de otro equipo no es asunto de nadie. Se busca la huella en
     el JSON ENTERO y no en un campo llamado token_hash: lo que hay que
     impedir no es ese nombre, es que la llave salga por acá con
     cualquier nombre. */
  const [{ huella }] = await sql`
    select token_hash as huella from dispositivo where id = ${equipoA}`;
  comprobar('la respuesta no lleva la huella de ningún token',
    !JSON.stringify(vista.cuerpo).includes(huella));

  const vistaB = await llamar(cuenta, {}, { metodo: 'GET', token: tokenB });
  comprobar('un sello no ve los equipos del otro',
    (vistaB.cuerpo?.equipos ?? []).every((e) => e.id !== equipoA),
    JSON.stringify(vistaB.cuerpo?.equipos));
  comprobar('ni sus eventos ni su catálogo',
    (vistaB.cuerpo?.eventos ?? []).length === 0
    && vistaB.cuerpo?.guardado?.productos === 0
    && vistaB.cuerpo?.guardado?.eventos === 0,
    JSON.stringify(vistaB.cuerpo?.guardado));

  /* --- El operador (§4.12) ------------------------------------- */
  titulo('El operador: POST /api/operador-sesion + GET /api/operador-sellos');

  const CLAVE_OP = 'clave-de-prueba-' + randomBytes(6).toString('hex');
  const [elOperador] = await sql`
    insert into operador (nombre, usuario, clave_hash)
    values ('Operador de prueba', ${PREFIJO + 'op'}, ${await hashear(CLAVE_OP)})
    returning id`;

  const ipOp = ipNueva();

  /* Cuántos equipos hay ANTES de que el operador entre. Es la unica
     forma honesta de comprobar que su login no registra ninguno: contar
     despues y comparar contra el esquema no prueba nada. */
  const contarEquipos = async () =>
    (await sql`select count(*)::int as n from dispositivo`)[0].n;
  const equiposAntes = await contarEquipos();

  comprobar('con la clave mal, no entra',
    (await llamar(operadorSesion, { usuario: PREFIJO + 'op', clave: 'no-es' }, { ip: ipOp })).estado === 401);

  const entraOp = await llamar(
    operadorSesion, { usuario: PREFIJO + 'op', clave: CLAVE_OP }, { ip: ipOp });
  const tokenOp = entraOp.cuerpo?.token;

  comprobar('con la clave bien, entra y trae token',
    entraOp.estado === 200 && typeof tokenOp === 'string' && tokenOp.length > 20,
    JSON.stringify(entraOp).slice(0, 160));

  /* Lo que distingue esta sesión de la de una caja. Una caja no vence
     nunca porque un evento va de 21:00 a 03:00; esto se abre en un
     teléfono y del otro lado están las ventas de todos los sellos. */
  comprobar('y la sesión vence, al revés que la de una caja',
    Boolean(entraOp.cuerpo?.vence)
    && new Date(entraOp.cuerpo.vence).getTime() > Date.now(),
    String(entraOp.cuerpo?.vence));

  /* Lo que este rol vino a resolver: con la identidad de una caja,
     entrar desde el teléfono registraría ese teléfono como un equipo más
     del sello — un notebook fantasma en la lista que existe justamente
     para contar notebooks. Dos logins de operador, cero equipos nuevos. */
  comprobar('el operador NO registra ningún equipo al entrar',
    (await contarEquipos()) === equiposAntes,
    `antes ${equiposAntes}, ahora ${await contarEquipos()}`);

  /* La portada. */
  comprobar('la lista de sellos sin token da 401',
    (await llamar(operadorSellos, {}, { metodo: 'GET' })).estado === 401);

  /* La comprobación que sostiene la separación de roles: el token de una
     caja no sirve acá. No es "no tenés permiso para este sello": es que
     este endpoint no habla ese idioma, porque busca en otra tabla. */
  comprobar('y con un token de CAJA también: son dos tablas distintas',
    (await llamar(operadorSellos, {}, { metodo: 'GET', token: tokenA })).estado === 401);

  comprobar('por POST da 405: la portada solo lee',
    (await llamar(operadorSellos, {}, { token: tokenOp })).estado === 405);

  const laLista = await llamar(operadorSellos, {}, { metodo: 'GET', token: tokenOp });
  const filaA = (laLista.cuerpo?.sellos ?? []).find((x) => x.id === selloA.id);

  comprobar('el operador ve la lista, con los DOS sellos',
    laLista.estado === 200
    && Boolean(filaA)
    && (laLista.cuerpo.sellos ?? []).some((x) => x.id === selloB.id),
    JSON.stringify(laLista.cuerpo?.sellos?.map((x) => x.nombre)));

  comprobar('y cada fila trae sus equipos, sus operaciones y su último evento',
    filaA?.equipos?.total >= 1
    && filaA?.operaciones?.total > 0
    && filaA?.eventos?.total >= 1
    && Boolean(filaA?.eventos?.ultimo?.titulo),
    JSON.stringify(filaA));

  /* La portada NO es una visita: son nombres y números, y anotar quince
     filas por pantallazo arruinaría la única pregunta que el registro
     tiene que contestar. */
  comprobar('mirar la portada no cuenta como entrar a ningún sello',
    (await sql`select count(*)::int as n from acceso_operador where sello_id = ${selloA.id}`)[0].n === 0);

  /* --- El operador mirando un sello ajeno ---------------------- */
  titulo('GET /api/cuenta?sello= — la excepción al §4.11');

  const comoOp = await llamar(cuenta, {}, { metodo: 'GET', token: tokenOp, query: { sello: selloA.id } });

  comprobar('el operador lee el estado de un sello ajeno',
    comoOp.estado === 200 && comoOp.cuerpo?.sello === 'Sello A de prueba',
    JSON.stringify(comoOp).slice(0, 160));

  comprobar('y la respuesta dice que fue mirada por un operador',
    comoOp.cuerpo?.comoOperador?.id === elOperador.id,
    JSON.stringify(comoOp.cuerpo?.comoOperador));

  comprobar('lo que contesta es lo MISMO que ve la caja: un solo endpoint',
    JSON.stringify(comoOp.cuerpo?.guardado) === JSON.stringify(vista.cuerpo?.guardado),
    'si divergieran, la pantalla del operador y la de la caja dirían cosas distintas');

  comprobar('la visita quedó registrada (§4.12)',
    (await sql`select count(*)::int as n from acceso_operador where sello_id = ${selloA.id}`)[0].n === 1);

  /* La coalescencia: un panel abierto se refresca solo, y sin ventana el
     registro serían sesenta filas idénticas por media hora de mirada. */
  await llamar(cuenta, {}, { metodo: 'GET', token: tokenOp, query: { sello: selloA.id } });
  await llamar(cuenta, {}, { metodo: 'GET', token: tokenOp, query: { sello: selloA.id } });
  comprobar('refrescar no multiplica el registro: una fila por VISITA',
    (await sql`select count(*)::int as n from acceso_operador where sello_id = ${selloA.id}`)[0].n === 1,
    'con una fila por petición, el registro sería ilegible justo cuando haga falta');

  comprobar('un sello inventado es 404 y no una pantalla de ceros',
    (await llamar(cuenta, {}, { metodo: 'GET', token: tokenOp, query: { sello: uuid() } })).estado === 404);

  comprobar('un sello que no es un UUID es 400',
    (await llamar(cuenta, {}, { metodo: 'GET', token: tokenOp, query: { sello: 'el-de-al-lado' } })).estado === 400);

  /* Y la mitad que sostiene el §4.11 entero: la excepción es del
     operador y de nadie más. */
  comprobar('una CAJA no puede nombrar un sello, ni siquiera el suyo',
    (await llamar(cuenta, {}, { metodo: 'GET', token: tokenA, query: { sello: selloA.id } })).estado === 403,
    'aceptarlo "porque igual coincide" dejaría escrita la forma de la escalada');

  comprobar('ni el ajeno, obviamente',
    (await llamar(cuenta, {}, { metodo: 'GET', token: tokenA, query: { sello: selloB.id } })).estado === 403);

  /* --- Lo único que el operador ESCRIBE (§4.8, §4.25) ---------- */
  titulo('POST /api/operador-equipo — el nombre y la baja de un equipo');

  const accesos = async (accion) => (await sql`
    select count(*)::int as n from acceso_operador
     where operador_id = ${elOperador.id} and accion = ${accion}`)[0].n;

  const comoEsta = async () => (await sql`
    select nombre, revocado from dispositivo where id = ${equipoA}`)[0];

  const antesDeTodo = await comoEsta();

  comprobar('sin token no se toca nada',
    (await llamar(operadorEquipo, { id: equipoA, nombre: 'x' })).estado === 401);

  /* La mitad que sostiene la decisión: escribir equipos es del operador
     y de nadie más. La app de la caja no puede tocar ningún equipo, ni
     el propio. */
  comprobar('y con un token de CAJA tampoco, ni sobre su propio equipo',
    (await llamar(operadorEquipo, { id: equipoA, nombre: 'x' }, { token: tokenA })).estado === 401);

  comprobar('por GET da 405: esto escribe',
    (await llamar(operadorEquipo, {}, { metodo: 'GET', token: tokenOp })).estado === 405);

  comprobar('un id que no es UUID es 400',
    (await llamar(operadorEquipo, { id: 'el-de-la-barra', nombre: 'x' }, { token: tokenOp })).estado === 400);

  comprobar('un equipo inventado es 404',
    (await llamar(operadorEquipo, { id: uuid(), nombre: 'x' }, { token: tokenOp })).estado === 404);

  comprobar('sin nombre ni revocado es 400: no hay nada que cambiar',
    (await llamar(operadorEquipo, { id: equipoA }, { token: tokenOp })).estado === 400);

  comprobar('revocado tiene que ser true o false, no un texto',
    (await llamar(operadorEquipo, { id: equipoA, revocado: 'si' }, { token: tokenOp })).estado === 400);

  /* --- El nombre --- */
  const nombresAntes = await accesos('NOMBRE');

  const puso = await llamar(
    operadorEquipo, { id: equipoA, nombre: '  Notebook de la barra  ' }, { token: tokenOp });

  comprobar('le pone nombre, sin los espacios de los costados',
    puso.estado === 200 && puso.cuerpo?.equipo?.nombre === 'Notebook de la barra',
    JSON.stringify(puso.cuerpo?.equipo?.nombre));

  const [ultimoNombre] = await sql`
    select detalle, dispositivo_id from acceso_operador
     where accion = 'NOMBRE' order by id desc limit 1`;

  comprobar('y queda anotado, con el equipo y con el nombre que quedó (§4.12)',
    (await accesos('NOMBRE')) === nombresAntes + 1
    && ultimoNombre?.detalle === 'Notebook de la barra'
    && ultimoNombre?.dispositivo_id === equipoA,
    JSON.stringify(ultimoNombre));

  const repite = await llamar(
    operadorEquipo, { id: equipoA, nombre: 'Notebook de la barra' }, { token: tokenOp });

  comprobar('mandar el mismo nombre no anota nada: un cambio que no cambia no es un hecho',
    repite.estado === 200
    && repite.cuerpo?.cambios?.length === 0
    && (await accesos('NOMBRE')) === nombresAntes + 1,
    JSON.stringify(repite.cuerpo?.cambios));

  const recortado = await llamar(
    operadorEquipo, { id: equipoA, nombre: 'x'.repeat(200) }, { token: tokenOp });

  comprobar('un nombre larguísimo se recorta en vez de rechazarse',
    recortado.cuerpo?.equipo?.nombre?.length === 60,
    String(recortado.cuerpo?.equipo?.nombre?.length));

  const enBlanco = await llamar(operadorEquipo, { id: equipoA, nombre: '   ' }, { token: tokenOp });

  comprobar('un nombre en blanco lo BORRA: vuelve al autodescriptivo del login',
    enBlanco.cuerpo?.equipo?.nombre === null,
    JSON.stringify(enBlanco.cuerpo?.equipo?.nombre));

  /* --- La baja (§4.8) --- */
  const baja = await llamar(operadorEquipo, { id: equipoA, revocado: true }, { token: tokenOp });

  comprobar('lo da de baja',
    baja.estado === 200 && baja.cuerpo?.equipo?.revocado === true
    && (await comoEsta()).revocado === true);

  comprobar('y el token de ese equipo deja de servir en el acto',
    (await llamar(cuenta, {}, { metodo: 'GET', token: tokenA })).estado === 401,
    'es lo único que revocar tiene que lograr');

  const [ultimaBaja] = await sql`
    select accion, dispositivo_id from acceso_operador order by id desc limit 1`;

  comprobar('la baja queda anotada, y dice de qué equipo',
    ultimaBaja?.accion === 'BAJA' && ultimaBaja?.dispositivo_id === equipoA,
    JSON.stringify(ultimaBaja));

  const alta = await llamar(operadorEquipo, { id: equipoA, revocado: false }, { token: tokenOp });

  comprobar('devolverle el acceso lo revive, y el token vuelve a servir',
    alta.cuerpo?.equipo?.revocado === false
    && (await llamar(cuenta, {}, { metodo: 'GET', token: tokenA })).estado === 200);

  comprobar('baja y alta son DOS filas: las acciones no se juntan como las visitas',
    (await accesos('BAJA')) === 1 && (await accesos('ALTA')) === 1,
    'esconder la segunda dentro de la ventana de la primera sería perder el dato');

  /* La prueba del filtro 'accion = VISITA' de cuenta.mjs. Se envejecen
     las visitas para que la próxima tenga que anotarse; si el not
     exists mirara la tabla entera, la acción recién escrita —que es de
     hace un segundo— la taparía. */
  await sql`update acceso_operador set entrado_en = now() - interval '2 hours'
             where accion = 'VISITA'`;
  const visitasAntes = await accesos('VISITA');
  await llamar(cuenta, {}, { metodo: 'GET', token: tokenOp, query: { sello: selloA.id } });

  comprobar('una acción reciente no tapa la próxima visita',
    (await accesos('VISITA')) === visitasAntes + 1,
    'el registro perdería la mitad más inocente por haber anotado bien la más grave');

  // Se deja el equipo como estaba: lo que sigue lo usa.
  await sql`update dispositivo
               set nombre = ${antesDeTodo.nombre}, revocado = ${antesDeTodo.revocado}
             where id = ${equipoA}`;

  /* Una sesión vencida no entra. Se la vence a mano en vez de esperar
     treinta días, que es la única forma de probar esto en un test. */
  await sql`update sesion_operador set vence_en = now() - interval '1 day'
             where operador_id = ${elOperador.id}`;
  comprobar('una sesión de operador vencida ya no sirve',
    (await llamar(operadorSellos, {}, { metodo: 'GET', token: tokenOp })).estado === 401);

  /* Y un operador desactivado tampoco, aunque su sesión esté vigente.
     Es el mismo mecanismo que apaga todos los equipos de un sello
     desactivado: el join se cae y no hay que acordarse de nada. */
  await sql`update sesion_operador set vence_en = now() + interval '1 day'
             where operador_id = ${elOperador.id}`;
  await sql`update operador set activo = false where id = ${elOperador.id}`;
  comprobar('desactivar al operador apaga sus sesiones de una',
    (await llamar(operadorSellos, {}, { metodo: 'GET', token: tokenOp })).estado === 401);
  await sql`update operador set activo = true where id = ${elOperador.id}`;

  /* --- El log se convierte en estado (Fase 3) ------------------- */
  titulo('El servidor aplica el log (Fase 3)');

  const stockDe = async (id) => (await sql`
    select stock from variante where id = ${id}`)[0]?.stock;

  comprobar('la importación dejó el stock donde decía el catálogo',
    (await stockDe(varianteId)) === 5, `hay ${await stockDe(varianteId)}`);

  const eventoVivo = uuid();
  const ventaNueva = uuid();

  /* Una venta como la manda js/operaciones.js: la venta y sus líneas
     juntas, con el shiftId afuera. El evento todavía NO existe del otro
     lado: su EVENTO_ABIERTO se manda más abajo, a propósito. */
  const laVenta = {
    id: uuid(), tipo: 'VENTA', shiftId: eventoVivo, createdAt: new Date().toISOString(),
    payload: {
      venta: {
        id: ventaNueva, shiftId: eventoVivo, total: 24000,
        payments: [{ method: 'CARD', amount: 24000 }], createdAt: new Date().toISOString(),
      },
      items: [{
        id: uuid(), saleId: ventaNueva, productId: productoId, variantId: varianteId,
        productName: 'Polera', productType: 'SHIRT', variantDescription: 'M',
        bandName: 'Banda de prueba', bandId: bandaId, quantity: 2, unitPrice: 12000,
      }],
    },
  };

  const aplicoVenta = await llamar(operaciones, { operaciones: [laVenta] }, { token: tokenA });
  comprobar('subir una venta ahora la MATERIALIZA, no solo la archiva',
    aplicoVenta.cuerpo?.aplicadas > 0
    && (await sql`select id from venta where id = ${ventaNueva}`).length === 1,
    JSON.stringify(aplicoVenta.cuerpo));

  comprobar('y el evento existe aunque su apertura todavía no haya llegado',
    (await sql`select id from evento where id = ${eventoVivo}`).length === 1,
    'sin esa fila vacía la foreign key tiraría abajo la transacción y trabaría la cola');

  comprobar('el stock baja por el DELTA de la venta (§4.2)',
    (await stockDe(varianteId)) === 3, `hay ${await stockDe(varianteId)}`);

  /* La mitad de la idempotencia que da la base: la operación ya está,
     así que ni siquiera se vuelve a mirar. */
  const deNuevo = await llamar(operaciones, { operaciones: [laVenta] }, { token: tokenA });
  comprobar('la misma venta otra vez no entra dos veces',
    deNuevo.cuerpo?.nuevas === 0 && (await stockDe(varianteId)) === 3,
    `hay ${await stockDe(varianteId)}`);

  /* Y la mitad que importa de verdad: que APLICARLA dos veces tampoco
     descuente dos veces. Se fuerza borrando la marca, que es lo que
     pasaría si alguna vez hubiera que redrenar la cola a mano. El stock
     es lo único de todo el aplicador que no es idempotente por su
     forma, porque es un delta. */
  await sql`update operacion set aplicada_en = null where id = ${laVenta.id}`;
  await llamar(operaciones, { operaciones: [] }, { token: tokenA });
  comprobar('aplicar la misma venta DE NUEVO no vuelve a descontar',
    (await stockDe(varianteId)) === 3, `hay ${await stockDe(varianteId)}`);

  /* Un lote vacío destraba la cola sin necesidad de vender nada. */
  comprobar('un lote vacío sirve para drenar lo pendiente',
    (await sql`select count(*)::int as n from operacion
                where sello_id = ${selloA.id} and aplicada_en is null`)[0].n === 0);

  /* --- Anular --- */
  const laAnulacion = {
    id: uuid(), tipo: 'ANULACION', shiftId: eventoVivo, createdAt: new Date().toISOString(),
    payload: {
      saleId: ventaNueva, voidedAt: new Date().toISOString(), voidReason: 'REFUND',
      refunds: [{ method: 'CASH', amount: 24000 }],
    },
  };

  await llamar(operaciones, { operaciones: [laAnulacion] }, { token: tokenA });
  const [anulada] = await sql`
    select anulada_en, motivo_anulacion from venta where id = ${ventaNueva}`;

  comprobar('la anulación marca la venta y devuelve el stock',
    Boolean(anulada?.anulada_en) && anulada?.motivo_anulacion === 'REFUND'
    && (await stockDe(varianteId)) === 5,
    `stock ${await stockDe(varianteId)}, ${JSON.stringify(anulada)}`);

  await sql`update operacion set aplicada_en = null where id = ${laAnulacion.id}`;
  await llamar(operaciones, { operaciones: [] }, { token: tokenA });
  comprobar('y aplicarla de nuevo no devuelve el stock dos veces',
    (await stockDe(varianteId)) === 5, `hay ${await stockDe(varianteId)}`);

  /* --- La vida del evento, aplicada --- */
  const mandar = (tipo, payload) => llamar(operaciones, {
    operaciones: [{ id: uuid(), tipo, shiftId: eventoVivo, payload, createdAt: new Date().toISOString() }],
  }, { token: tokenA });

  await mandar('EVENTO_ABIERTO', {
    turno: {
      id: eventoVivo, title: 'Tocata en curso', openedAt: new Date().toISOString(),
      openingFloat: 30000, cardFeePct: 2.95, bandOrder: [bandaId], openingStock: [],
    },
  });

  const [vivo] = await sql`
    select titulo, efectivo_inicial, cerrado_en from evento where id = ${eventoVivo}`;
  comprobar('la apertura COMPLETA el evento que la venta había creado vacío',
    vivo?.titulo === 'Tocata en curso' && vivo?.efectivo_inicial === 30000
    && vivo?.cerrado_en === null,
    JSON.stringify(vivo));

  await mandar('EVENTO_CERRADO', {
    closedAt: new Date().toISOString(), countedCash: 54000, difference: 0,
    closingStock: [], cardFeePct: 2.95,
  });

  const [cerrado] = await sql`
    select cerrado_en, efectivo_contado, diferencia from evento where id = ${eventoVivo}`;
  comprobar('el cierre escribe el conteo y la diferencia',
    Boolean(cerrado?.cerrado_en) && cerrado?.efectivo_contado === 54000
    && cerrado?.diferencia === 0,
    JSON.stringify(cerrado));

  /* Y lo que el cierre manda ADEMÁS del acta: el ajuste del conteo, como
     delta. Durante mucho tiempo no viajaba, y la tabla 'variante' del
     servidor se quedaba en lo esperado para siempre — la diferencia de
     cada talla no se corregía nunca y cada evento la acumulaba (§10,
     pregunta 10). El cliente lo arma en turnos.cerrarTurno: una
     operación VARIANTES por producto, con 'contado − esperado' de las
     tallas que no cuadraron. Las que cuadran no mandan nada. */
  await mandar('VARIANTES', {
    productId: productoId, altas: [], deltas: [{ id: varianteId, delta: -1 }],
  });
  comprobar('el ajuste del conteo mueve el stock del servidor',
    (await stockDe(varianteId)) === 4, `hay ${await stockDe(varianteId)}`);

  await mandar('EVENTO_REABIERTO', { reabiertoEn: new Date().toISOString() });

  const [reabierto] = await sql`
    select cerrado_en, efectivo_contado, comision_pct from evento where id = ${eventoVivo}`;
  comprobar('reabrir descarta el CONTEO y no la comisión',
    reabierto?.cerrado_en === null && reabierto?.efectivo_contado === null
    && Number(reabierto?.comision_pct) === 2.95,
    'lo que se descarta es lo que se contó, y la comisión no se contó');

  await mandar('EVENTO_COMISION', { cardFeePct: 3.5, corregidoEn: new Date().toISOString() });
  comprobar('corregir la comisión la cambia y no toca nada más',
    Number((await sql`select comision_pct from evento where id = ${eventoVivo}`)[0]?.comision_pct) === 3.5);

  /* Lo que hizo falta todo esto: que una noche que está pasando AHORA se
     vea del otro lado. Antes el evento en curso no existía en la lista
     —solo se podía deducir del contador de operaciones— y quien vendía
     concluía, razonablemente, que no había subido nada. */
  const vistaViva = await llamar(cuenta, {}, { metodo: 'GET', token: tokenA });
  comprobar('un evento EN CURSO ya aparece en la lista de la cuenta',
    (vistaViva.cuerpo?.eventos ?? []).some((e) => e.id === eventoVivo && e.titulo === 'Tocata en curso'),
    JSON.stringify(vistaViva.cuerpo?.eventos?.map((e) => e.titulo)));

  /* Ninguna se queda trabada: ni las de payload mínimo de más arriba, ni
     las de un tipo que el aplicador no sabe materializar. Una sola
     operación atascada frenaría a todas las que vienen detrás, porque se
     aplican en orden de seq. */
  const [{ trabadas }] = await sql`
    select count(*)::int as trabadas from operacion
     where sello_id = ${selloA.id} and aplicada_en is null`;
  comprobar('no queda NINGUNA operación sin aplicar', trabadas === 0, `quedan ${trabadas}`);

  /* --- El catálogo sube (Fase 3b) ------------------------------ */
  titulo('El catálogo sube (Fase 3b)');

  /* Sin shiftId: el catálogo es del sello, no de una tocata. */
  const catalogar = (tipo, payload) => llamar(operaciones, {
    operaciones: [{ id: uuid(), tipo, payload, createdAt: new Date().toISOString() }],
  }, { token: tokenA });

  const bandaNueva = uuid();
  const productoNuevo = uuid();
  const varianteM = uuid();
  const varianteL = uuid();

  await catalogar('BANDA', {
    banda: { id: bandaNueva, name: 'Zarpa', slug: 'zarpa', active: true, createdAt: new Date().toISOString() },
  });
  const [zarpa] = await sql`select nombre, slug, activa from banda where id = ${bandaNueva}`;
  comprobar('una banda cargada en el equipo llega al servidor',
    zarpa?.nombre === 'Zarpa' && zarpa?.slug === 'zarpa' && zarpa?.activa === true,
    JSON.stringify(zarpa));

  await catalogar('BANDA', {
    banda: { id: bandaNueva, name: 'Zarpa Vieja', slug: 'zarpa-vieja', active: true },
  });
  comprobar('renombrarla pisa el nombre y NO la fecha de creación',
    (await sql`select nombre from banda where id = ${bandaNueva}`)[0]?.nombre === 'Zarpa Vieja'
    && (await sql`select creada_en from banda where id = ${bandaNueva}`)[0]?.creada_en !== null);

  await catalogar('BANDA', { banda: { id: bandaNueva, name: 'Zarpa Vieja', active: false } });
  comprobar('archivarla es un campo más de la misma fila',
    (await sql`select activa from banda where id = ${bandaNueva}`)[0]?.activa === false);

  /* El producto llega ANTES que su banda a propósito: se manda con una
     banda que el servidor no conoce, para probar el esqueleto. Sin él, la
     foreign key tiraría abajo la transacción y trabaría la cola entera. */
  const bandaHuerfana = uuid();
  await catalogar('PRODUCTO', {
    producto: {
      id: productoNuevo, bandId: bandaHuerfana, name: 'Polera negra', slug: 'polera-negra',
      basePrice: 15000, type: 'POLERA', active: true, createdAt: new Date().toISOString(),
    },
  });
  const [prod] = await sql`
    select nombre, precio_base, tipo, activo, banda_id from producto where id = ${productoNuevo}`;
  comprobar('un producto cuya banda todavía no llegó no traba la cola',
    prod?.nombre === 'Polera negra' && prod?.precio_base === 15000 && prod?.tipo === 'POLERA'
    && prod?.banda_id === bandaHuerfana
    && (await sql`select id from banda where id = ${bandaHuerfana}`).length === 1,
    JSON.stringify(prod));

  await catalogar('VARIANTES', {
    productId: productoNuevo,
    altas: [{ id: varianteM, talla: 'M', stock: 10 }, { id: varianteL, talla: 'L', stock: 4 }],
    deltas: [], bajas: [],
  });
  comprobar('las tallas nuevas entran con su stock entero',
    (await stockDe(varianteM)) === 10 && (await stockDe(varianteL)) === 4,
    `M ${await stockDe(varianteM)}, L ${await stockDe(varianteL)}`);

  /* Lo que hace que esto sean operaciones y no filas (§4.2): el cambio
     de stock viaja como diferencia, así que se SUMA a lo que haya. */
  await catalogar('VARIANTES', {
    productId: productoNuevo, altas: [], bajas: [],
    deltas: [{ id: varianteM, delta: 2 }],
  });
  comprobar('un cambio de stock se SUMA, no pisa (§4.2)',
    (await stockDe(varianteM)) === 12, `hay ${await stockDe(varianteM)}`);

  /* Y la prueba que importa de verdad: una venta entremedio no se pierde.
     Con valores absolutos, la edición del catálogo pisaría el descuento
     de la venta y desaparecerían dos poleras vendidas. */
  const ventaEntremedio = uuid();
  await llamar(operaciones, { operaciones: [{
    id: uuid(), tipo: 'VENTA', shiftId: eventoVivo, createdAt: new Date().toISOString(),
    payload: {
      venta: { id: ventaEntremedio, shiftId: eventoVivo, total: 30000, payments: [], createdAt: new Date().toISOString() },
      items: [{ id: uuid(), saleId: ventaEntremedio, productId: productoNuevo, variantId: varianteM,
                productName: 'Polera negra', quantity: 2, unitPrice: 15000 }],
    },
  }] }, { token: tokenA });
  await catalogar('VARIANTES', {
    productId: productoNuevo, altas: [], bajas: [],
    deltas: [{ id: varianteM, delta: 3 }],
  });
  comprobar('una venta y una edición de stock se componen sin pisarse',
    (await stockDe(varianteM)) === 13, `12 − 2 + 3 = 13, hay ${await stockDe(varianteM)}`);

  /* Vaciar una talla en la grilla ya no la borra de ningún lado: llega
     como un delta hacia cero (Fase 4a, §11.3.c). Que la fila sobreviva
     es lo que hace que el otro equipo pueda distinguir "se vació" de
     "nunca la tuve" y no la resucite en la próxima bajada. */
  await catalogar('VARIANTES', {
    productId: productoNuevo, altas: [],
    deltas: [{ id: varianteL, delta: -4 }],
  });
  comprobar('vaciar una talla la deja en CERO, no la borra',
    (await stockDe(varianteL)) === 0,
    `hay ${await stockDe(varianteL)}`);

  /* Y una caja que todavía no se actualizó sigue mandando 'bajas'. Los
     notebooks se actualizan a mano, así que van a llegar por semanas: se
     ignoran, y sobre todo NO se rechazan. Un rechazo trabaría la cola de
     ese equipo para siempre, porque las operaciones se aplican en orden
     (§5.1). */
  await catalogar('VARIANTES', {
    productId: productoNuevo, altas: [], deltas: [], bajas: [varianteM],
  });
  comprobar('una baja de una caja vieja se ignora, no borra nada',
    (await stockDe(varianteM)) === 13,
    `hay ${await stockDe(varianteM)}`);

  comprobar('y las ventas de esas tallas siguen enteras',
    (await sql`select id from venta where id = ${ventaEntremedio}`).length === 1);

  const [{ pendientes3b }] = await sql`
    select count(*)::int as "pendientes3b" from operacion
     where sello_id = ${selloA.id} and aplicada_en is null`;
  comprobar('ninguna operación de catálogo se queda pendiente', pendientes3b === 0,
    `quedan ${pendientes3b}`);


  /* --- El catálogo baja (Fase 3b) ------------------------------ */
  titulo('El catálogo baja (Fase 3b)');

  const pedirCatalogo = (token) => llamar(catalogoApi, null, { metodo: 'GET', token });

  const bajado = await pedirCatalogo(tokenA);
  const bandasBajadas    = new Map((bajado.cuerpo?.bandas    ?? []).map((b) => [b.id, b]));
  const productosBajados = new Map((bajado.cuerpo?.productos ?? []).map((p) => [p.id, p]));
  const variantesBajadas = new Map((bajado.cuerpo?.variantes ?? []).map((v) => [v.id, v]));

  comprobar('un equipo pide el catálogo del sello y lo recibe',
    bajado.estado === 200 && bandasBajadas.has(bandaId) && productosBajados.has(productoId),
    JSON.stringify(bajado.cuerpo).slice(0, 160));

  /* Los nombres que llegan son los del CLIENTE, no los de la base. La
     traducción va en el borde, igual que en la importación pero al
     revés: lo que llega a la app tiene la forma que la app guarda. */
  const poleraBajada = productosBajados.get(productoId);
  comprobar('viene con los nombres del modelo del cliente, no los de la base',
    poleraBajada?.name === 'Polera' && poleraBajada?.basePrice === 12000
    && poleraBajada?.bandId === bandaId && poleraBajada?.active === true,
    JSON.stringify(poleraBajada));

  comprobar('el stock de cada talla es el que quedó después de aplicar el log',
    variantesBajadas.get(varianteId)?.stock === (await stockDe(varianteId)),
    `${variantesBajadas.get(varianteId)?.stock} vs ${await stockDe(varianteId)}`);

  comprobar('la variante trae su talla y su producto',
    variantesBajadas.get(varianteId)?.size === 'M'
    && variantesBajadas.get(varianteId)?.productId === productoId,
    JSON.stringify(variantesBajadas.get(varianteId)));

  /* Archivar no es borrar: la banda archivada baja igual, con su campo
     en false. Es lo que hace que archivar en un equipo se propague al
     otro sin necesidad de ninguna lápida. */
  comprobar('una banda archivada baja con active en false',
    bandasBajadas.get(bandaNueva)?.active === false,
    JSON.stringify(bandasBajadas.get(bandaNueva)));

  /* Los esqueletos. 'bandaHuerfana' la creó aplicar.mjs con el nombre
     vacío para que la foreign key no trabara la cola; mandarla pintaría
     una banda sin nombre del otro lado. Y su producto tampoco baja: sin
     su banda, ninguna pantalla lo mostraría. */
  comprobar('una banda esqueleto no baja',
    !bandasBajadas.has(bandaHuerfana),
    `${bandasBajadas.size} banda(s): ${[...bandasBajadas.values()].map((b) => b.name).join(', ')}`);

  comprobar('ni el producto que cuelga de ella',
    !productosBajados.has(productoNuevo));

  comprobar('ni las tallas de ese producto',
    !variantesBajadas.has(varianteM),
    'un árbol incompleto no baja: baja entero o no baja');

  /* Y lo de siempre, que acá pesa más que en otros endpoints: esta
     respuesta es el inventario completo de un sello. */
  const ajeno = await pedirCatalogo(tokenB);
  comprobar('el catálogo de un sello no se ve desde otro (§4.11)',
    ajeno.estado === 200
    && !(ajeno.cuerpo?.bandas ?? []).some((b) => b.id === bandaId)
    && !(ajeno.cuerpo?.productos ?? []).some((p) => p.id === productoId),
    JSON.stringify(ajeno.cuerpo).slice(0, 120));

  const sinLlave = await llamar(catalogoApi, null, { metodo: 'GET' });
  comprobar('sin token no se da el catálogo', sinLlave.estado === 401);

  const porPost = await llamar(catalogoApi, {}, { token: tokenA });
  comprobar('y solo contesta GET, como /api/cuenta', porPost.estado === 405);


  /* --- Los eventos bajan (Fase 3c) ----------------------------- */
  titulo('Los eventos bajan (Fase 3c)');

  const pedirEvento = (token) => llamar(eventosApi, null, { metodo: 'GET', token });
  const mandarA = (tipo, shiftId, payload) => llamar(operaciones, {
    operaciones: [{ id: uuid(), tipo, shiftId, payload, createdAt: new Date().toISOString() }],
  }, { token: tokenA });

  /* Un ESQUELETO: la fila que aplicar.mjs crea cuando una venta llega
     antes que la apertura de su evento. Tiene 'cerrado_en' en null igual
     que un evento abierto, así que sin el filtro de 'abierto_en' pasaría
     por uno — y este equipo se uniría a un evento que no existe. */
  const esqueleto = uuid();
  const ventaHuerfana = uuid();
  await mandarA('VENTA', esqueleto, {
    venta: { id: ventaHuerfana, shiftId: esqueleto, total: 1000, payments: [], createdAt: new Date().toISOString() },
    items: [],
  });

  /* 'eventoVivo' quedó abierto —lo reabrió la prueba de más arriba—,
     así que la respuesta correcta es ESE y no el esqueleto que acaba de
     nacer, que además, por tener 'abierto_en' en null, sería el primero
     en un 'order by ... desc'. */
  const conEsqueleto = await pedirEvento(tokenA);
  comprobar('un esqueleto no se confunde con un evento abierto',
    conEsqueleto.estado === 200 && conEsqueleto.cuerpo?.evento?.id === eventoVivo,
    JSON.stringify(conEsqueleto.cuerpo?.evento?.id));

  // Se cierra para dejar el terreno limpio: lo que sigue es otro evento.
  await mandarA('EVENTO_CERRADO', eventoVivo, {
    closedAt: new Date().toISOString(), countedCash: 54000, difference: 0, closingStock: [],
  });

  const sinAbierto = await pedirEvento(tokenA);
  comprobar('sin ningún evento abierto no hay nada a qué unirse',
    sinAbierto.estado === 200 && sinAbierto.cuerpo?.evento === null,
    JSON.stringify(sinAbierto.cuerpo));

  /* Y ahora uno de verdad, con lo que se dejó en casa. */
  const enCurso = uuid();
  const abiertoEn = new Date().toISOString();
  await mandarA('EVENTO_ABIERTO', enCurso, {
    turno: {
      id: enCurso, title: 'Tocata compartida', openedAt: abiertoEn,
      openingFloat: 40000, cardFeePct: 2.95,
      bandOrder: [bandaId],
      openingStock: [{ variantId: varianteId, bandName: 'Banda de prueba', productName: 'Polera', talla: 'M', cantidad: 5 }],
      hiddenBands: [bandaNueva],
      hiddenProducts: [productoNuevo],
    },
  });

  const traido = await pedirEvento(tokenA);
  const ev = traido.cuerpo?.evento;
  comprobar('el evento abierto baja entero y con los nombres del cliente',
    ev?.id === enCurso && ev?.title === 'Tocata compartida'
    && ev?.openingFloat === 40000 && ev?.cardFeePct === 2.95
    && ev?.closedAt === null,
    JSON.stringify(ev));

  comprobar('baja el orden de las bandas y la foto del stock de apertura',
    Array.isArray(ev?.bandOrder) && ev.bandOrder[0] === bandaId
    && ev?.openingStock?.[0]?.variantId === varianteId
    && ev?.openingStock?.[0]?.cantidad === 5,
    JSON.stringify({ bandOrder: ev?.bandOrder, openingStock: ev?.openingStock }));

  /* Lo que hace falta para que la segunda caja no muestre el catálogo
     entero: sin esto, en la mesa aparecerían los productos que se
     quedaron en la casa (sql/08). */
  comprobar('y baja qué se dejó en casa',
    ev?.hiddenBands?.[0] === bandaNueva && ev?.hiddenProducts?.[0] === productoNuevo,
    JSON.stringify({ hiddenBands: ev?.hiddenBands, hiddenProducts: ev?.hiddenProducts }));

  /* 'Sumar al evento' a mitad de noche. Con dos cajas, lo que una suma
     tiene que existir para la otra. */
  await mandarA('EVENTO_VISIBLES', enCurso, { hiddenBands: [], hiddenProducts: [productoNuevo] });
  const trasSumar = (await pedirEvento(tokenA)).cuerpo?.evento;
  comprobar('sumar algo al evento ya empezado se ve del otro lado',
    trasSumar?.hiddenBands?.length === 0 && trasSumar?.hiddenProducts?.[0] === productoNuevo,
    JSON.stringify({ hiddenBands: trasSumar?.hiddenBands, hiddenProducts: trasSumar?.hiddenProducts }));

  /* La apertura otra vez —un reintento, o el mismo equipo subiendo dos
     veces— NO puede deshacer lo que se sumó después. De eso se encarga
     el coalesce del upsert. */
  await mandarA('EVENTO_ABIERTO', enCurso, {
    turno: { id: enCurso, title: 'Tocata compartida', openedAt: abiertoEn, hiddenBands: [bandaNueva] },
  });
  const trasReabrir = (await pedirEvento(tokenA)).cuerpo?.evento;
  comprobar('una apertura reaplicada no deshace lo que se sumó después',
    trasReabrir?.hiddenBands?.length === 0,
    JSON.stringify(trasReabrir?.hiddenBands));

  const ajenoEvento = await pedirEvento(tokenB);
  comprobar('el evento abierto de un sello no se ve desde otro (§4.11)',
    ajenoEvento.estado === 200 && ajenoEvento.cuerpo?.evento === null,
    JSON.stringify(ajenoEvento.cuerpo));

  const sinLlaveEvento = await llamar(eventosApi, null, { metodo: 'GET' });
  comprobar('sin token no se da el evento', sinLlaveEvento.estado === 401);

  const eventoPorPost = await llamar(eventosApi, {}, { token: tokenA });
  comprobar('y solo contesta GET', eventoPorPost.estado === 405);

  /* Y cuando se cierra deja de estar: unirse a un evento cerrado sería
     vender dentro de un arqueo que ya se hizo. */
  await mandarA('EVENTO_CERRADO', enCurso, {
    closedAt: new Date().toISOString(), countedCash: 40000, difference: 0, closingStock: [],
  });
  const trasCerrar = await pedirEvento(tokenA);
  comprobar('un evento cerrado ya no se ofrece para unirse',
    trasCerrar.cuerpo?.evento === null, JSON.stringify(trasCerrar.cuerpo));

  const [{ pendientes3c }] = await sql`
    select count(*)::int as "pendientes3c" from operacion
     where sello_id = ${selloA.id} and aplicada_en is null`;
  comprobar('ninguna operación del evento se queda pendiente', pendientes3c === 0,
    `quedan ${pendientes3c}`);


  /* --- La cuenta es la dueña (Fase 4) --------------------------- */
  titulo('La cuenta es la dueña (Fase 4)');

  /* 4e · La bitácora sin evento (§11.3.d). Hasta acá un MOVIMIENTO
     siempre colgaba de un evento abierto, así que lo que se corregía del
     catálogo entre dos tocatas no dejaba rastro en ningún lado. Ahora el
     shiftId es opcional, y lo que hay que probar es que el servidor la
     guarda con 'evento_id' en null y —sobre todo— que no traba la cola:
     una sentencia que rebota tira abajo la transacción entera. */
  const movSuelto = uuid();
  const sinEvento = await llamar(operaciones, {
    operaciones: [{
      id: uuid(), tipo: 'MOVIMIENTO', shiftId: null,
      payload: {
        movimiento: {
          id: movSuelto, shiftId: null, tipo: 'STOCK',
          productName: 'Polera', bandName: 'Banda de prueba', talla: 'M',
          desde: 5, hasta: 7, motivo: 'llegaron 2 mas',
          createdAt: new Date().toISOString(),
        },
      },
      createdAt: new Date().toISOString(),
    }],
  }, { token: tokenA });

  comprobar('una linea de bitacora sin evento se acepta', sinEvento.estado === 200,
    JSON.stringify(sinEvento.cuerpo));

  const [movGuardado] = await sql`
    select evento_id, motivo from movimiento
     where id = ${movSuelto} and sello_id = ${selloA.id}`;
  comprobar('se guarda con evento_id en null, que es lo que es',
    movGuardado !== undefined && movGuardado.evento_id === null,
    JSON.stringify(movGuardado));

  const [{ trabadas4e }] = await sql`
    select count(*)::int as "trabadas4e" from operacion
     where sello_id = ${selloA.id} and aplicada_en is null`;
  comprobar('y no deja nada trabado detrás', trabadas4e === 0, `quedan ${trabadas4e}`);

  /* 4c · La lista de eventos de la cuenta. No se escribió un endpoint
     nuevo —/api/cuenta ya contestaba esto y dos endpoints que contestan
     lo mismo algún día contestan distinto— pero sí tuvo que llegar más
     lejos: con el tope viejo de diez, un sello con dos temporadas encima
     veía diez. Se crean doce eventos de una para comprobar que la lista
     que lee la pantalla principal no se corta ahí. */
  const docena = Array.from({ length: 12 }, (_, i) => {
    const id = uuid();
    // Fechas separadas y en el pasado, para que el orden sea el de
    // siempre y ninguno se confunda con el evento vivo de más arriba.
    const cuando = new Date(Date.UTC(2024, 0, i + 1, 22, 0, 0)).toISOString();
    return {
      id: uuid(), tipo: 'EVENTO_ABIERTO', shiftId: id,
      payload: { turno: { id, title: `Tocata vieja ${i + 1}`, openedAt: cuando, openingFloat: 10000 } },
      createdAt: cuando,
    };
  });
  await llamar(operaciones, { operaciones: docena }, { token: tokenA });

  const listaCuenta = await llamar(cuenta, {}, { metodo: 'GET', token: tokenA });
  comprobar('la cuenta lista mas de diez eventos, que era el tope viejo',
    (listaCuenta.cuerpo?.eventos ?? []).length > 10,
    `devolvio ${(listaCuenta.cuerpo?.eventos ?? []).length}`);

  /* Y cada fila trae lo que la pantalla necesita para dibujarse sin
     abrir el evento: cuándo fue, si sigue abierto y cuánto vendió. */
  const unaVieja = (listaCuenta.cuerpo?.eventos ?? []).find((e) => e.titulo === 'Tocata vieja 1');
  comprobar('con lo que la fila necesita: titulo, fechas y lo vendido',
    unaVieja !== undefined && unaVieja.cerradoEn === null
    && Boolean(unaVieja.abiertoEn) && unaVieja.ventas === 0 && unaVieja.vendido === 0,
    JSON.stringify(unaVieja));

  /* 4d · Un 400 tiene que decir CUÁL operación sobra, y no solo que
     alguna sobra. Del otro lado hay una cola que no avanza —suben en
     orden— y alguien tiene que poder señalar la trabada para sacarla
     (§11.3.a). Leer el número de la frase en castellano funcionaría
     hasta el día que alguien mejore la redacción. */
  const loteMixto = await llamar(operaciones, {
    operaciones: [
      { id: uuid(), tipo: 'MOVIMIENTO', shiftId: null, payload: { movimiento: {} }, createdAt: new Date().toISOString() },
      { id: uuid(), tipo: 'ESTO_NO_EXISTE', shiftId: null, payload: {}, createdAt: new Date().toISOString() },
    ],
  }, { token: tokenA });

  comprobar('un lote con una operacion invalida se rechaza entero',
    loteMixto.estado === 400, JSON.stringify(loteMixto.cuerpo));
  comprobar('y dice cual es, en un campo y no dentro de la frase',
    loteMixto.cuerpo?.indice === 1, JSON.stringify(loteMixto.cuerpo));


  /* --- Dos cajas en el mismo evento (Fase 5) -------------------- */
  titulo('Dos cajas en el mismo evento (Fase 5)');

  /* Hasta acá el sello A tenía un solo equipo, y con uno solo no hay
     nada que probar: lo que baja por /api/cambios es justamente lo que
     mandó OTRO. Así que entra una segunda caja del mismo sello, con su
     propia IP para no sumarle intentos al contador de nadie. */
  const equipoA2 = uuid();
  const entraA2 = await llamar(sesion, {
    usuario: PREFIJO + 'a', clave: CLAVE_A,
    dispositivo: { id: equipoA2, nombre: 'La caja de la barra', plataforma: 'Node', version: 'test' },
  }, { ip: ipNueva() });
  const tokenA2 = entraA2.cuerpo?.token;
  comprobar('un segundo equipo del mismo sello entra', entraA2.estado === 200 && !!tokenA2);

  const pedirCambios = (token, desde) => llamar(
    cambiosApi, null,
    { metodo: 'GET', token, query: desde == null ? null : { desde: String(desde) } },
  );

  /* SIN 'desde' no viene nada, y eso es la respuesta: "ponete en hora".
     Mandarle el log entero a un equipo que acaba de bajar el catálogo
     —que ya trae el stock descontado— le haría descontarlo otra vez. */
  const enHora = await pedirCambios(tokenA);
  comprobar('sin desde no manda ninguna operacion: solo dice hasta donde',
    enHora.estado === 200 && enHora.cuerpo?.operaciones?.length === 0
    && Number.isFinite(enHora.cuerpo?.hasta) && enHora.cuerpo.hasta > 0,
    JSON.stringify(enHora.cuerpo));

  const puntoDePartida = enHora.cuerpo.hasta;

  /* Y ahora la caja de la barra vende. */
  const eventoDeDos = uuid();
  const ventaDeLaBarra = uuid();
  const cuandoVendio = new Date().toISOString();
  const subeA2 = await llamar(operaciones, {
    operaciones: [
      {
        id: uuid(), tipo: 'EVENTO_ABIERTO', shiftId: eventoDeDos,
        payload: { turno: { id: eventoDeDos, title: 'Tocata a dos cajas', openedAt: cuandoVendio, openingFloat: 30000, cardFeePct: 2.95 } },
        createdAt: cuandoVendio,
      },
      {
        id: uuid(), tipo: 'VENTA', shiftId: eventoDeDos,
        payload: {
          venta: { id: ventaDeLaBarra, shiftId: eventoDeDos, total: 15000, payments: [{ method: 'EFECTIVO', amount: 15000 }], createdAt: cuandoVendio },
          items: [{ id: uuid(), saleId: ventaDeLaBarra, productName: 'Polera', variantDescription: 'Talla M', bandName: 'Banda de prueba', quantity: 1, unitPrice: 15000 }],
        },
        createdAt: cuandoVendio,
      },
    ],
  }, { token: tokenA2 });
  comprobar('la segunda caja sube su venta', subeA2.estado === 200, JSON.stringify(subeA2.cuerpo));

  const bajanA = await pedirCambios(tokenA, puntoDePartida);
  const tipos = (bajanA.cuerpo?.operaciones ?? []).map((o) => o.tipo);
  comprobar('la primera caja se entera de lo que hizo la segunda',
    tipos.includes('VENTA') && tipos.includes('EVENTO_ABIERTO'), tipos.join(','));

  /* Con la MARCA de quién la registró (§4.17): el id decide si esta caja
     puede anularla, y el nombre es lo que se lee en la fila. */
  const ventaBajada = (bajanA.cuerpo?.operaciones ?? []).find((o) => o.tipo === 'VENTA');
  comprobar('y cada una dice qué equipo la mandó, con id y con nombre',
    ventaBajada?.deviceId === equipoA2 && ventaBajada?.deviceNombre === 'La caja de la barra',
    JSON.stringify({ id: ventaBajada?.deviceId, nombre: ventaBajada?.deviceNombre }));

  comprobar('el evento viaja como shiftId, con el nombre del cliente',
    ventaBajada?.shiftId === eventoDeDos, JSON.stringify(ventaBajada?.shiftId));

  /* LA COMPUERTA: lo que mandó un equipo no le vuelve. No es una
     optimización, es correctitud — un delta de stock que vuelve se suma
     dos veces, y ahí no hay id que lo impida. */
  const bajanA2 = await pedirCambios(tokenA2, puntoDePartida);
  comprobar('a la segunda caja no le vuelve lo suyo',
    (bajanA2.cuerpo?.operaciones ?? []).length === 0,
    JSON.stringify((bajanA2.cuerpo?.operaciones ?? []).map((o) => o.tipo)));

  comprobar('y aun así queda en hora: el cursor salta al tope',
    bajanA2.cuerpo?.hasta >= bajanA.cuerpo?.hasta,
    JSON.stringify({ a: bajanA.cuerpo?.hasta, a2: bajanA2.cuerpo?.hasta }));

  /* Pedir desde el cursor nuevo no trae lo mismo otra vez. */
  const denuevo = await pedirCambios(tokenA, bajanA.cuerpo?.hasta);
  comprobar('desde el cursor nuevo no vuelve a bajar lo mismo',
    (denuevo.cuerpo?.operaciones ?? []).length === 0,
    String((denuevo.cuerpo?.operaciones ?? []).length));

  /* «Estoy contando la caja» (§4.18). Es el único tipo que no es un
     hecho: el servidor lo archiva sin tocar ninguna tabla, y lo que
     importa es que no trabe la cola y que llegue del otro lado. */
  const avisoCierre = await llamar(operaciones, {
    operaciones: [{
      id: uuid(), tipo: 'EVENTO_CERRANDO', shiftId: eventoDeDos,
      payload: { en: new Date().toISOString() }, createdAt: new Date().toISOString(),
    }],
  }, { token: tokenA2 });
  comprobar('el aviso de "estoy cerrando" se acepta', avisoCierre.estado === 200,
    JSON.stringify(avisoCierre.cuerpo));

  const [{ cerrandoPendientes }] = await sql`
    select count(*)::int as "cerrandoPendientes" from operacion
     where sello_id = ${selloA.id} and aplicada_en is null`;
  comprobar('y no traba la cola, aunque no cambie ninguna tabla',
    cerrandoPendientes === 0, `quedan ${cerrandoPendientes}`);

  const llegaElAviso = await pedirCambios(tokenA, denuevo.cuerpo?.hasta);
  comprobar('el aviso le llega a la otra caja',
    (llegaElAviso.cuerpo?.operaciones ?? []).some((o) => o.tipo === 'EVENTO_CERRANDO'),
    (llegaElAviso.cuerpo?.operaciones ?? []).map((o) => o.tipo).join(','));

  /* La paginación. Una noche entera de dos cajas son cientos de
     operaciones, y el cliente vuelve a preguntar mientras 'hayMas' venga
     en true. Si el tope no avisara, se perdería todo lo que quedó atrás
     — en silencio, que es la peor forma. */
  const desdeAntesDelMonton = llegaElAviso.cuerpo?.hasta;
  const monton = Array.from({ length: 210 }, () => ({
    id: uuid(), tipo: 'MOVIMIENTO', shiftId: null,
    payload: { movimiento: { id: uuid(), tipo: 'STOCK', productName: 'Polera', talla: 'M', desde: 1, hasta: 2, motivo: 'monton', createdAt: new Date().toISOString() } },
    createdAt: new Date().toISOString(),
  }));
  await llamar(operaciones, { operaciones: monton }, { token: tokenA2 });

  const primeraTanda = await pedirCambios(tokenA, desdeAntesDelMonton);
  comprobar('con más de doscientas, manda un lote y avisa que hay más',
    primeraTanda.cuerpo?.operaciones?.length === 200 && primeraTanda.cuerpo?.hayMas === true,
    JSON.stringify({ cuantas: primeraTanda.cuerpo?.operaciones?.length, hayMas: primeraTanda.cuerpo?.hayMas }));

  const segundaTanda = await pedirCambios(tokenA, primeraTanda.cuerpo?.hasta);
  comprobar('y la vuelta siguiente trae el resto y cierra',
    segundaTanda.cuerpo?.operaciones?.length === 10 && segundaTanda.cuerpo?.hayMas === false,
    JSON.stringify({ cuantas: segundaTanda.cuerpo?.operaciones?.length, hayMas: segundaTanda.cuerpo?.hayMas }));

  /* El catálogo dice HASTA DÓNDE llega su foto, que es con lo que nace
     el cursor del equipo que lo baja. Sin ese número, el primer refresco
     volvería a sumar los deltas que ya están adentro del stock que acaba
     de copiarse. */
  const conSeq = await llamar(catalogoApi, null, { metodo: 'GET', token: tokenA });
  comprobar('el catalogo dice hasta que seq llega la foto',
    Number.isFinite(conSeq.cuerpo?.seq) && conSeq.cuerpo.seq > 0,
    JSON.stringify(conSeq.cuerpo?.seq));

  const [{ tope }] = await sql`
    select coalesce(max(seq), 0)::text as tope from operacion where sello_id = ${selloA.id}`;
  comprobar('y con la cola al dia ese numero es el tope de la cola',
    conSeq.cuerpo?.seq === Number(tope), `catalogo ${conSeq.cuerpo?.seq} vs tope ${tope}`);

  /* El aislamiento vale acá igual que en todo lo demás (§4.11): lo que
     pasó en un sello no se ve desde otro, aunque se pida desde cero. */
  const ajenos = await pedirCambios(tokenB, 0);
  comprobar('lo de un sello no baja a otro',
    (ajenos.cuerpo?.operaciones ?? []).every((o) => o.shiftId !== eventoDeDos),
    String((ajenos.cuerpo?.operaciones ?? []).length));

  const sinLlaveCambios = await llamar(cambiosApi, null, { metodo: 'GET' });
  comprobar('sin token no se dan los cambios', sinLlaveCambios.estado === 401);

  const cambiosPorPost = await llamar(cambiosApi, {}, { token: tokenA });
  comprobar('y solo contesta GET', cambiosPorPost.estado === 405);

  const desdeRaro = await llamar(cambiosApi, null, { metodo: 'GET', token: tokenA, query: { desde: 'ayer' } });
  comprobar('un desde que no es un numero da 400, no 500', desdeRaro.estado === 400);


  /* --- Un evento entero, y el archivo ---------------------------- */
  titulo('Traer un evento entero y archivarlo');

  /* El hueco que dejó la Fase 4: la pantalla principal lista los eventos
     de la cuenta, y los que hizo otro notebook no se podían abrir —ni su
     detalle ni su informe— porque sus ventas no viajaban. Ahora sí, de a
     un evento y por id. */
  /* Se cierra primero: lo que uno se trae de un evento pasado es su
     ARQUEO, y un evento abierto todavía no lo tiene. */
  await llamar(operaciones, {
    operaciones: [{
      id: uuid(), tipo: 'EVENTO_CERRADO', shiftId: eventoDeDos,
      payload: {
        closedAt: new Date().toISOString(), countedCash: 120000, difference: 0,
        closingStock: [{ variantId: varianteId, esperado: 4, contado: 4, diferencia: 0 }],
      },
      createdAt: new Date().toISOString(),
    }],
  }, { token: tokenA2 });

  const eventoEntero = await llamar(eventosApi, null, { metodo: 'GET', token: tokenA, query: { id: eventoDeDos } });
  comprobar('un evento pasado baja entero, con su arqueo',
    eventoEntero.estado === 200 && eventoEntero.cuerpo?.evento?.id === eventoDeDos
    && eventoEntero.cuerpo.evento.openingFloat === 30000
    && eventoEntero.cuerpo.evento.cardFeePct === 2.95,
    JSON.stringify(eventoEntero.cuerpo?.evento));

  comprobar('y con sus ventas adentro, que es lo que faltaba',
    (eventoEntero.cuerpo?.ventas ?? []).some((v) => v.id === ventaDeLaBarra),
    JSON.stringify((eventoEntero.cuerpo?.ventas ?? []).map((v) => v.id)));

  /* Las líneas viajan aparte y el cliente las junta por saleId, que es
     como las guarda: dos almacenes, no uno anidado. */
  const lineasDelEvento = eventoEntero.cuerpo?.items ?? [];
  comprobar('las líneas vienen aparte, con su saleId y sus snapshots',
    lineasDelEvento.some((i) => i.saleId === ventaDeLaBarra && i.productName === 'Polera' && i.quantity === 1),
    JSON.stringify(lineasDelEvento));

  comprobar('los campos del cierre también, cuando el evento está cerrado',
    eventoEntero.cuerpo?.evento?.closedAt !== null && eventoEntero.cuerpo?.evento?.countedCash === 120000,
    JSON.stringify({ closedAt: eventoEntero.cuerpo?.evento?.closedAt, contado: eventoEntero.cuerpo?.evento?.countedCash }));

  /* Un evento que no existe y uno de otro sello contestan LO MISMO: el
     §4.11 no distingue, porque distinguirlos sería contarle a un sello
     qué ids existen en otro. */
  const ajenoEntero = await llamar(eventosApi, null, { metodo: 'GET', token: tokenB, query: { id: eventoDeDos } });
  comprobar('un evento de otro sello no baja (§4.11)', ajenoEntero.estado === 404,
    JSON.stringify(ajenoEntero.cuerpo));

  const inventado = await llamar(eventosApi, null, { metodo: 'GET', token: tokenA, query: { id: uuid() } });
  comprobar('y uno que no existe contesta igual, con el mismo 404',
    inventado.estado === 404 && inventado.cuerpo?.error === ajenoEntero.cuerpo?.error);

  const idRaro = await llamar(eventosApi, null, { metodo: 'GET', token: tokenA, query: { id: 'ayer' } });
  comprobar('un id que no es UUID da 400, no 500', idRaro.estado === 400);

  /* --- Archivar (sql/09) --- */

  const archivarEvento = (id, active) => llamar(operaciones, {
    operaciones: [{
      id: uuid(), tipo: 'EVENTO_ARCHIVADO', shiftId: id,
      payload: { active }, createdAt: new Date().toISOString(),
    }],
  }, { token: tokenA });

  const seArchiva = await archivarEvento(eventoDeDos, false);
  comprobar('archivar un evento se acepta', seArchiva.estado === 200, JSON.stringify(seArchiva.cuerpo));

  const [{ activoTras }] = await sql`
    select activo as "activoTras" from evento where id = ${eventoDeDos}`;
  comprobar('y el evento queda marcado, no borrado', activoTras === false, `activo=${activoTras}`);

  const [{ ventasVivas }] = await sql`
    select count(*)::int as "ventasVivas" from venta where evento_id = ${eventoDeDos}`;
  comprobar('sus ventas siguen enteras: archivar no borra nada (§11.3.b)',
    ventasVivas > 0, `quedan ${ventasVivas}`);

  const cuentaConArchivo = await llamar(cuenta, {}, { metodo: 'GET', token: tokenA });
  const filaDelArchivo = (cuentaConArchivo.cuerpo?.eventos ?? []).find((e) => e.id === eventoDeDos);
  comprobar('la cuenta lo sigue mandando, marcado: esconderlo lo decide la pantalla',
    filaDelArchivo !== undefined && filaDelArchivo.activo === false,
    JSON.stringify(filaDelArchivo));

  const otraFila = (cuentaConArchivo.cuerpo?.eventos ?? []).find((e) => e.id !== eventoDeDos);
  comprobar('y los demás siguen activos', otraFila?.activo === true, JSON.stringify(otraFila));

  const seRecupera = await archivarEvento(eventoDeDos, true);
  const [{ activoVuelta }] = await sql`
    select activo as "activoVuelta" from evento where id = ${eventoDeDos}`;
  comprobar('recuperar es la misma operación con el booleano al revés',
    seRecupera.estado === 200 && activoVuelta === true, `activo=${activoVuelta}`);

  /* LA REGLA QUE MÁS IMPORTA de este tipo: archivar un evento que el
     servidor NO tiene no lo crea. Todas las demás operaciones de evento
     insertan el esqueleto para que una foreign key no tire abajo la
     transacción; ésta no, porque crearlo haría aparecer en la lista de
     todos los equipos justo el evento de prueba que alguien acaba de
     sacar de la suya. */
  const soloLocal = uuid();
  const archivaFantasma = await archivarEvento(soloLocal, false);
  const [{ fantasmas }] = await sql`
    select count(*)::int as fantasmas from evento where id = ${soloLocal}`;
  comprobar('archivar un evento que el servidor no tiene NO lo inventa',
    archivaFantasma.estado === 200 && fantasmas === 0, `filas=${fantasmas}`);

  const [{ trabadas5b }] = await sql`
    select count(*)::int as "trabadas5b" from operacion
     where sello_id = ${selloA.id} and aplicada_en is null`;
  comprobar('y no deja nada trabado detrás', trabadas5b === 0, `quedan ${trabadas5b}`);


  /* --- El aislamiento (§4.11) ---------------------------------- */
  titulo('Aislamiento por sello (§4.11)');

  /* Se miden los DELTAS y no totales fijos. Un número fijo acá amarraría
     esta prueba a cuántas operaciones subieron las anteriores, y
     cualquier prueba nueva más arriba la rompería sin que nada estuviera
     mal — que es exactamente lo que pasó la primera vez. */
  const contar = async (sello) => (await sql`
    select count(*)::int as n from operacion where sello_id = ${sello}`)[0].n;

  const aAntes = await contar(selloA.id);
  const bAntes = await contar(selloB.id);

  await llamar(operaciones, {
    operaciones: [{ id: uuid(), tipo: 'VENTA', shiftId: uuid(), payload: {}, createdAt: new Date().toISOString() }],
  }, { token: tokenB });

  const aDespues = await contar(selloA.id);
  const bDespues = await contar(selloB.id);
  comprobar('lo que sube B queda bajo B, y no toca lo de A',
    bDespues - bAntes === 1 && aDespues === aAntes,
    `A ${aAntes}→${aDespues}, B ${bAntes}→${bDespues}`);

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
  comprobar('un equipo revocado tampoco late',
    (await llamar(latido, { pendientes: 0 }, { token: tokenA })).estado === 401);
  comprobar('ni puede mirar la cuenta',
    (await llamar(cuenta, {}, { metodo: 'GET', token: tokenA })).estado === 401);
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

  /* --- El limite de intentos ----------------------------------- */
  titulo('Límite de intentos');

  const [selloC] = await sql`
    insert into sello (nombre, usuario, clave_hash)
    values ('Sello C de prueba', ${PREFIJO + 'c'}, ${await hashear(CLAVE_C)})
    returning id`;
  await sql`
    insert into sello (nombre, usuario, clave_hash)
    values ('Sello D de prueba', ${PREFIJO + 'd'}, ${await hashear(CLAVE_D)})`;

  // IP propia para este bloque: si compartiera la de los otros, los
  // fallos de allá contarían acá y el numero de este limite dependeria
  // de en que orden corrieron las pruebas.
  const ipC = ipNueva();
  const comoC = (clave) => llamar(
    sesion,
    { usuario: PREFIJO + 'c', clave, dispositivo: { id: uuid() } },
    { ip: ipC }
  );

  const primeros = [];
  for (let i = 0; i < 10; i++) primeros.push((await comoC('no-es')).estado);
  comprobar('los diez primeros fallos son 401 normales',
    primeros.every((e) => e === 401), primeros.join(','));

  const pasado = await comoC('no-es');
  comprobar('pasado el tope, 429', pasado.estado === 429, JSON.stringify(pasado));
  comprobar('y dice cuánto falta esperar', /minuto/.test(pasado.cuerpo?.error ?? ''));

  /* Lo que hace útil al bloqueo: alcanza también a la contraseña BUENA.
     Si el que adivina pudiera seguir probando y solo se frenara al
     acertar, el límite no serviría absolutamente de nada. */
  const conLaBuena = await comoC(CLAVE_C);
  comprobar('el bloqueo frena también a la contraseña correcta', conLaBuena.estado === 429);

  const [{ intentos }] = await sql`
    select intentos from intento_login where clave = ${'usuario:' + PREFIJO + 'c'}`;
  comprobar('un intento bloqueado no extiende el bloqueo', intentos === 10, `intentos=${intentos}`);

  /* La prueba de que el límite se revisa ANTES de scrypt, que es lo que
     lo convierte en una defensa y no en un cartel.

     Se compara contra un rechazo NORMAL en vez de contra un número
     fijo. Un umbral absoluto mediría la latencia hasta la base —que
     desde una máquina cualquiera es un viaje a us-east-1, y dentro de
     Netlify es la habitación de al lado— en vez de medir lo que se
     quiere medir. La resta cancela esa constante y deja los 200 ms de
     scrypt, que es lo único que está en discusión. */
  const cronometrar = async (fn) => { const t = Date.now(); await fn(); return Date.now() - t; };

  /* Con un usuario propio, que además no existe: da igual para el reloj
     —un usuario inexistente paga el señuelo, que cuesta lo mismo— y así
     esta medición no le suma un intento al contador de nadie. */
  const msConScrypt = await cronometrar(() => llamar(
    sesion,
    { usuario: PREFIJO + 'cronometro', clave: 'no-es', dispositivo: { id: uuid() } },
    { ip: ipNueva() }
  ));
  const msBloqueado = await cronometrar(() => comoC('no-es'));

  comprobar('un rechazo por límite no paga los 200 ms de scrypt',
    msConScrypt - msBloqueado > 100,
    `bloqueado ${msBloqueado} ms vs con contraseña ${msConScrypt} ms`);

  const [{ deC }] = await sql`
    select count(*)::int as "deC" from dispositivo where sello_id = ${selloC.id}`;
  comprobar('ningún equipo quedó registrado de tanto intentar', deC === 0, `hay ${deC}`);

  /* Entrar bien borra el contador. */
  const claveD = 'usuario:' + PREFIJO + 'd';
  const ipD = ipNueva();
  for (let i = 0; i < 3; i++) {
    await llamar(sesion, { usuario: PREFIJO + 'd', clave: 'no-es', dispositivo: { id: uuid() } }, { ip: ipD });
  }
  const [{ antes }] = await sql`
    select coalesce(max(intentos), 0)::int as antes from intento_login where clave = ${claveD}`;
  comprobar('tres fallos quedan anotados', antes === 3, `antes=${antes}`);

  const entraD = await llamar(
    sesion,
    { usuario: PREFIJO + 'd', clave: CLAVE_D, dispositivo: { id: uuid() } },
    { ip: ipD }
  );
  const [{ despues }] = await sql`
    select count(*)::int as despues from intento_login where clave = ${claveD}`;
  comprobar('entrar bien borra el contador', entraD.estado === 200 && despues === 0,
    'si no, equivocarse nueve veces y acertar dejaría a uno a un error del bloqueo');

} finally {
  await limpiar();
  console.log('\n(datos de prueba borrados)');
}

console.log(`\nendpoint de Neon: ${new URL(cadena).hostname.split('.')[0]}`);
console.log(`${bien} bien, ${mal} mal.\n`);
process.exit(mal === 0 ? 0 : 1);
