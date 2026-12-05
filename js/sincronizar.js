/* SINCRONIZAR.JS — subir la cola y bajar la cuenta.

   Una pasada:
     1. Sube la cola, en orden y en lotes.
     2. Si quedó vacía, baja la cuenta entera (GET /api/estado) y reemplaza
        la copia local. db.reemplazarCopia revisa la cola en la misma
        transacción: si entró algo mientras bajaba, no reemplaza y la
        próxima pasada lo intenta de nuevo.

   Corre al arrancar, cada 30 s, al volver la señal y apenas se escribe algo
   en la cola. Sin señal no pasa nada: la app sigue con su copia. */

import * as red from './red.js';
import * as db from './db.js';
import * as sesion from './sesion.js';
import * as operaciones from './operaciones.js';

const LOTE = 100;
const CADA = 30_000;
const ESPERAS = [15_000, 30_000, 60_000, 120_000];

const estado = {
  pendientes: 0,
  conSenal: null,     // null hasta la primera pasada
  alDia: false,       // la última pasada subió todo y bajó la cuenta
  error: null,        // texto para mostrar en rojo: algo que no se arregla solo
  sesionInvalida: false,  // el servidor no reconoce el token (equipo dado de baja)
  ultimaVez: null,    // ISO de la última pasada completa
};

// El seq de la última copia aplicada. Si el servidor contesta el mismo, no
// cambió nada y no hace falta reescribir la base ni repintar.
let ultimoSeq = null;

let enCurso = null;
let temporizador = null;
let fallos = 0;

const oyentesEstado = new Set();
const oyentesDatos = new Set();
export function alCambiar(fn) { oyentesEstado.add(fn); }
export function alBajar(fn) { oyentesDatos.add(fn); }
export const verEstado = () => ({ ...estado });

const avisar = () => oyentesEstado.forEach((fn) => fn());

// Una sola pasada a la vez: quien llama mientras hay una en curso, la espera.
export function sincronizar() {
  enCurso ??= unaPasada().finally(() => { enCurso = null; avisar(); });
  return enCurso;
}

async function unaPasada() {
  const token = await sesion.token();
  estado.pendientes = await operaciones.cuantasPendientes();
  if (!token) return false;

  try {
    if (!(await subir(token))) return false;
    if (estado.pendientes > 0) return false;
    return await bajar(token);
  } catch (err) {
    estado.alDia = false;
    if (red.esFalloDeRed(err)) {
      estado.conSenal = false;
    } else {
      estado.error = 'No se pudo sincronizar: ' + err.message;
    }
    return false;
  }
}

async function subir(token) {
  while (true) {
    const cola = await operaciones.pendientes();
    estado.pendientes = cola.length;
    if (cola.length === 0) return true;

    const lote = cola.slice(0, LOTE);
    const respuesta = await red.pedir('/api/operaciones', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ operaciones: lote.map(({ orden, ...op }) => op) }),
    });
    estado.conSenal = true;

    if (!respuesta.ok) {
      await rechazo(respuesta, lote);
      return false;
    }

    await operaciones.descartar(lote.map((o) => o.orden));
    estado.pendientes = await operaciones.cuantasPendientes();
    avisar();
  }
}

async function bajar(token) {
  const ruta = ultimoSeq == null ? '/api/estado' : `/api/estado?desde=${ultimoSeq}`;
  const respuesta = await red.pedir(ruta, {
    headers: { authorization: `Bearer ${token}` },
    espera: 30_000,
  });
  estado.conSenal = true;

  if (!respuesta.ok) {
    await rechazo(respuesta, []);
    return false;
  }

  const datos = await respuesta.json();
  if (!datos.sinCambios && datos.seq !== ultimoSeq) {
    const reemplazada = await db.reemplazarCopia({
      [db.STORES.BANDAS]: datos.bandas,
      [db.STORES.PRODUCTOS]: datos.productos,
      [db.STORES.VARIANTES]: datos.variantes,
      [db.STORES.PACKS]: datos.packs,
      [db.STORES.TURNOS]: datos.eventos,
      [db.STORES.VENTAS]: datos.ventas,
      [db.STORES.ITEMS]: datos.items,
      [db.STORES.MOVIMIENTOS]: datos.movimientos,
      [db.STORES.CAJA]: datos.caja,
    });
    if (!reemplazada) return false;   // entró algo a la cola: la próxima
    ultimoSeq = datos.seq;
    oyentesDatos.forEach((fn) => fn());
  }

  estado.alDia = true;
  estado.error = null;
  estado.sesionInvalida = false;
  estado.ultimaVez = new Date().toISOString();
  return true;
}

// 401: la sesión no vale. 400 y 413: el servidor rechaza una operación y la
// cola no avanza (un bug que hay que arreglar). 500 y 503: falla del
// servidor, se ve en rojo y se reintenta. 429: se reintenta sin avisar.
async function rechazo(respuesta, lote) {
  estado.alDia = false;
  const cuerpo = await respuesta.json().catch(() => null);
  // Los mensajes del servidor ya traen su punto final.
  const motivo = String(cuerpo?.error ?? `error ${respuesta.status}`).replace(/\.$/, '');

  if (respuesta.status === 401) {
    estado.sesionInvalida = true;
    estado.error = 'La sesión de este equipo ya no vale. Hay que volver a iniciar sesión.';
  } else if (respuesta.status === 400 || respuesta.status === 413) {
    const op = Number.isInteger(cuerpo?.indice) ? lote[cuerpo.indice] : null;
    estado.error = `El servidor rechazó ${op ? `una operación ${op.tipo}` : 'lo que mandó este equipo'}: `
      + `${motivo}. Lo guardado acá no se pierde, pero no sube hasta corregirlo.`;
  } else if (respuesta.status === 503) {
    estado.error = cuerpo?.error ?? 'El servidor no está listo. Se reintenta solo.';
  } else if (respuesta.status === 500) {
    estado.error = `El servidor falló: ${motivo}. Se reintenta solo.`;
  }
}

function programar(ms) {
  clearTimeout(temporizador);
  temporizador = setTimeout(ciclo, ms);
}

async function ciclo() {
  const bien = await sincronizar();
  fallos = bien ? 0 : fallos + 1;
  programar(bien ? CADA : ESPERAS[Math.min(fallos - 1, ESPERAS.length - 1)]);
}

// Pedir una pasada ya (después de escribir algo, al volver la señal).
function pronto() {
  programar(300);
}

export function arrancar() {
  if (temporizador) return;
  db.alEscribirCola(pronto);
  window.addEventListener('online', pronto);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pronto();
  });
  // Otra cuenta, o ninguna: la copia vieja no vale.
  sesion.alCambiar(() => { ultimoSeq = null; estado.error = null; estado.sesionInvalida = false; pronto(); });
  programar(0);
}
