/* DIAGNOSTICO.JS — ¿puede este equipo funcionar sin internet?

   Seis chequeos: origen seguro, service worker, base local, persistencia,
   espacio y servidor. Un 'error' enciende la franja roja de arriba. */


import { abrir } from './db.js';
import { el } from './ui.js';
import * as instalar from './instalar.js';
import * as red from './red.js';

// Los chequeos se miran en Configuración, pero corren al arrancar: el de
// 'offline' es el que registra el service worker.
const esArchivoLocal = () => location.protocol === 'file:';

async function verificarOrigen() {
  if (esArchivoLocal()) {
    return {
      estado: 'warn',
      titulo: 'Modo archivo local (file://)',
      detalle: 'Funciona, pero sin instalación ni garantía offline. Para el modo completo, publica la carpeta en una URL https y ábrela desde ahí.',
    };
  }

  if (window.isSecureContext) {
    return { estado: 'ok', titulo: 'Origen seguro', detalle: location.origin };
  }

  return {
    estado: 'error',
    titulo: 'Origen no seguro',
    detalle: 'Se necesita https para que funcione el modo offline.',
  };
}

async function verificarOffline(registrarServiceWorker) {
  if (esArchivoLocal()) {
    return {
      estado: 'warn',
      titulo: 'Modo offline no garantizado',
      detalle: 'Los service workers no funcionan desde file://.',
    };
  }

  const sw = await registrarServiceWorker();

  return sw.ok
    ? { estado: 'ok', titulo: 'Modo offline activo', detalle: 'Los archivos están copiados localmente. Puedes desconectar internet.' }
    : { estado: 'error', titulo: 'Modo offline no disponible', detalle: sw.motivo };
}

async function verificarBaseDeDatos() {
  if (!('indexedDB' in window)) {
    return { estado: 'error', titulo: 'Sin base de datos local', detalle: 'IndexedDB no disponible. Suele pasar en modo incógnito o al abrir desde file:// en Chrome.' };
  }

  try {
    const db = await abrir();
    const almacenes = db.objectStoreNames.length;
    return {
      estado: 'ok',
      titulo: 'Base de datos local lista',
      detalle: `Esquema abierto: ${almacenes} almacenes (${db.name} v${db.version}).`,
    };
  } catch (err) {
    return { estado: 'error', titulo: 'No se pudo abrir la base de datos', detalle: err.message };
  }
}

async function verificarPersistencia() {
  if (!navigator.storage?.persist) {
    return {
      estado: 'warn',
      titulo: 'Datos sin protección reforzada',
      detalle: 'La API de persistencia no está disponible en este contexto. Los datos igual persisten, pero el navegador podría borrarlos si se queda sin espacio.',
    };
  }

  if (await navigator.storage.persisted()) {
    return { estado: 'ok', titulo: 'Datos protegidos contra borrado automático', detalle: 'Permiso ya concedido anteriormente.' };
  }

  return await navigator.storage.persist()
    ? { estado: 'ok', titulo: 'Datos protegidos contra borrado automático', detalle: 'Permiso concedido.' }
    : { estado: 'warn', titulo: 'Datos sin protección reforzada', detalle: 'El navegador no lo concedió. Los datos igual persisten, pero podría borrarlos si se queda sin espacio.' };
}

async function verificarEspacio() {
  if (!navigator.storage?.estimate) return null;

  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  const usadoMB = (usage / 1024 / 1024).toFixed(1);
  const totalMB = (quota / 1024 / 1024).toFixed(0);

  const posibleIncognito = quota > 0 && quota < 150 * 1024 * 1024;

  return posibleIncognito
    ? { estado: 'warn', titulo: '¿Ventana de incógnito?', detalle: `Solo hay ${totalMB} MB disponibles. En incógnito los datos se borran al cerrar. Abre la app en una ventana normal.` }
    : { estado: 'ok', titulo: 'Espacio de almacenamiento', detalle: `${usadoMB} MB usados de ${totalMB} MB disponibles.` };
}

