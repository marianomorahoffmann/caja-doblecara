/* ============================================================
   APP.JS — Punto de entrada
   ------------------------------------------------------------
   Etapa 1: registrar el service worker, correr el diagnostico,
   avisar cuando hay una version nueva y manejar el boton de
   instalar.
   Etapa 2: el diagnostico ahora abre de verdad la base de datos.

   Organizacion del archivo:
     0. Referencias al DOM
     1. Service worker (registro y actualizaciones)
     2. Los chequeos, uno por funcion
     3. Orquestacion del diagnostico
     4. Renderizado
     5. Boton de instalar
     6. Arranque
   ============================================================ */

// La capa de datos (Etapa 2). El diagnostico la usa para confirmar
// que la base abre y su esquema se construye antes de un evento.
import { abrir } from './db.js';

// La pantalla de catalogo (Etapa 3). Se monta al arrancar y el router
// la muestra cuando se toca "Inventario".
import { montarVistaProductos } from './vista-productos.js';

// La pantalla de caja (Etapa 4): la venta.
import { montarVistaCaja } from './vista-caja.js';

// La pantalla de turno (Etapa 5): apertura, anulaciones y cierre de caja.
import { montarVistaTurno } from './vista-turno.js';

// La pantalla de datos (Etapa 6): exportación a Excel y respaldos.
import { montarVistaDatos } from './vista-datos.js';

// Respaldo automático a una carpeta real, cada 15 minutos.
import * as respaldoAuto from './respaldo-auto.js';

/* ------------------------------------------------------------
   0. REFERENCIAS AL DOM
   ------------------------------------------------------------
   Se buscan una sola vez, aca arriba. Repartir getElementById por
   todo el archivo funciona igual, pero deja escondido de que partes
   del HTML depende este codigo. Juntas, se leen de un vistazo.
   ------------------------------------------------------------ */

const elListaChecks = document.getElementById('checks');
const elStatus      = document.getElementById('status');
const elStatusTexto = document.getElementById('status-text');
const elBtnInstalar = document.getElementById('btn-install');
const elBanner      = document.getElementById('banner-actualizacion');
const elBtnUpdate   = document.getElementById('btn-actualizar');

/* ------------------------------------------------------------
   1. SERVICE WORKER
   ------------------------------------------------------------
   El service worker solo se puede registrar desde un "origen seguro":
   https:// o localhost. Desde file:// (doble clic al archivo) el
   navegador lo bloquea, y la app funciona igual pero sin modo offline
   garantizado.
   ------------------------------------------------------------ */

async function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return { ok: false, motivo: 'Este navegador no soporta service workers.' };
  }

  const registro = await navigator.serviceWorker.register('sw.js');

  // Enganchamos la deteccion de versiones nuevas antes de seguir.
  vigilarActualizaciones(registro);

  /* navigator.serviceWorker.controller es null en la primerisima carga:
     el service worker se instalo pero todavia no controla ESTA pagina.
     Si reportaramos el resultado ahora, diriamos "no listo" cuando en
     realidad falta medio segundo. Asi que esperamos a que tome control.

     El setTimeout es una red de seguridad: si por lo que sea el evento
     nunca llega, preferimos seguir con el diagnostico antes que dejar
     la pantalla colgada para siempre. */
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      setTimeout(resolve, 3000);
    });
  }

  return { ok: true };
}

/* ------------------------------------------------------------
   Deteccion de versiones nuevas.

   Como sw.js ya no llama a skipWaiting(), una version nueva se queda
   "esperando" en vez de tomar el control sola (el porque esta explicado
   en sw.js). Nos toca a nosotros avisarle al usuario y darle el boton.

   Hay dos momentos en que puede haber una version esperando:
     a) Ya estaba esperando cuando abrimos la app  -> registro.waiting
     b) Aparece mientras la app esta abierta       -> evento updatefound
   Cubrimos los dos.
   ------------------------------------------------------------ */

