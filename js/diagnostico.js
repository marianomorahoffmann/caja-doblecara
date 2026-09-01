/* ============================================================
   DIAGNOSTICO.JS — ¿puede esta app funcionar sin internet?
   ------------------------------------------------------------
   Siete chequeos que confirman que la app va a aguantar un evento
   sin señal: el origen, el service worker, la base de datos, la
   proteccion contra borrado, el espacio, la escritura a carpeta y
   —el unico que necesita internet— si el servidor responde.

   Vive en el panel de Configuracion, junto a los respaldos: es lo
   que se revisa ANTES de salir, no mientras se vende. Antes ocupaba
   un boton permanente en el encabezado, en la barra que compite por
   el alto de la pantalla donde se cobra.

   Pero se CORRE al arrancar, no al abrir el panel. Dos razones:
   registrar el service worker es uno de los chequeos (o sea, es lo
   que enciende el modo offline), y si algo falla queremos saberlo
   sin que nadie tenga que ir a buscarlo.

   El registro del service worker no vive aca: lo hace app.js, que
   ademas maneja el aviso de version nueva. Llega como dependencia
   (registrarServiceWorker) para no partir esa logica en dos.
   ============================================================ */

// La capa de datos. El diagnostico la usa para confirmar que la base
// abre y su esquema se construye antes de un evento.
import { abrir } from './db.js';
import { el } from './ui.js';
import * as instalar from './instalar.js';
import * as red from './red.js';

/* ------------------------------------------------------------
   1. LOS CHEQUEOS
   ------------------------------------------------------------
   Cada uno es una funcion async independiente que devuelve
     { estado, titulo, detalle }   con estado: 'ok' | 'warn' | 'error'
   o bien null, si el chequeo no aplica en este navegador y no vale
   la pena ocupar una linea de la pantalla con el.

   Que sean funciones sueltas (en vez de un bloque largo) es lo que
   permite que un error en una no arrastre a las demas. Ver el punto 2.
   ------------------------------------------------------------ */

// Desde file:// varias APIs directamente no existen. Vale la pena
// distinguirlo porque el mensaje util es distinto: no esta "roto",
// esta abierto de la forma equivocada.
const esArchivoLocal = () => location.protocol === 'file:';

