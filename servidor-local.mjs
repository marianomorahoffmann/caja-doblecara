/* SERVIDOR-LOCAL.MJS — la app y la API en esta máquina, para desarrollar.

       node servidor-local.mjs      → http://localhost:8080

   Sirve los archivos y corre las MISMAS funciones de netlify/functions bajo
   /api/<nombre-del-archivo>, contra la base del .env. Sin .env arranca
   igual y la API contesta «sin configurar».

   Igual que publicar.py, a sw.js le pone una CACHE_VERSION calculada con el
   contenido de la app: editar un archivo es una versión nueva. */

import { createServer } from 'node:http';
import { readFile, stat, readdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const PUERTO = 8080;
const RAIZ = process.cwd();

try {
  const linea = readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
  if (linea) process.env.DATABASE_URL = linea.slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');
} catch { /* sin .env */ }

// El nombre del archivo es la ruta, igual que en Netlify (netlify.toml).
const FUNCIONES = {};
for (const archivo of await readdir('netlify/functions')) {
  if (!archivo.endsWith('.mjs')) continue;
  FUNCIONES[`/api/${archivo.slice(0, -4)}`] = (await import(`./netlify/functions/${archivo}`)).default;
}

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.mjs':  'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png':  'image/png',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.ttf':  'font/ttf',
  '.woff2': 'font/woff2',
};

createServer(async (peticionNode, respuestaNode) => {
  const url = new URL(peticionNode.url, `http://localhost:${PUERTO}`);
  try {
    const funcion = FUNCIONES[url.pathname];
    if (funcion) return await atenderApi(funcion, peticionNode, respuestaNode, url);
    return await atenderArchivo(url, respuestaNode);
  } catch (err) {
    console.error(`500 ${url.pathname}:`, err);
    respuestaNode.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    respuestaNode.end('Error del servidor local: ' + err.message);
  }
}).listen(PUERTO, '127.0.0.1', () => {
  console.log(`\nLa app, con servidor:  http://localhost:${PUERTO}`);
  console.log(process.env.DATABASE_URL
    ? `Base: ${new URL(process.env.DATABASE_URL).hostname.split('.')[0]}`
    : 'Base: sin configurar (no hay .env). La app anda; /api/salud lo va a decir.');
  console.log('\nCtrl+C para parar.\n');
});

async function atenderApi(funcion, peticionNode, respuestaNode, url) {
  const trozos = [];
  for await (const trozo of peticionNode) trozos.push(trozo);
  const cuerpo = trozos.length ? Buffer.concat(trozos) : undefined;

  const cabeceras = new Headers();
  for (const [k, v] of Object.entries(peticionNode.headers)) {
    if (typeof v === 'string') cabeceras.set(k, v);
  }
  // La IP con la misma cabecera que pone Netlify (la usa el límite de intentos).
  cabeceras.set('x-nf-client-connection-ip', peticionNode.socket.remoteAddress ?? '127.0.0.1');

  const peticion = new Request(url, { method: peticionNode.method, headers: cabeceras, body: cuerpo });
  const respuesta = await funcion(peticion, {
    ip: peticionNode.socket.remoteAddress,
    deploy: { context: 'dev', id: 'local' },
  });

  respuestaNode.writeHead(respuesta.status, Object.fromEntries(respuesta.headers));
  respuestaNode.end(Buffer.from(await respuesta.arrayBuffer()));
  console.log(`${respuesta.status}  ${peticionNode.method} ${url.pathname}`);
}

async function atenderArchivo(url, respuestaNode) {
  const pedido = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let ruta = join(RAIZ, pedido);

  try {
    if ((await stat(ruta)).isDirectory()) ruta = join(ruta, 'index.html');
  } catch {
    respuestaNode.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return respuestaNode.end('No existe: ' + pedido);
  }

  let contenido = await readFile(ruta);
  if (pedido.replace(/^[/\\]/, '') === 'sw.js') contenido = await conVersion(contenido.toString('utf8'));

  respuestaNode.writeHead(200, {
    'content-type': TIPOS[extname(ruta).toLowerCase()] ?? 'application/octet-stream',
    // Como _headers en producción: el navegador pregunta antes de reusar.
    'cache-control': 'no-cache',
  });
  respuestaNode.end(contenido);
}

async function conVersion(sw) {
  const lista = sw.match(/const PRECACHE = \[([\s\S]*?)\];/)?.[1] ?? '';
  const hash = createHash('sha256').update(sw);
  for (const [, archivo] of lista.matchAll(/'([^']+)'/g)) {
    if (archivo === '.') continue;
    hash.update(await readFile(join(RAIZ, archivo)).catch(() => Buffer.alloc(0)));
  }
  return sw.replace(/const CACHE_VERSION = '[^']*'/, `const CACHE_VERSION = 'caja-doblecara-${hash.digest('hex').slice(0, 10)}'`);
}
