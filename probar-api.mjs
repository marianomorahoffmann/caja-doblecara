/* PROBAR-API.MJS — corre los endpoints acá mismo, contra la base del .env.

       node probar-api.mjs

   Importa las mismas funciones que corre Netlify y las llama con peticiones
   armadas a mano. ESCRIBE EN LA BASE: crea sellos y un operador con el
   prefijo zz-prueba-api-, y los borra al terminar. Usarlo contra 'dev'. */

import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { hashear } from './servidor/clave.mjs';

const linea = readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
if (!linea) {
  console.error('No hay DATABASE_URL en el .env de esta carpeta.');
  process.exit(1);
}
process.env.DATABASE_URL = linea.slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');
const sql = neon(process.env.DATABASE_URL);

const PREFIJO = 'zz-prueba-api-';
const clave = () => 'clave-de-prueba-' + randomBytes(6).toString('hex');
const uuid = () => crypto.randomUUID();

const api = async (nombre) => (await import(`./netlify/functions/${nombre}.mjs`)).default;
const sesion = await api('sesion');
const operaciones = await api('operaciones');
const estado = await api('estado');
const cuenta = await api('cuenta');
const salud = await api('salud');
const operadorSesion = await api('operador-sesion');
const operadorSellos = await api('operador-sellos');
const operadorEquipo = await api('operador-equipo');

// IPs de documentación (198.51.100.0/24): cada login con la suya, para que
// el límite de intentos por IP no mezcle una prueba con otra.
let siguienteIp = 0;
const ipNueva = () => `198.51.100.${++siguienteIp}`;

async function llamar(fn, cuerpo, { metodo = 'POST', token = null, ip = ipNueva(), query = null } = {}) {
  const cabeceras = { 'content-type': 'application/json', 'x-nf-client-connection-ip': ip };
  if (token) cabeceras.authorization = `Bearer ${token}`;
  const url = new URL('https://prueba.local/api/x');
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  const r = await fn(new Request(url, {
    method: metodo, headers: cabeceras,
    body: metodo === 'POST' ? JSON.stringify(cuerpo) : undefined,
  }));
  return { estado: r.status, cuerpo: await r.json().catch(() => null) };
}
const leer = (fn, token, query) => llamar(fn, null, { metodo: 'GET', token, query });

let bien = 0;
let mal = 0;
function comprobar(descripcion, condicion, detalle = '') {
  if (condicion) { bien += 1; console.log(`  ok   ${descripcion}`); }
  else { mal += 1; console.log(`  MAL  ${descripcion}${detalle ? '  → ' + detalle : ''}`); }
}
const titulo = (t) => console.log(`\n${t}`);

async function limpiar() {
  await sql`delete from sello where usuario like ${PREFIJO + '%'}`;
  await sql`delete from operador where usuario like ${PREFIJO + '%'}`;
  await sql`
    delete from intento_login
     where clave like ${'usuario:' + PREFIJO + '%'}
        or clave like ${'usuario:operador:' + PREFIJO + '%'}
        or clave like 'ip:198.51.100.%'`;
}

// Una operación como las arma js/operaciones.js.
const op = (tipo, payload, shiftId = null) => ({
  id: uuid(), tipo, shiftId, payload, createdAt: new Date().toISOString(),
});
const subir = (token, ...ops) => llamar(operaciones, { operaciones: ops }, { token });