async function verificarOrigen() {
  if (esArchivoLocal()) {
    return {
      estado: 'warn',
      titulo: 'Modo archivo local (file://)',
      detalle: 'Funciona, pero sin instalación ni garantía offline. Para el modo completo, publica la carpeta en una URL https y ábrela desde ahí.',
    };
  }

  // isSecureContext es true en https:// y tambien en localhost, que es
  // la excepcion que hace posible desarrollar sin certificados.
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

// IndexedDB es donde viven bandas, productos y ventas.
// No basta con que la API exista: la abrimos de verdad, porque abrir
// es lo que dispara la construccion del esquema (los 6 almacenes). Si
// el esquema estuviera roto, es aca donde queremos enterarnos —en la
// pantalla de diagnostico— y no a mitad de una venta.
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

/* Por defecto el navegador puede borrar los datos de un sitio si necesita
   espacio ("best effort"). persist() le pide que los trate como permanentes.
   Chrome normalmente lo concede sin preguntar si la PWA esta instalada. */
async function verificarPersistencia() {
  if (!navigator.storage?.persist) {
    return {
      estado: 'warn',
      titulo: 'Datos sin protección reforzada',
      detalle: 'La API de persistencia no está disponible en este contexto. Los datos igual persisten, pero el navegador podría borrarlos si se queda sin espacio.',
    };
  }

  // Si ya fue concedido antes, no volvemos a pedirlo.
  if (await navigator.storage.persisted()) {
    return { estado: 'ok', titulo: 'Datos protegidos contra borrado automático', detalle: 'Permiso ya concedido anteriormente.' };
  }

  return await navigator.storage.persist()
    ? { estado: 'ok', titulo: 'Datos protegidos contra borrado automático', detalle: 'Permiso concedido.' }
    : { estado: 'warn', titulo: 'Datos sin protección reforzada', detalle: 'El navegador no lo concedió. Los datos igual persisten, pero podría borrarlos si se queda sin espacio.' };
}

async function verificarEspacio() {
  // Devolver null hace que este chequeo no aparezca en la lista. Es
  // preferible a mostrar "no se pudo medir": no es un problema que el
  // usuario pueda accionar, solo ruido en una pantalla de diagnostico.
  if (!navigator.storage?.estimate) return null;

  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  const usadoMB = (usage / 1024 / 1024).toFixed(1);
  const totalMB = (quota / 1024 / 1024).toFixed(0);

  // Una cuota sospechosamente chica suele delatar modo incognito, y ahi
  // los datos se pierden al cerrar la ventana. Barato de detectar y caro
  // de descubrir tarde.
  const posibleIncognito = quota > 0 && quota < 150 * 1024 * 1024;

  return posibleIncognito
    ? { estado: 'warn', titulo: '¿Ventana de incógnito?', detalle: `Solo hay ${totalMB} MB disponibles. En incógnito los datos se borran al cerrar. Abre la app en una ventana normal.` }
    : { estado: 'ok', titulo: 'Espacio de almacenamiento', detalle: `${usadoMB} MB usados de ${totalMB} MB disponibles.` };
}

async function verificarEscrituraArchivos() {
  return 'showDirectoryPicker' in window
    ? { estado: 'ok', titulo: 'Puede escribir archivos en una carpeta', detalle: 'Elige una carpeta más abajo y la app guardará ahí un respaldo cada 15 minutos.' }
    : { estado: 'warn', titulo: 'Sin escritura directa a carpeta', detalle: 'Este navegador no soporta File System Access. Los respaldos irán a la carpeta Descargas.' };
}

/* ------------------------------------------------------------
   ¿Responde el servidor?
   ------------------------------------------------------------
   El septimo chequeo, y el unico que necesita internet. Va ultimo a
   proposito: los otros seis contestan "¿aguanta un evento sin señal?",
   que es la pregunta importante, y ninguno tiene por que esperar a
   este.

   NUNCA DEVUELVE 'error', y eso no es un descuido. Un servidor muerto
   es una DEGRADACION, no un desastre (SINCRONIZACION.md §4.24): la app
   vende, cierra, imprime el informe y respalda a la carpeta exactamente
   como siempre. Lo que se pierde es la sincronizacion, nunca el evento.
   Y como el estado 'error' es lo que enciende la franja roja de arriba
   de todo (ver app.js), reportarlo asi pondria un cartel de alarma
   sobre la pantalla donde se cobra por algo que no impide cobrar.

   Los tres desenlaces dicen cosas distintas y a personas distintas:
   nadie contesta (puede que no haya señal), contesta pero su base no
   (hay que ir a despertar Postgres), o esta todo bien.
   ------------------------------------------------------------ */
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
      /* El entorno solo se nombra cuando NO es el normal. Como la
         DATABASE_URL tiene un valor distinto por contexto, un preview
         habla con otra base — y esa es la clase de cosa que hay que ver
         antes de hacer algo grande, no una linea que se lee cincuenta
         veces sin querer decir nada. */
      ? 'Su base de datos también.'
      : `Su base de datos también. Ojo: entorno «${salud.entorno}», que no usa la base de producción.`,
  };
}

/* ------------------------------------------------------------
   2. ORQUESTACION
   ------------------------------------------------------------
   La lista de pasos, en el orden en que se muestran. El titulo de acá
   es el que se ve mientras el chequeo esta corriendo y el que se usa
   si el chequeo explota; el resultado trae su propio titulo definitivo,
   que suele ser mas especifico ("¿Ventana de incógnito?").
   ------------------------------------------------------------ */

/* El 'id' no se muestra: es el nombre estable de cada chequeo. Hace
   falta porque el titulo NO lo es —el mismo chequeo dice 'Espacio de
   almacenamiento' o '¿Ventana de incógnito?' segun como le vaya— y
   porque hay codigo que necesita señalar un chequeo puntual sin
   depender de una cadena que se escribio para leerse. Lo usa el latido,
   que descarta el del servidor antes de reportar (js/latido.js). */
