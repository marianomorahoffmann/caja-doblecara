/* ============================================================
   APP.JS — Punto de entrada
   ------------------------------------------------------------
   Arranca todo: registra el service worker, monta las pantallas,
   decide en cuál empezar, y dispara el diagnostico que confirma que
   la app puede funcionar sin internet.

   Organizacion del archivo:
     0. Referencias al DOM
     1. Service worker (registro y actualizaciones)
     2. Avisos de error
     3. El panel de configuracion
     4. Router de fases
     5. Arranque
   ============================================================ */

import { el } from './ui.js';
import * as turnos from './turnos.js';

/* Las pantallas, una por fase del proceso, mas la puerta:
     login      — sin cuenta no se entra (§4.9). No es una fase: es la
                  condicion para que haya alguna.
     eventos    — abrir uno nuevo y revisar los anteriores
     caja       — la venta (pantalla principal mientras hay evento abierto)
     ventas     — historial y anulaciones del evento en curso
     inventario — productos y stock
     cierre     — contar y cerrar
   La configuración no es una fase: vive en un panel del encabezado. */
import { montarVistaLogin } from './vista-login.js';
import { montarVistaEventos } from './vista-eventos.js';
import { montarVistaApertura } from './vista-apertura.js';
import { montarVistaCaja } from './vista-caja.js';
import { montarVistaVentas } from './vista-ventas.js';
import { montarVistaProductos } from './vista-productos.js';
import { montarVistaCierre } from './vista-cierre.js';
import { montarVistaDatos } from './vista-datos.js';

// Respaldo automático a una carpeta real, cada 15 minutos.
import * as respaldoAuto from './respaldo-auto.js';

// Los chequeos de "¿puede esta app funcionar sin internet?". Se dibujan
// dentro del panel de configuración; acá solo se leen los resultados.
import * as diagnostico from './diagnostico.js';
import * as sesion from './sesion.js';
import * as envio from './envio.js';
import * as refresco from './refresco.js';
import * as latido from './latido.js';

/* ------------------------------------------------------------
   0. REFERENCIAS AL DOM
   ------------------------------------------------------------
   Se buscan una sola vez, aca arriba. Repartir getElementById por
   todo el archivo funciona igual, pero deja escondido de que partes
   del HTML depende este codigo. Juntas, se leen de un vistazo.
   ------------------------------------------------------------ */

const elBanner      = document.getElementById('banner-actualizacion');
const elBtnUpdate   = document.getElementById('btn-actualizar');
const elBannerError = document.getElementById('banner-error');
const elErrorTexto  = document.getElementById('banner-error-text');

/* ------------------------------------------------------------
   1. SERVICE WORKER
   ------------------------------------------------------------
   El service worker solo se puede registrar desde un "origen seguro":
   https:// o localhost. Desde file:// (doble clic al archivo) el
   navegador lo bloquea, y la app funciona igual pero sin modo offline
   garantizado.
   ------------------------------------------------------------ */

/* El registro se hace una sola vez y el resultado se guarda. El
   diagnostico puede correr de nuevo cada vez que se abre el panel de
   configuracion, y volver a registrar engancharia otro listener de
   'updatefound' en cada vuelta: el aviso de version nueva terminaria
   apareciendo por duplicado. */
let promesaRegistro = null;
function registrarServiceWorker() {
  return promesaRegistro ??= registrar();
}