function vigilarActualizaciones(registro) {
  // Caso (a): habia una esperando desde antes.
  if (registro.waiting) mostrarBannerActualizacion(registro.waiting);

  // Caso (b): el navegador encontro un sw.js distinto y lo esta instalando.
  registro.addEventListener('updatefound', () => {
    const entrante = registro.installing;
    if (!entrante) return;

    entrante.addEventListener('statechange', () => {
      /* La condicion tiene dos partes y las dos hacen falta:
         - state === 'installed': ya termino de descargar y cachear todo.
         - controller existe: habia una version anterior controlando la
           pagina. Si no la hubiera, esto seria la primera instalacion
           y no hay nada que "actualizar" — mostrar el banner ahi seria
           confuso. */
      if (entrante.state === 'installed' && navigator.serviceWorker.controller) {
        mostrarBannerActualizacion(entrante);
      }
    });
  });
}

function mostrarBannerActualizacion(swEsperando) {
  elBanner.hidden = false;

  elBtnUpdate.addEventListener('click', () => {
    elBtnUpdate.disabled = true;
    elBtnUpdate.textContent = 'Actualizando…';

    /* Cuando el service worker nuevo tome el control, recargamos: solo
       asi la pagina queda con el HTML y el JS de la version nueva, sin
       mezclas.

       El listener se engancha aca adentro, y no al cargar la app, a
       proposito: en la primera visita 'controllerchange' tambien se
       dispara (cuando el primer service worker reclama la pagina), y si
       estuvieramos escuchando desde el arranque recargariamos sin
       motivo cada vez que alguien abre la app por primera vez. */
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      window.location.reload();
    }, { once: true });

    // Le pedimos al service worker que espera que saltee la espera.
    swEsperando.postMessage({ tipo: 'ACTIVAR_ACTUALIZACION' });
  }, { once: true });
}

/* ------------------------------------------------------------
   2. LOS CHEQUEOS
   ------------------------------------------------------------
   Cada uno es una funcion async independiente que devuelve
     { estado, titulo, detalle }   con estado: 'ok' | 'warn' | 'error'
   o bien null, si el chequeo no aplica en este navegador y no vale
   la pena ocupar una linea de la pantalla con el.

   Que sean funciones sueltas (en vez de un bloque largo) es lo que
   permite que un error en una no arrastre a las demas. Ver el punto 3.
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

async function verificarOffline() {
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

// IndexedDB es donde viven bandas, productos y ventas (Etapa 2).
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
    ? { estado: 'ok', titulo: 'Puede escribir archivos en una carpeta', detalle: 'Se podrá mantener un ventas.json actualizado automáticamente (Etapa 6).' }
    : { estado: 'warn', titulo: 'Sin escritura directa a carpeta', detalle: 'Este navegador no soporta File System Access. Los respaldos irán a la carpeta Descargas.' };
}

/* ------------------------------------------------------------
   3. ORQUESTACION DEL DIAGNOSTICO
   ------------------------------------------------------------
   La lista de pasos, en el orden en que se muestran. El titulo de acá
   es el que se ve mientras el chequeo esta corriendo y el que se usa
   si el chequeo explota; el resultado trae su propio titulo definitivo,
   que suele ser mas especifico ("¿Ventana de incógnito?").
   ------------------------------------------------------------ */

const PASOS = [
  { titulo: 'Origen de la aplicación',     ejecutar: verificarOrigen },
  { titulo: 'Modo offline',                ejecutar: verificarOffline },
  { titulo: 'Base de datos local',         ejecutar: verificarBaseDeDatos },
  { titulo: 'Protección de los datos',     ejecutar: verificarPersistencia },
  { titulo: 'Espacio de almacenamiento',   ejecutar: verificarEspacio },
  { titulo: 'Escritura de archivos',       ejecutar: verificarEscrituraArchivos },
];