const PASOS = [
  { id: 'origen',       titulo: 'Origen de la aplicación',     ejecutar: verificarOrigen },
  { id: 'offline',      titulo: 'Modo offline',                ejecutar: verificarOffline },
  { id: 'base',         titulo: 'Base de datos local',         ejecutar: verificarBaseDeDatos },
  { id: 'persistencia', titulo: 'Protección de los datos',     ejecutar: verificarPersistencia },
  { id: 'espacio',      titulo: 'Espacio de almacenamiento',   ejecutar: verificarEspacio },
  { id: 'archivos',     titulo: 'Escritura de archivos',       ejecutar: verificarEscrituraArchivos },
  { id: 'servidor',     titulo: 'Servidor de sincronización',  ejecutar: verificarServidor },
];

/* alAvanzar se llama despues de cada paso con la lista completa. Sin
   eso, quien tenga el panel abierto no ve nada hasta que termina el
   ultimo chequeo — y el de modo offline puede tardar hasta 3 segundos.
   Con eso, la lista arranca entera en "Comprobando…" y se va
   completando a la vista. */
export async function correr({ registrarServiceWorker, alAvanzar } = {}) {
  const resultados = PASOS.map((paso) => ({
    id: paso.id,
    estado: 'pending',
    titulo: paso.titulo,
    detalle: 'Comprobando…',
  }));
  alAvanzar?.(resultados);

  for (const [i, paso] of PASOS.entries()) {
    /* Cada chequeo va dentro de su propio try/catch, y esa es la parte
       importante de esta funcion.

       Varias de estas APIs pueden lanzar excepciones por motivos que no
       controlamos: politicas de empresa, perfiles restringidos,
       implementaciones distintas entre navegadores. Si una sola de ellas
       explotara sin red de contencion, la promesa se rechazaria, nunca
       se pintaria la lista, y el usuario se quedaria mirando una tarjeta
       vacia.

       Ese es el peor final posible para esta pantalla: la unica cuyo
       trabajo es avisarte que algo anda mal, callandose justo cuando
       algo anda mal. Aislando cada paso, un chequeo roto se reporta
       como un chequeo roto y los otros cinco siguen funcionando. */
    try {
      /* El id lo pone la orquestacion y no cada chequeo: un chequeo
         contesta como le fue, no como se llama. Y asi ninguno se puede
         olvidar de ponerlo. El null sigue siendo null —ese chequeo no
         aplica en este navegador y no ocupa una linea. */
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

  ultimo = resultados;
  return resultados;
}

/* El ultimo resultado completo, para quien lo necesite sin volver a
   correr los chequeos.

   Lo usa el latido (js/latido.js), que le reporta al servidor como esta
   este equipo. Rehacer el diagnostico cada cinco minutos para eso seria
   registrar el service worker de nuevo, volver a medir el espacio y
   —lo mas absurdo— preguntar por red si el servidor responde, adentro
   de una peticion que ya llego al servidor.

   Se anota solo cuando termina entero: una lista a medias reportaria
   como 'pending' chequeos que ya iban a contestar.

   Null mientras no haya corrido nunca, que es lo unico honesto: es un
   dato que todavia no existe, no un equipo sin problemas. */
let ultimo = null;
export const ultimoResultado = () => ultimo;

// Los chequeos que devolvieron null no aplican en este navegador.
export function hayError(resultados) {
  return (resultados ?? []).filter(Boolean).some((c) => c.estado === 'error');
}

/* ------------------------------------------------------------
   3. EL BLOQUE EN PANTALLA
   ------------------------------------------------------------ */

const ICONOS = { ok: '✓', warn: '!', error: '✕', pending: '·' };

/* El boton de instalar va con el diagnostico porque es de la misma
   familia: cosas que se hacen una vez, antes de empezar a usar la app.
   La oferta principal esta en la vista de Eventos, que es lo primero
   que se ve; este es el segundo lugar donde buscarla.

   Toda la mecanica (el evento guardado, el prompt) vive en
   js/instalar.js, porque la comparten las dos pantallas. */
export function bloque(resultados) {
  const lista = el('ul', { class: 'checks' }, (resultados ?? []).filter(Boolean).map((check) =>
    el('li', { class: 'check', 'data-state': check.estado }, [
      el('span', { class: 'check-icon', text: ICONOS[check.estado] }),
      el('div', { class: 'check-body' }, [
        /* text (o sea textContent) y no HTML: varios detalles incluyen
           mensajes de error del navegador, que no controlamos. */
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
  ]);
}