async function registrar() {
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
   2. AVISOS DE ERROR
   ------------------------------------------------------------
   El semáforo permanente del encabezado ya no está: el diagnostico
   completo vive en Configuración (ver js/diagnostico.js). Pero un
   problema real no puede quedar esperando a que alguien vaya a
   buscarlo, asi que se anuncia en una franja, arriba de todo.

   Solo errores. Las advertencias del diagnostico ("modo incógnito",
   "sin escritura a carpeta") no interrumpen nada y se leen en el
   panel, que es donde se van a poder resolver.
   ------------------------------------------------------------ */

function avisarError(texto) {
  elErrorTexto.textContent = texto;
  elBannerError.hidden = false;
}

/* ------------------------------------------------------------
   3. EL PANEL DE CONFIGURACION
   ------------------------------------------------------------
   La configuracion no es parte del trabajo de vender: se consulta de
   vez en cuando. Por eso se despliega desde el encabezado en vez de
   ocupar una pestaña al mismo nivel que la caja.
   ------------------------------------------------------------ */

function configurarPanel({ alAbrir } = {}) {
  const boton = document.getElementById('btn-config');
  const panel = document.getElementById('panel-config');

  function alternar(mostrar) {
    panel.hidden = !mostrar;
    boton.setAttribute('aria-expanded', String(mostrar));
    boton.classList.toggle('is-active', mostrar);
    // El panel lee sus datos recién al abrirse, así los conteos y el
    // diagnostico son los de ese momento.
    if (mostrar) alAbrir?.();
  }

  boton.addEventListener('click', () => alternar(panel.hidden));

  // Escape lo cierra: es lo que uno espera de un panel desplegable.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) alternar(false);
  });

  return {
    /* En la puerta el engranaje no esta. Casi todo lo que hay adentro
       —los respaldos, el estado de la cuenta, la bitacora de lo que
       falta subir— habla de datos que este equipo todavia no tiene, y
       lo unico que si aplicaria es el formulario de sesion, que es
       exactamente la pantalla que se esta mirando. */
    disponible(si) {
      boton.hidden = !si;
      if (!si) alternar(false);
    },
  };
}

/* ------------------------------------------------------------
   4. ROUTER DE FASES
   ------------------------------------------------------------
   La navegación ya no es un menú fijo de cinco puertas: sigue el
   proceso real de un evento.

     FASE 1  eventos / catálogo     → sin evento abierto. Abrir el
                                      próximo, o mirar y arreglar el
                                      catálogo del sello.
     FASE 2  caja / ventas / inventario → con evento abierto. La caja es
                                      la principal; las otras dos son la
                                      misma fase vista de otro ángulo.
     FASE 3  cierre                 → contar y cerrar.

   Sigue siendo un router en memoria (no toca la URL), lo que además
   simplifica el deploy: no hace falta redirigir rutas en el servidor.

   QUIÉN CARGA LOS DATOS: el router, y solo el router. Cada montarVistaX
   se limita a armar su estructura; los datos llegan cuando la pantalla
   se muestra. Antes cada vista además se refrescaba sola al montarse, así
   que arrancar la app disparaba nueve lecturas del catálogo —una por
   pantalla, más la del router— para dibujar seis pantallas que nadie
   estaba mirando. Con una sola dueña de la carga, se lee lo que se ve.
   ------------------------------------------------------------ */

/* Las pestañas, por fase. La barra aparece cuando la fase tiene MÁS DE
   UNA cosa que hacer; con una sola sería ruido, y por eso la puerta, la
   apertura y el cierre no tienen ninguna.

   'catalogo' e 'inventario' son la misma pantalla montada dos veces, y
   se llaman distinto a propósito: adentro de un evento se mira el
   inventario de esta noche —y cada cambio queda en la bitácora—, afuera
   se mira el catálogo del sello. */
const GRUPOS = [
  { pestanas: [['eventos', 'Eventos'], ['catalogo', 'Catálogo']] },
  {
    pestanas: [['caja', 'Caja'], ['ventas', 'Ventas'], ['inventario', 'Inventario']],
    cerrar: true,
  },
];

const grupoDe = (vista) => GRUPOS.find((g) => g.pestanas.some(([v]) => v === vista));

function crearRouter(vistas) {
  const secciones = [...document.querySelectorAll('.view')];
  const nav = document.getElementById('nav-fase');

  function mostrar(nombre) {
    for (const seccion of secciones) {
      seccion.hidden = seccion.dataset.view !== nombre;
    }
    pintarNav(nombre);

    /* Si la carga falla, la pantalla queda vacía y sin explicación. No se
       puede hacer mucho más que decirlo —la app ya está andando y el resto
       de las pantallas siguen sirviendo— pero quedarse mudo es lo peor:
       en un evento nadie va a abrir la consola. */
    vistas[nombre]?.refrescar().catch((err) => {
      console.error(`No se pudo cargar la pantalla "${nombre}":`, err);
      avisarError('No se pudieron cargar los datos de la pantalla.');
    });
  }

  /* La barra sale de GRUPOS: si la vista no está en ninguno —la puerta,
     la apertura, el cierre— no hay barra. */
  function pintarNav(nombre) {
    const grupo = grupoDe(nombre);
    nav.hidden = !grupo;
    if (!grupo) return;

    nav.replaceChildren(
      ...grupo.pestanas.map(([vista, texto]) => {
        const activo = vista === nombre;
        return el('button', {
          class: `nav-btn${activo ? ' is-active' : ''}`,
          'aria-current': activo ? 'page' : null,
          text: texto,
          onclick: () => mostrar(vista),
        });
      }),
      // "Cerrar evento" solo donde hay uno abierto.
      ...(grupo.cerrar ? [
        el('span', { class: 'nav-espaciador' }),
        el('button', {
          class: 'btn btn-sm nav-cerrar',
          text: 'Cerrar evento',
          onclick: () => mostrar('cierre'),
        }),
      ] : []),
    );
  }

  return { mostrar };
}