async function correrDiagnostico() {
  /* Arrancamos con todos los pasos en estado 'pending' y los pintamos
     de inmediato. Sin esto la tarjeta se queda vacia hasta que termina
     el ultimo chequeo — y el de modo offline puede tardar hasta 3
     segundos. Tres segundos de pantalla en blanco en la app que revisas
     antes de salir a un evento se sienten como que algo se colgo. */
  const resultados = PASOS.map((paso) => ({
    estado: 'pending',
    titulo: paso.titulo,
    detalle: 'Comprobando…',
  }));
  pintarChecks(resultados);

  for (const [i, paso] of PASOS.entries()) {
    /* Cada chequeo va dentro de su propio try/catch, y esa es la parte
       importante de esta funcion.

       Varias de estas APIs pueden lanzar excepciones por motivos que no
       controlamos: politicas de empresa, perfiles restringidos,
       implementaciones distintas entre navegadores. Si una sola de ellas
       explotara sin red de contencion, la promesa se rechazaria, nunca
       se llamaria a pintarChecks, y el usuario se quedaria mirando una
       tarjeta vacia con "Iniciando…".

       Ese es el peor final posible para esta pantalla: la unica cuyo
       trabajo es avisarte que algo anda mal, callandose justo cuando
       algo anda mal. Aislando cada paso, un chequeo roto se reporta
       como un chequeo roto y los otros cinco siguen funcionando. */
    try {
      resultados[i] = await paso.ejecutar();
    } catch (err) {
      resultados[i] = {
        estado: 'error',
        titulo: paso.titulo,
        detalle: `No se pudo comprobar: ${err.message}`,
      };
    }

    // Repintamos despues de cada paso, asi la lista se va completando
    // a la vista en vez de aparecer toda junta al final.
    pintarChecks(resultados);
  }

  return resultados;
}

/* ------------------------------------------------------------
   4. RENDERIZADO
   ------------------------------------------------------------ */

const ICONOS = { ok: '✓', warn: '!', error: '✕', pending: '·' };

function pintarChecks(resultados) {
  elListaChecks.innerHTML = '';   // limpia el contenido previo

  // Los chequeos que devolvieron null no aplican en este navegador.
  for (const check of resultados.filter(Boolean)) {
    const li = document.createElement('li');
    li.className = 'check';
    li.dataset.state = check.estado;   // el CSS lee esto para elegir el color

    /* textContent en vez de innerHTML: evita que un texto con < o >
       se interprete como HTML. Aca el contenido es nuestro, pero varios
       detalles incluyen mensajes de error del navegador (err.message),
       que no controlamos. Es la costumbre correcta y no cuesta nada. */
    const icono = document.createElement('span');
    icono.className = 'check-icon';
    icono.textContent = ICONOS[check.estado];

    const titulo = document.createElement('div');
    titulo.className = 'check-title';
    titulo.textContent = check.titulo;

    const detalle = document.createElement('div');
    detalle.className = 'check-detail';
    detalle.textContent = check.detalle;

    const body = document.createElement('div');
    body.className = 'check-body';
    body.append(titulo, detalle);

    li.append(icono, body);
    elListaChecks.append(li);
  }
}

function actualizarEstadoGlobal(resultados) {
  const checks = resultados.filter(Boolean);
  const hayError = checks.some((c) => c.estado === 'error');
  const hayWarn  = checks.some((c) => c.estado === 'warn');

  if (hayError) {
    elStatus.dataset.state = 'error';
    elStatusTexto.textContent = 'Revisar diagnóstico';
  } else if (hayWarn) {
    elStatus.dataset.state = 'warn';
    elStatusTexto.textContent = 'Funcional con advertencias';
  } else {
    elStatus.dataset.state = 'ok';
    elStatusTexto.textContent = 'Listo para operar';
  }
}

/* ------------------------------------------------------------
   5. BOTON DE INSTALAR
   ------------------------------------------------------------
   El evento 'beforeinstallprompt' lo captura un script inline en el
   <head> de index.html, porque Chrome lo dispara una sola vez y este
   modulo podria no estar cargado todavia. Aca solo recogemos lo que
   ese script haya guardado.

   No se puede llamar a prompt() por las nuestras: el navegador exige
   que haya de por medio una interaccion real del usuario, y por eso
   guardamos el evento y lo usamos recien en el click.
   ------------------------------------------------------------ */