try {
  await limpiar();

  const CLAVE_A = clave();
  const CLAVE_B = clave();
  const [selloA] = await sql`
    insert into sello (nombre, usuario, clave_hash)
    values ('Sello A de prueba', ${PREFIJO + 'a'}, ${await hashear(CLAVE_A)}) returning id`;
  await sql`
    insert into sello (nombre, usuario, clave_hash)
    values ('Sello B de prueba', ${PREFIJO + 'b'}, ${await hashear(CLAVE_B)})`;

  /* ---------------------------------------------------------- */
  titulo('GET /api/salud');
  const s = await leer(salud);
  comprobar('contesta y la base está viva', s.estado === 200 && s.cuerpo?.base === 'viva', JSON.stringify(s.cuerpo));

  /* ---------------------------------------------------------- */
  titulo('POST /api/sesion');
  const equipoA = uuid();
  const entraA = await llamar(sesion, { usuario: PREFIJO + 'a', clave: CLAVE_A, dispositivo: { id: equipoA, nombre: 'Equipo A' } });
  const tokenA = entraA.cuerpo?.token;
  comprobar('la contraseña correcta devuelve un token y el sello',
    entraA.estado === 200 && typeof tokenA === 'string' && entraA.cuerpo?.sello?.nombre === 'Sello A de prueba',
    JSON.stringify(entraA).slice(0, 200));

  const mala = await llamar(sesion, { usuario: PREFIJO + 'a', clave: 'no-es', dispositivo: { id: uuid() } });
  const noExiste = await llamar(sesion, { usuario: PREFIJO + 'nadie', clave: 'no-es', dispositivo: { id: uuid() } });
  comprobar('contraseña mala y usuario inexistente: 401 con el mismo mensaje',
    mala.estado === 401 && noExiste.estado === 401 && mala.cuerpo?.error === noExiste.cuerpo?.error);

  const robo = await llamar(sesion, { usuario: PREFIJO + 'b', clave: CLAVE_B, dispositivo: { id: equipoA } });
  comprobar('un sello no puede apropiarse del equipo de otro (409)', robo.estado === 409, String(robo.estado));

  const entraB = await llamar(sesion, { usuario: PREFIJO + 'b', clave: CLAVE_B, dispositivo: { id: uuid() } });
  const tokenB = entraB.cuerpo?.token;
  comprobar('el otro sello entra con su propio equipo', entraB.estado === 200 && Boolean(tokenB));

  let ultimo = null;
  for (let i = 0; i < 11; i++) {
    ultimo = await llamar(sesion, { usuario: PREFIJO + 'b', clave: 'no-es', dispositivo: { id: uuid() } });
  }
  comprobar('después de 10 fallos, el usuario queda bloqueado (429)', ultimo.estado === 429, String(ultimo.estado));
  await sql`delete from intento_login where clave like ${'usuario:' + PREFIJO + '%'}`;

  /* ---------------------------------------------------------- */
  titulo('POST /api/operaciones');
  comprobar('sin token da 401', (await subir(null)).estado === 401);

  const malas = await subir(tokenA, op('VENTA', {}), { id: 'no-es-uuid', tipo: 'VENTA', payload: {}, createdAt: new Date().toISOString() });
  comprobar('una operación mal formada da 400 y dice cuál', malas.estado === 400 && malas.cuerpo?.indice === 1, JSON.stringify(malas.cuerpo));

  const vieja = await subir(tokenA, op('EVENTO_CERRANDO', { en: new Date().toISOString() }, uuid()));
  comprobar('un tipo viejo (EVENTO_CERRANDO) se acepta y se ignora', vieja.estado === 200, JSON.stringify(vieja.cuerpo));

  comprobar('un lote vacío vale (drena lo pendiente)', (await subir(tokenA)).estado === 200);

  /* ---------------------------------------------------------- */
  titulo('Crear un evento y cargar su inventario');
  const evento = uuid();
  const creado = { id: evento, title: 'Evento de prueba', date: '2026-12-24', createdAt: new Date().toISOString(), cardFeePct: 2.95, openedAt: null, closedAt: null };
  await subir(tokenA, op('EVENTO_CREADO', { turno: creado }, evento));
  const enArmado = (await leer(estado, tokenA)).cuerpo?.eventos?.find((x) => x.id === evento);
  comprobar('el evento baja en armado, con su fecha',
    enArmado?.date === '2026-12-24' && enArmado?.createdAt && enArmado?.openedAt === null, JSON.stringify(enArmado));

  await subir(tokenA, op('EVENTO_DATOS', { title: 'Evento corregido', date: '2026-12-31' }, evento));
  const corregido = (await leer(estado, tokenA)).cuerpo?.eventos?.find((x) => x.id === evento);
  comprobar('corregir nombre y fecha', corregido?.title === 'Evento corregido' && corregido?.date === '2026-12-31', JSON.stringify(corregido));

  await subir(tokenA, op('EVENTO_DATOS', { title: 'Evento de prueba', date: '31-12-2026' }, evento));
  comprobar('una fecha mal escrita no traba la cuenta ni pisa la buena',
    (await leer(estado, tokenA)).cuerpo?.eventos?.find((x) => x.id === evento)?.date === '2026-12-31');

  const banda = { id: uuid(), shiftId: evento, name: 'Banda de prueba', slug: 'banda-de-prueba', active: true, createdAt: new Date().toISOString() };
  const producto = { id: uuid(), bandId: banda.id, name: 'Polera', slug: 'polera', basePrice: 10000, type: 'POLERA', active: true };
  const talla = { id: uuid(), talla: 'M', stock: 10 };

  const altaCatalogo = op('VARIANTES', { productId: producto.id, altas: [talla], deltas: [] }, evento);
  const r1 = await subir(tokenA, op('BANDA', { banda }, evento), op('PRODUCTO', { producto }, evento), altaCatalogo);
  comprobar('banda, producto y talla entran', r1.estado === 200 && r1.cuerpo?.nuevas === 3, JSON.stringify(r1.cuerpo));

  const repetida = await subir(tokenA, altaCatalogo);
  comprobar('mandar dos veces la misma operación no la guarda dos veces', repetida.cuerpo?.nuevas === 0);

  const stockDe = async (token) => {
    const e = await leer(estado, token);
    return e.cuerpo?.variantes?.find((v) => v.id === talla.id)?.stock;
  };
  comprobar('el stock queda en 10', (await stockDe(tokenA)) === 10, String(await stockDe(tokenA)));

  /* ---------------------------------------------------------- */
  const suelta = { id: uuid(), name: 'Banda sin evento', slug: 'banda-sin-evento', active: true, createdAt: new Date().toISOString() };
  await subir(tokenA, op('BANDA', { banda: suelta }));
  comprobar('una banda sin evento (de un equipo sin actualizar) no baja',
    !(await leer(estado, tokenA)).cuerpo?.bandas?.some((b) => b.id === suelta.id));

  /* ---------------------------------------------------------- */
  titulo('Abrir caja: vender, anular, reintentar');
  const turno = { ...creado, title: 'Evento de prueba', openedAt: new Date().toISOString(), openingFloat: 5000, bandOrder: [], openingStock: [{ variantId: talla.id, cantidad: 10 }] };
  await subir(tokenA, op('EVENTO_ABIERTO', { turno }, evento));

  const venta = { id: uuid(), shiftId: evento, total: 20000, payments: [{ method: 'EFECTIVO', amount: 20000 }], createdAt: new Date().toISOString(), voidedAt: null, voidReason: null, refunds: [] };
  const item = { id: uuid(), saleId: venta.id, productId: producto.id, variantId: talla.id, productName: 'Polera', productType: 'POLERA', variantDescription: 'Talla M', bandName: banda.name, bandId: banda.id, quantity: 2, unitPrice: 10000 };
  const opVenta = op('VENTA', { venta, items: [item] }, evento);

  await subir(tokenA, opVenta);
  comprobar('vender 2 deja el stock en 8', (await stockDe(tokenA)) === 8);

  // Un reintento con otro id de operación pero la misma venta: no descuenta de nuevo.
  await subir(tokenA, { ...opVenta, id: uuid() });
  comprobar('la misma venta reenviada no descuenta dos veces', (await stockDe(tokenA)) === 8);

  const opAnula = op('ANULACION', { saleId: venta.id, voidedAt: new Date().toISOString(), voidReason: 'ERROR', refunds: [] }, evento);
  await subir(tokenA, opAnula);
  await subir(tokenA, { ...opAnula, id: uuid() });
  comprobar('anular devuelve el stock una sola vez', (await stockDe(tokenA)) === 10);

  await subir(tokenA, op('VARIANTES', { productId: producto.id, altas: [], deltas: [{ id: talla.id, delta: -3 }] }, evento));
  comprobar('un delta de stock se suma', (await stockDe(tokenA)) === 7);

  /* ---------------------------------------------------------- */
  titulo('GET /api/estado');
  comprobar('sin token da 401', (await leer(estado)).estado === 401);

  const e = await leer(estado, tokenA);
  const ev = e.cuerpo?.eventos?.find((x) => x.id === evento);
  const vta = e.cuerpo?.ventas?.find((x) => x.id === venta.id);
  comprobar('trae el evento con la forma del cliente',
    ev?.title === 'Evento de prueba' && ev?.openingFloat === 5000 && ev?.cardFeePct === 2.95 && ev?.closedAt === null,
    JSON.stringify(ev));
  comprobar('trae la venta anulada y su línea',
    vta?.voidReason === 'ERROR' && e.cuerpo?.items?.some((i) => i.saleId === venta.id && i.quantity === 2));
  comprobar('trae la banda y el producto', e.cuerpo?.bandas?.some((b) => b.name === banda.name) && e.cuerpo?.productos?.some((p) => p.id === producto.id));
  comprobar('trae un seq numérico', Number.isInteger(e.cuerpo?.seq) && e.cuerpo.seq > 0, String(e.cuerpo?.seq));

  const igual = await leer(estado, tokenA, { desde: String(e.cuerpo.seq) });
  comprobar('con ?desde= y nada nuevo, contesta sin cambios (y sin datos)',
    igual.cuerpo?.sinCambios === true && igual.cuerpo?.eventos === undefined, JSON.stringify(igual.cuerpo).slice(0, 100));
  const viejo = await leer(estado, tokenA, { desde: '0' });
  comprobar('con un ?desde= viejo, manda la cuenta', Array.isArray(viejo.cuerpo?.eventos));

  const eB = await leer(estado, tokenB);
  comprobar('el otro sello no ve nada de este', eB.estado === 200 && eB.cuerpo.eventos.length === 0 && eB.cuerpo.bandas.length === 0);

  // Una venta de un evento cuya apertura no llegó crea un esqueleto, que no baja.
  const huerfano = uuid();
  await subir(tokenA, op('VENTA', { venta: { ...venta, id: uuid(), shiftId: huerfano }, items: [] }, huerfano));
  const e2 = await leer(estado, tokenA);
  comprobar('un evento sin apertura (esqueleto) no baja', !e2.cuerpo.eventos.some((x) => x.id === huerfano));

  /* ---------------------------------------------------------- */
  titulo('Eliminar un evento');
  const armado = uuid();
  const bandaArmado = { id: uuid(), shiftId: armado, name: 'Banda del armado', slug: 'banda-del-armado', active: true, createdAt: new Date().toISOString() };
  await subir(tokenA,
    op('EVENTO_CREADO', { turno: { id: armado, title: 'En armado', date: '2026-12-01', createdAt: new Date().toISOString(), cardFeePct: 0 } }, armado),
    op('BANDA', { banda: bandaArmado }, armado));
  await subir(tokenA, op('EVENTO_ELIMINADO', {}, armado));
  const e4 = await leer(estado, tokenA);
  comprobar('uno en armado se va con su inventario',
    !e4.cuerpo.eventos.some((x) => x.id === armado) && !e4.cuerpo.bandas.some((b) => b.id === bandaArmado.id));

  await subir(tokenA, op('EVENTO_ELIMINADO', {}, evento));
  comprobar('un evento abierto no se elimina', (await leer(estado, tokenA)).cuerpo.eventos.some((x) => x.id === evento));

  await subir(tokenA, op('EVENTO_CERRADO', { closedAt: new Date().toISOString(), countedCash: 5000, difference: 0, closingStock: [] }, evento));
  await subir(tokenA, op('EVENTO_ELIMINADO', {}, evento));
  const e3 = await leer(estado, tokenA);
  comprobar('cerrado sí: se va con sus ventas',
    !e3.cuerpo.eventos.some((x) => x.id === evento) && !e3.cuerpo.ventas.some((x) => x.id === venta.id));
  comprobar('y su inventario también', (await stockDe(tokenA)) === undefined && !e3.cuerpo.bandas.some((b) => b.id === banda.id));

  /* ---------------------------------------------------------- */
  titulo('El operador');
  const CLAVE_OP = clave();
  await sql`
    insert into operador (nombre, usuario, clave_hash)
    values ('Operador de prueba', ${PREFIJO + 'op'}, ${await hashear(CLAVE_OP)})`;

  comprobar('con la clave mal, no entra',
    (await llamar(operadorSesion, { usuario: PREFIJO + 'op', clave: 'no-es' })).estado === 401);
  const entraOp = await llamar(operadorSesion, { usuario: PREFIJO + 'op', clave: CLAVE_OP });
  const tokenOp = entraOp.cuerpo?.token;
  comprobar('con la clave bien, entra y su sesión vence',
    entraOp.estado === 200 && Boolean(tokenOp) && new Date(entraOp.cuerpo?.vence) > new Date());

  const sellos = await leer(operadorSellos, tokenOp);
  comprobar('ve la lista de sellos', sellos.estado === 200 && sellos.cuerpo?.sellos?.some((x) => x.id === selloA.id));
  comprobar('una caja no ve la lista de sellos', (await leer(operadorSellos, tokenA)).estado === 401);

  const c = await leer(cuenta, tokenOp, { sello: selloA.id });
  comprobar('abre un sello con sus equipos', c.estado === 200 && c.cuerpo?.equipos?.some((x) => x.id === equipoA), JSON.stringify(c.cuerpo).slice(0, 200));
  comprobar('la visita queda registrada',
    (await sql`select count(*)::int as n from acceso_operador where sello_id = ${selloA.id}`)[0].n > 0);
  comprobar('una caja no puede usar /api/cuenta', (await leer(cuenta, tokenA)).estado === 401);

  const baja = await llamar(operadorEquipo, { id: equipoA, revocado: true }, { token: tokenOp });
  comprobar('da de baja un equipo', baja.estado === 200 && baja.cuerpo?.equipo?.revocado === true);
  comprobar('y ese equipo ya no puede bajar la cuenta', (await leer(estado, tokenA)).estado === 401);
  await llamar(operadorEquipo, { id: equipoA, revocado: false }, { token: tokenOp });
  comprobar('devolverle el acceso lo deja entrar de nuevo', (await leer(estado, tokenA)).estado === 200);
} catch (err) {
  mal += 1;
  console.error('\nSe cortó la prueba:', err);
} finally {
  await limpiar();
}

console.log(`\n${bien} bien, ${mal} mal\n`);
process.exit(mal ? 1 : 0);
