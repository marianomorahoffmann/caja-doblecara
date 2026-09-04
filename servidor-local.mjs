/* ============================================================
   SERVIDOR-LOCAL.MJS — La app entera, en esta máquina

       node servidor-local.mjs        →  http://localhost:8080

   Sirve los archivos estáticos Y corre las funciones de
   netlify/functions/ bajo /api/*, contra la base que diga el .env. O
   sea: la app completa, con servidor, sin publicar nada.

   ------------------------------------------------------------
   No es un servidor de mentira
   ------------------------------------------------------------
   Importa las MISMAS funciones que Netlify va a correr y les pasa el
   mismo objeto Request que reciben allá. No hay una segunda
   implementación de ningún endpoint — que es la regla que DEPLOY.md ya
   dejaba escrita: dos implementaciones del mismo endpoint terminan
   discrepando justo cuando importa.

   Lo único que no reproduce es el enrutado de Netlify y el empaquetado
   de las funciones, que quedaron probados en la Fase 0 y no cambian.

   ------------------------------------------------------------
   Y de paso arregla la trampa de los archivos viejos
   ------------------------------------------------------------
   'python -m http.server' no manda ninguna cabecera de Cache-Control,
   así que el navegador se guarda los .js por su cuenta y los reusa
   aunque cambien en el disco. Es la trampa que CLAUDE.md documenta: se
   edita un archivo, se recarga, y sigue apareciendo lo de antes.

   Este manda 'no-cache' en todo lo estático, igual que _headers en
   producción. Sigue haciendo falta saltar el service worker (que es
   cache-first a propósito), pero uno de los dos cachés deja de estorbar.

   'python -m http.server' sigue sirviendo para trabajar solo el cliente:
   es más corto de tipear y no necesita Node ni credenciales.
   ============================================================ */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { readFileSync } from 'node:fs';

const PUERTO = 8080;
const RAIZ = process.cwd();

/* La cadena de conexión, para que las funciones la lean de
   process.env igual que en Netlify. Si no hay .env el servidor arranca
   lo mismo: sirve la app, y /api/salud contesta 'sin configurar', que es
   exactamente lo que contestaría un despliegue sin la variable. */
try {
  const linea = readFileSync('.env', 'utf8')
    .split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
  if (linea) {
    process.env.DATABASE_URL = linea
      .slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');
  }
} catch { /* sin .env: la API va a decir 'sin configurar' */ }

/* Las funciones se importan una sola vez, al arrancar. Netlify las carga
   por invocación, pero eso solo cambia los arranques en frío: el código
   que corre es el mismo. */
const FUNCIONES = {
  '/api/salud':       (await import('./netlify/functions/salud.mjs')).default,
  '/api/sesion':      (await import('./netlify/functions/sesion.mjs')).default,
  '/api/operaciones': (await import('./netlify/functions/operaciones.mjs')).default,
  '/api/historial':   (await import('./netlify/functions/historial.mjs')).default,
  '/api/latido':      (await import('./netlify/functions/latido.mjs')).default,
  '/api/cuenta':      (await import('./netlify/functions/cuenta.mjs')).default,
  '/api/catalogo':    (await import('./netlify/functions/catalogo.mjs')).default,
  '/api/eventos':     (await import('./netlify/functions/eventos.mjs')).default,
  '/api/cambios':     (await import('./netlify/functions/cambios.mjs')).default,
  '/api/operador-sesion': (await import('./netlify/functions/operador-sesion.mjs')).default,
  '/api/operador-sellos': (await import('./netlify/functions/operador-sellos.mjs')).default,
  '/api/operador-equipo': (await import('./netlify/functions/operador-equipo.mjs')).default,
};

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
  /* 127.0.0.1 y no toda la red, por la misma razón que el http.server de
     Python: escuchando en todas las interfaces, Windows pide permiso de
     firewall en cada arranque. */
  console.log(`\nLa app, con servidor:  http://localhost:${PUERTO}`);
  console.log(process.env.DATABASE_URL
    ? `Base: ${new URL(process.env.DATABASE_URL).hostname.split('.')[0]}`
    : 'Base: sin configurar (no hay .env). La app anda; /api/salud lo va a decir.');
  console.log('\nCtrl+C para parar.\n');
});

/* ------------------------------------------------------------
   La API
   ------------------------------------------------------------ */

async function atenderApi(funcion, peticionNode, respuestaNode, url) {
  // El cuerpo se junta entero antes de armar el Request. Los lotes de
  // operaciones son de kilobytes; no hace falta nada más sofisticado.
  const trozos = [];
  for await (const trozo of peticionNode) trozos.push(trozo);
  const cuerpo = trozos.length ? Buffer.concat(trozos) : undefined;

  const cabeceras = new Headers();
  for (const [k, v] of Object.entries(peticionNode.headers)) {
    if (typeof v === 'string') cabeceras.set(k, v);
  }
  /* La cabecera que Netlify pone y que el límite de intentos lee. Sin
     esto, todos los intentos locales compartirían la clave
     'ip:desconocida' y se bloquearían entre ellos. */
  cabeceras.set('x-nf-client-connection-ip', peticionNode.socket.remoteAddress ?? '127.0.0.1');

  const peticion = new Request(url, {
    method: peticionNode.method,
    headers: cabeceras,
    body: cuerpo,
  });

  /* El segundo argumento imita el contexto de una función v2. Se manda
     'dev' como contexto de deploy porque eso es exactamente lo que es —
     y /api/salud lo va a decir, que es la señal de que no estás mirando
     producción. */
  const respuesta = await funcion(peticion, {
    ip: peticionNode.socket.remoteAddress,
    deploy: { context: 'dev', id: 'local' },
  });

  respuestaNode.writeHead(respuesta.status, Object.fromEntries(respuesta.headers));
  respuestaNode.end(Buffer.from(await respuesta.arrayBuffer()));

  console.log(`${respuesta.status}  ${peticionNode.method} ${url.pathname}`);
}

/* ------------------------------------------------------------
   Los archivos
   ------------------------------------------------------------ */

async function atenderArchivo(url, respuestaNode) {
  /* normalize() antes de join() es lo que impide que un pedido a
     /../../.env se lleve la contraseña de la base. Es un servidor de
     desarrollo escuchando solo en localhost, pero la regla no cuesta
     nada y olvidarla es cómo se escriben los agujeros. */
  const pedido = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let ruta = join(RAIZ, pedido);

  try {
    if ((await stat(ruta)).isDirectory()) ruta = join(ruta, 'index.html');
  } catch {
    respuestaNode.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return respuestaNode.end('No existe: ' + pedido);
  }

  const contenido = await readFile(ruta);
  respuestaNode.writeHead(200, {
    'content-type': TIPOS[extname(ruta).toLowerCase()] ?? 'application/octet-stream',
    // Igual que _headers en producción: el navegador puede guardarlo,
    // pero tiene que preguntar si cambió antes de usarlo.
    'cache-control': 'no-cache',
  });
  respuestaNode.end(contenido);
}