/* ------------------------------------------------------------
   5. ARRANQUE
   ------------------------------------------------------------ */

async function iniciar() {
  const seccion = (nombre) => document.querySelector(`.view[data-view="${nombre}"]`);

  // El router se declara antes de montar las vistas porque algunas
  // necesitan pedirle un cambio de fase (abrir un evento lleva a la caja).
  let router;
  const irA = (nombre) => router.mostrar(nombre);

  const vistas = {
    // La puerta. alEntrar la cruza: de ahi en adelante manda el estado.
    login: montarVistaLogin(seccion('login'), { alEntrar: () => abrirLaApp() }),
    eventos: montarVistaEventos(seccion('eventos'), {
      alIrAApertura: () => irA('apertura'),
      // Reabrir un evento cerrado lo vuelve el evento en curso: se sigue
      // en la caja, igual que después de abrir uno nuevo.
      alReabrir: () => irA('caja'),
      alUnirse: () => irA('caja'),
    }),
    /* El catálogo del sello, fuera de todo evento. Hasta ahora solo se
       podía mirar con un evento abierto o a mitad de la apertura, y el
       catálogo no nace ni muere con una tocata: las mismas poleras van a
       una, no van a la siguiente y vuelven a la de después.

       CON conRegistro, que hasta la Fase 4 no llevaba: la bitácora colgaba
       de un evento y acá no hay ninguno, así que un stock corregido un
       martes a la tarde no dejaba rastro de cuánto había antes. Desde el
       §11.3.d el shiftId es opcional y el registro se escribe siempre:
       la línea queda suelta y se lee en esta misma pantalla, abajo de
       todo. El único lugar sin registro es la apertura (ver
       vista-apertura.js), donde todavía no hay nada que auditar.

       conArchivo solo acá: recuperar algo que se dio de baja es una
       decisión sobre el catálogo del sello, no sobre la tocata de esta
       noche. Con un evento abierto lo que hay es "Sumar al evento". */
    catalogo: montarVistaProductos(seccion('catalogo'), {
      titulo: 'Catálogo', conArchivo: true, conRegistro: true,
    }),
    apertura: montarVistaApertura(seccion('apertura'), {
      alAbrir: () => irA('caja'),
      alCancelar: () => irA('eventos'),
    }),
    // Cobrar sin evento abierto ya no abre uno solo (ver turnos.js): la
    // caja avisa y ofrece ir a abrirlo, con el carrito intacto.
    caja: montarVistaCaja(seccion('caja'), { alFaltarEvento: () => irA('apertura') }),
    ventas: montarVistaVentas(seccion('ventas')),
    /* conRegistro: en la fase de venta el catálogo ya está en uso, así que
       cada cambio pide motivo y queda en la bitácora. En la apertura no
       (la vista se monta ahí desde vista-apertura.js, sin el flag). */
    inventario: montarVistaProductos(seccion('inventario'), { conRegistro: true }),
    cierre: montarVistaCierre(seccion('cierre'), {
      alCerrar: () => irA('eventos'),
      alCancelar: () => irA('caja'),
    }),
  };

  router = crearRouter(vistas);

  /* La configuración vive en su panel, no en una pestaña. Por eso no la
     maneja el router: sus datos se cargan al desplegar el panel.

     El diagnóstico se dibuja ahí adentro, pero uno de sus chequeos es
     registrar el service worker, y eso lo sabe hacer este archivo: se lo
     pasa como dependencia. */
  const datos = montarVistaDatos(document.getElementById('panel-config'), { registrarServiceWorker });

  const panelConfig = configurarPanel({
    alAbrir: () => datos.refrescar().catch((err) => {
      console.error('No se pudo cargar la configuración:', err);
    }),
  });

  /* ------------------------------------------------------------
     Por dónde se entra
     ------------------------------------------------------------
     Sin cuenta no hay app: ni catálogo, ni evento, ni venta (§4.9). Esa
     decisión vive acá y en ningún otro lado — ninguna vista pregunta si
     hay sesión, porque ninguna se muestra sin ella.

     Lo que hace que esto no sea un riesgo permanente: hayToken() lee la
     base local y nada más. NO pregunta nada por la red. Un equipo que
     entró alguna vez cruza esta línea sin señal, con el servidor caído
     y con el token revocado — y así tiene que ser (§4.10). La puerta se
     cierra una sola vez en la vida del equipo, la primera.
     ------------------------------------------------------------ */
  async function abrirLaApp() {
    if (!(await sesion.hayToken())) {
      panelConfig.disponible(false);
      irA('login');
      return;
    }

    panelConfig.disponible(true);

    // Dónde arrancar lo decide el estado real: si quedó un evento abierto
    // (por ejemplo, se cerró el navegador a mitad), se vuelve a la caja.
    const eventoAbierto = await turnos.turnoAbierto();
    irA(eventoAbierto ? 'caja' : 'eventos');
  }

  /* Cerrar sesión desde el panel devuelve a la puerta, que es el único
     camino de vuelta. Se escucha solo la desaparición del token: entrar
     ya lo maneja alEntrar, y reaccionar a las dos cosas acá haría que
     cada login navegara dos veces. */
  sesion.alCambiar(() => {
    sesion.hayToken().then((hay) => {
      if (hay) return;
      panelConfig.disponible(false);
      irA('login');
    });
  });

  await abrirLaApp();

  /* Arranca el reloj del respaldo automático. No se espera (await): si la
     carpeta ya no tiene permiso o el navegador no lo soporta, no debe
     retrasar el arranque de la app ni romper nada. */
  respaldoAuto.iniciar().catch((err) => console.warn('Respaldo automático:', err));

  /* Y el motor que sube las ventas al servidor. Tampoco se espera, y por
     el mismo motivo elevado a dos: no solo no debe retrasar el arranque,
     es que NUNCA debe bloquear nada. Sin sesión no toca la red; sin señal
     falla en silencio y reintenta con espera creciente. El estado se lee
     en Configuración. */
  envio.arrancar();

  /* Y el que BAJA lo que hicieron los otros equipos (§4.6, Fase 5). Va
     junto al de subida y por las mismas razones: no se espera, no
     bloquea nada, y sin sesión o sin señal no hace ruido. La diferencia
     es que éste se calla con la pestaña escondida — allá lo que espera
     son ventas que solo existen en este notebook, acá información para
     una pantalla que nadie está mirando. */
  refresco.arrancar();

  /* El diagnóstico corre al arrancar aunque el panel esté cerrado: uno de
     los chequeos es el que registra el service worker, o sea el que
     enciende el modo offline. Si encuentra un error, se avisa acá arriba;
     el detalle queda en Configuración. */
  if (diagnostico.hayError(await datos.diagnosticar())) {
    avisarError('Hay un problema con la aplicación. Revisa el estado en Configuración.');
  }

  /* El latido va DESPUES del diagnostico, y el orden es lo unico que
     importa de esta linea: lo que reporta son los chequeos que ya
     corrieron (no los vuelve a correr, ver js/latido.js). Arrancandolo
     antes, el primer latido de cada arranque llegaria sin ellos. */
  latido.arrancar();
}

/* Ultima red de seguridad. diagnostico.correr ya aisla cada chequeo, asi
   que llegar aca significaria un error en nuestro propio codigo. Aun asi,
   mejor dejar constancia en pantalla que quedarse mudo: en un evento
   nadie va a abrir la consola del navegador. */
iniciar().catch((err) => {
  avisarError('La aplicación no arrancó del todo bien. Conviene recargar la página.');
  console.error('Fallo el arranque de la app:', err);
});