function prepararBotonInstalar() {
  const mostrar = () => { elBtnInstalar.hidden = false; };

  // Puede haber llegado antes que este modulo, o puede llegar despues.
  if (window.__eventoInstalacion) mostrar();
  window.addEventListener('instalacion-disponible', mostrar);

  elBtnInstalar.addEventListener('click', async () => {
    const evento = window.__eventoInstalacion;
    if (!evento) return;

    evento.prompt();
    await evento.userChoice;

    // El evento sirve una sola vez: usado o descartado, ya no vale.
    // Si el usuario dijo que no, Chrome vuelve a dispararlo mas adelante
    // por su cuenta, y el listener de arriba mostrara el boton de nuevo.
    window.__eventoInstalacion = null;
    elBtnInstalar.hidden = true;
  });
}

/* ------------------------------------------------------------
   6. NAVEGACION ENTRE VISTAS (router)
   ------------------------------------------------------------
   Un router minimo. Cada boton de la nav tiene data-view, y cada
   <section class="view"> tiene el data-view que le corresponde.
   Mostrar una vista es ocultar las demas con el atributo 'hidden'.

   Es "router" en memoria: no toca la URL. Para una caja instalada
   como app alcanza; si algun dia quisieramos que el boton "atras"
   navegara entre pantallas, se cambiaria por rutas con hash (#caja),
   que tambien funcionan offline.

   Recibe 'alEntrar': un objeto { nombreVista: funcion } con acciones
   a correr cuando se entra a esa vista (típicamente, refrescar sus
   datos). Asi la pantalla de productos vuelve a leer la base cada vez
   que se la visita, sin acoplar el router a lo que hace cada vista.
   ------------------------------------------------------------ */

function configurarNavegacion(alEntrar = {}) {
  const botones = [...document.querySelectorAll('.nav-btn')];
  const vistas = [...document.querySelectorAll('.view')];

  function mostrar(nombre) {
    for (const vista of vistas) {
      vista.hidden = vista.dataset.view !== nombre;
    }
    for (const boton of botones) {
      const activo = boton.dataset.view === nombre;
      boton.classList.toggle('is-active', activo);
      // aria-current le dice al lector de pantalla cual es la vista actual.
      if (activo) boton.setAttribute('aria-current', 'page');
      else boton.removeAttribute('aria-current');
    }
    alEntrar[nombre]?.();
  }

  for (const boton of botones) {
    boton.addEventListener('click', () => {
      if (!boton.disabled) mostrar(boton.dataset.view);
    });
  }
}

/* ------------------------------------------------------------
   7. ARRANQUE
   ------------------------------------------------------------ */

async function iniciar() {
  prepararBotonInstalar();

  // Monta las pantallas y cablea el router para que cada una refresque
  // sus datos al entrar (la caja necesita el stock al día; el inventario
  // puede haber cambiado desde otra pantalla).
  const vistaProductos = montarVistaProductos(document.querySelector('.view[data-view="productos"]'));
  const vistaCaja = montarVistaCaja(document.querySelector('.view[data-view="caja"]'));
  const vistaTurno = montarVistaTurno(document.querySelector('.view[data-view="turno"]'));
  const vistaDatos = montarVistaDatos(document.querySelector('.view[data-view="datos"]'));
  configurarNavegacion({
    productos: vistaProductos.refrescar,
    caja: vistaCaja.refrescar,
    turno: vistaTurno.refrescar,
    datos: vistaDatos.refrescar,
  });

  /* Arranca el reloj del respaldo automático. No se espera (await): si la
     carpeta ya no tiene permiso o el navegador no lo soporta, no debe
     retrasar el arranque de la app ni romper nada. */
  respaldoAuto.iniciar().catch((err) => console.warn('Respaldo automático:', err));

  const resultados = await correrDiagnostico();
  actualizarEstadoGlobal(resultados);
}

/* Ultima red de seguridad. correrDiagnostico ya aisla cada chequeo, asi
   que llegar aca significaria un error en nuestro propio codigo de
   render. Aun asi, mejor dejar constancia en pantalla que quedarse
   mudo: en un evento nadie va a abrir la consola del navegador. */
iniciar().catch((err) => {
  elStatus.dataset.state = 'error';
  elStatusTexto.textContent = 'Error al iniciar';
  console.error('Fallo el arranque de la app:', err);
});