// Sin servidor no es un error: se vende igual. Por eso nunca devuelve
// 'error', que encendería la franja roja sobre la pantalla de venta.
async function verificarServidor() {
  const simulacion = red.modoDePrueba();
  const salud = await red.salud();

  if (!salud) {
    return {
      estado: 'warn',
      titulo: 'El servidor no responde',
      detalle: simulacion
        ? `Es a propósito: la URL trae ?red=${simulacion}. Recarga sin ese parámetro para probar la red de verdad.`
        : 'Puede que no haya señal. Se vende, se cierra y se imprime igual; lo único que no va a haber es sincronización.',
    };
  }

  if (salud.base !== 'viva') {
    return {
      estado: 'warn',
      titulo: 'El servidor responde, su base no',
      detalle: salud.base === 'sin configurar'
        ? 'Al servidor le falta la variable DATABASE_URL. Es un problema de configuración, no del equipo.'
        : 'Postgres no contesta. Se vende igual; lo que no va a haber es sincronización.',
    };
  }

  return {
    estado: 'ok',
    titulo: 'El servidor responde',
    detalle: salud.entorno === 'production'
      ? 'Su base de datos también.'
      : `Su base de datos también. Ojo: entorno «${salud.entorno}», que no usa la base de producción.`,
  };
}

const PASOS = [
  { id: 'origen',       titulo: 'Origen de la aplicación',     ejecutar: verificarOrigen },
  { id: 'offline',      titulo: 'Modo offline',                ejecutar: verificarOffline },
  { id: 'base',         titulo: 'Base de datos local',         ejecutar: verificarBaseDeDatos },
  { id: 'persistencia', titulo: 'Protección de los datos',     ejecutar: verificarPersistencia },
  { id: 'espacio',      titulo: 'Espacio de almacenamiento',   ejecutar: verificarEspacio },
  { id: 'servidor',     titulo: 'Servidor de sincronización',  ejecutar: verificarServidor },
];

export async function correr({ registrarServiceWorker, alAvanzar } = {}) {
  const resultados = PASOS.map((paso) => ({
    id: paso.id,
    estado: 'pending',
    titulo: paso.titulo,
    detalle: 'Comprobando…',
  }));
  alAvanzar?.(resultados);

  for (const [i, paso] of PASOS.entries()) {
    try {
      const salida = await paso.ejecutar(registrarServiceWorker);
      resultados[i] = salida ? { id: paso.id, ...salida } : null;
    } catch (err) {
      resultados[i] = {
        id: paso.id,
        estado: 'error',
        titulo: paso.titulo,
        detalle: `No se pudo comprobar: ${err.message}`,
      };
    }

    alAvanzar?.(resultados);
  }

  return resultados;
}

export function hayError(resultados) {
  return (resultados ?? []).filter(Boolean).some((c) => c.estado === 'error');
}

const ICONOS = { ok: '✓', warn: '!', error: '✕', pending: '·' };

export function bloque(resultados) {
  const lista = el('ul', { class: 'checks' }, (resultados ?? []).filter(Boolean).map((check) =>
    el('li', { class: 'check', 'data-state': check.estado }, [
      el('span', { class: 'check-icon', text: ICONOS[check.estado] }),
      el('div', { class: 'check-body' }, [
        el('div', { class: 'check-title', text: check.titulo }),
        el('div', { class: 'check-detail', text: check.detalle }),
      ]),
    ])));

  return el('div', { class: 'tarjeta bloque' }, [
    el('h3', { class: 'form-titulo', text: 'Estado de la aplicación' }),
    lista,
    instalar.disponible()
      ? el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn btn-primary', text: 'Instalar aplicación', onclick: () => instalar.pedir() }),
        ])
      : null,
    instalar.iphoneSinInstalar() ? el('p', { class: 'ayuda', text: instalar.PASOS_IPHONE }) : null,
  ]);
}
