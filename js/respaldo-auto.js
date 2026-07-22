/* ============================================================
   RESPALDO-AUTO.JS — Copia automática a una carpeta real
   ------------------------------------------------------------
   El problema que resuelve: los datos viven en IndexedDB, dentro del
   navegador. Si alguien limpia los datos del sitio, cambia de perfil o
   el notebook se muere, se pierde el evento entero. El respaldo manual
   existe, pero depende de que alguien se acuerde de apretar el botón —
   y en pleno evento nadie se acuerda.

   Cómo funciona: con File System Access (Chrome/Edge) el usuario elige
   UNA VEZ una carpeta, y la app escribe ahí un .json cada 15 minutos.

   Dos detalles que hacen que esto sea usable y no una molestia:

   1. El permiso a la carpeta se guarda en IndexedDB (un
      FileSystemDirectoryHandle se puede clonar y guardar), así que
      sobrevive a recargas y a cerrar la app. No hay que elegir la
      carpeta cada vez.
   2. El navegador igual puede pedir confirmación después de reiniciar.
      Eso exige un gesto del usuario, así que no se puede hacer solo: la
      pantalla de Datos muestra un botón "Reactivar" cuando pasa.

   Un archivo por día (respaldo-caja-2026-07-21.json): se sobrescribe
   durante la jornada, pero el evento de ayer queda intacto. Si los datos
   de hoy se corrompen, no se llevan puesto lo anterior.
   ============================================================ */

import * as db from './db.js';
import * as exportar from './exportar.js';

const CLAVE_CARPETA = 'carpetaRespaldo';
const CLAVE_ULTIMO  = 'ultimoRespaldo';

const INTERVALO_MS = 15 * 60 * 1000;   // 15 minutos

let carpeta = null;          // FileSystemDirectoryHandle
let ultimo = null;           // ISO del último respaldo escrito
let ultimoContenido = null;  // para no reescribir si nada cambió
let temporizador = null;
const oyentes = new Set();   // la vista se suscribe para repintar

// ¿El navegador permite escribir en una carpeta? (Chrome/Edge sí; Firefox no)
export const soportado = () => 'showDirectoryPicker' in window;

/* ------------------------------------------------------------
   Estado, para que la pantalla sepa qué mostrar
   ------------------------------------------------------------ */

export async function estado() {
  if (!soportado()) return { modo: 'no-soportado' };
  if (!carpeta) return { modo: 'sin-carpeta' };

  // 'granted' = podemos escribir en silencio. 'prompt' = hay que pedirlo
  // de nuevo, y eso necesita un click del usuario.
  const permiso = await carpeta.queryPermission({ mode: 'readwrite' });
  return {
    modo: permiso === 'granted' ? 'activo' : 'sin-permiso',
    carpeta: carpeta.name,
    ultimo,
  };
}

export function alCambiar(fn) {
  oyentes.add(fn);
  return () => oyentes.delete(fn);
}

function avisar() {
  for (const fn of oyentes) fn();
}

/* ------------------------------------------------------------
   Configuración
   ------------------------------------------------------------ */

// Recupera la carpeta guardada. Solo la usa iniciar(), acá abajo.
async function cargar() {
  if (!soportado()) return;
  try {
    carpeta = (await db.leerConfig(CLAVE_CARPETA)) ?? null;
    ultimo = (await db.leerConfig(CLAVE_ULTIMO)) ?? null;
  } catch {
    carpeta = null;
  }
}

/* Abre el selector de carpetas y guarda la elegida. Tiene que llamarse
   desde un click: el navegador no deja abrir el selector por las nuestras. */
export async function elegirCarpeta() {
  if (!soportado()) throw new Error('Este navegador no permite escribir en una carpeta.');

  // Si el usuario cancela, showDirectoryPicker lanza AbortError: no es un
  // error que haya que mostrar, simplemente no eligió nada.
  let elegida;
  try {
    elegida = await window.showDirectoryPicker({ id: 'respaldo-caja', mode: 'readwrite' });
  } catch (err) {
    if (err.name === 'AbortError') return null;
    throw err;
  }

  carpeta = elegida;
  await db.guardarConfig(CLAVE_CARPETA, carpeta);
  ultimoContenido = null;          // forzar la primera escritura
  await respaldarAhora();          // dejar una copia de inmediato
  avisar();
  return carpeta.name;
}

// Vuelve a pedir permiso sobre la carpeta ya elegida (necesita un click).
export async function reactivar() {
  if (!carpeta) return false;
  const permiso = await carpeta.requestPermission({ mode: 'readwrite' });
  if (permiso === 'granted') {
    ultimoContenido = null;
    await respaldarAhora();
  }
  avisar();
  return permiso === 'granted';
}

/* ------------------------------------------------------------
   Escritura
   ------------------------------------------------------------ */

export async function respaldarAhora() {
  if (!carpeta) return { ok: false, motivo: 'No hay carpeta elegida.' };

  const permiso = await carpeta.queryPermission({ mode: 'readwrite' });
  if (permiso !== 'granted') return { ok: false, motivo: 'Falta volver a dar permiso a la carpeta.' };

  const respaldo = await exportar.respaldoCompleto();
  const contenido = JSON.stringify(respaldo, null, 2);

  /* Si nada cambió desde la última copia, no reescribimos. Evita tocar
     el archivo cada 15 minutos cuando la caja está quieta. La comparación
     ignora la fecha de exportación, que cambia siempre. */
  const huella = contenido.replace(/"exportadoEl": "[^"]*"/, '');
  if (huella === ultimoContenido) return { ok: true, sinCambios: true };

  /* El mismo nombre que usa el respaldo manual (exportar.nombreConFecha),
     y no una copia local de la convención: si mañana cambia el formato del
     nombre, los dos respaldos tienen que seguir cayendo en el mismo archivo.

     Va en hora LOCAL. Con la fecha en UTC el archivo del día cambiaba a las
     20:00 de Chile, o sea a mitad del evento: una tocata de 19:00 a 01:00
     terminaba partida en dos archivos. */
  const nombre = exportar.nombreConFecha('respaldo-caja', 'json');

  const archivo = await carpeta.getFileHandle(nombre, { create: true });
  const escritor = await archivo.createWritable();
  await escritor.write(contenido);
  await escritor.close();

  ultimoContenido = huella;
  ultimo = new Date().toISOString();
  await db.guardarConfig(CLAVE_ULTIMO, ultimo);
  avisar();

  return { ok: true, archivo: nombre };
}

/* ------------------------------------------------------------
   Arranque
   ------------------------------------------------------------ */

/* Deja andando el reloj. Cada tanto intenta respaldar; si no hay carpeta
   o falta el permiso, no hace nada y no molesta. Los errores se registran
   pero no rompen la app: un respaldo que falla no puede tumbar la caja en
   medio de una venta. */
export async function iniciar() {
  if (!soportado()) return;
  await cargar();

  if (temporizador) clearInterval(temporizador);
  temporizador = setInterval(() => {
    respaldarAhora().catch((err) => console.warn('Respaldo automático falló:', err));
  }, INTERVALO_MS);

  // Una copia al arrancar, si el permiso sigue vigente.
  respaldarAhora().catch(() => {});
  avisar();
}
