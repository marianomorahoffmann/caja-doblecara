/* APP.JS — el arranque: service worker, pantallas, router y sincronización.

   Las pantallas se montan una vez y cada una devuelve { refrescar }; los
   datos los pide el router al mostrarla. Cuando la sincronización trae una
   copia nueva de la cuenta, se refresca la pantalla que se está mirando y,
   si hace falta, se cambia de pantalla (otra caja abrió o cerró el evento). */

import { el } from './ui.js';
import * as turnos from './turnos.js';
import * as diagnostico from './diagnostico.js';
import * as sesion from './sesion.js';
import * as sincronizar from './sincronizar.js';

import { montarVistaLogin } from './vista-login.js';
import { montarVistaEventos } from './vista-eventos.js';
import { montarVistaArmado } from './vista-armado.js';
import { montarVistaApertura } from './vista-apertura.js';
import { montarVistaCaja } from './vista-caja.js';
import { montarVistaVentas } from './vista-ventas.js';
import { montarVistaProductos } from './vista-productos.js';
import { montarVistaPromos } from './vista-promos.js';
import { montarVistaCierre } from './vista-cierre.js';
import { montarVistaDatos } from './vista-datos.js';

const elBanner      = document.getElementById('banner-actualizacion');
const elBtnUpdate   = document.getElementById('btn-actualizar');
const elBannerError = document.getElementById('banner-error');
const elErrorTexto  = document.getElementById('banner-error-text');
const elSinc        = document.getElementById('estado-sinc');

/* ---------- Service worker ---------- */

// Memoizado: el diagnóstico lo pide cada vez que se abre Configuración, y
// registrar de nuevo engancharía otro aviso de versión nueva.
let promesaRegistro = null;
function registrarServiceWorker() {
  return promesaRegistro ??= registrar();
}

async function registrar() {
  if (!('serviceWorker' in navigator)) {
    return { ok: false, motivo: 'Este navegador no soporta service workers.' };
  }

  const registro = await navigator.serviceWorker.register('sw.js');
  vigilarActualizaciones(registro);

  // La primera vez, el modo offline existe recién cuando el SW toma control.
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      setTimeout(resolve, 3000);
    });
  }
  return { ok: true };
}

// Una versión nueva espera a que alguien apriete "Actualizar": nunca entra
// sola a mitad de una tocata.
function vigilarActualizaciones(registro) {
  if (registro.waiting) mostrarBannerActualizacion(registro.waiting);

  // El navegador solo revisa sw.js al cargar la página, y en el celular la
  // app vuelve del fondo sin recargar: hay que pedírselo.
  const buscar = () => registro.update().catch(() => {});
  setInterval(buscar, 30_000);
  window.addEventListener('online', buscar);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') buscar();
  });

  registro.addEventListener('updatefound', () => {
    const entrante = registro.installing;
    if (!entrante) return;
    entrante.addEventListener('statechange', () => {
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
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
    swEsperando.postMessage({ tipo: 'ACTIVAR_ACTUALIZACION' });
  }, { once: true });
}

function avisarError(texto) {
  elErrorTexto.textContent = texto;
  elBannerError.hidden = false;
}

/* ---------- Configuración (el engranaje) ---------- */

function configurarPanel({ alAbrir } = {}) {
  const boton = document.getElementById('btn-config');
  const panel = document.getElementById('panel-config');

  function alternar(mostrar) {
    panel.hidden = !mostrar;
    boton.setAttribute('aria-expanded', String(mostrar));
    boton.classList.toggle('is-active', mostrar);
    if (mostrar) alAbrir?.();
  }

  boton.addEventListener('click', () => alternar(panel.hidden));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) alternar(false);
  });

  return {
    abrir: () => alternar(true),
    disponible(si) {
      boton.hidden = !si;
      if (!si) alternar(false);
    },
  };
}

/* ---------- El indicador de sincronización ---------- */

function pintarIndicador(conSesion) {
  const s = sincronizar.verEstado();
  elSinc.hidden = !conSesion;
  if (!conSesion) return;

  let texto, clase;
  if (s.error) {
    texto = 'Error al sincronizar'; clase = 'estado-error';
  } else if (s.conSenal === false) {
    texto = s.pendientes > 0 ? `Sin señal · ${s.pendientes} sin subir` : 'Sin señal'; clase = 'estado-atencion';
  } else if (s.pendientes > 0) {
    texto = `${s.pendientes} sin subir`; clase = 'estado-atencion';
  } else if (s.alDia) {
    texto = 'Al día'; clase = 'estado-ok';
  } else {
    texto = 'Sincronizando…'; clase = 'estado-ok';
  }
  elSinc.textContent = texto;
  elSinc.title = s.error ?? '';
  elSinc.className = `estado-sinc ${clase}`;
}

/* ---------- Router ---------- */

// Las pestañas solo existen con la caja abierta, junto al botón de cerrarla.
const PESTANAS = [['caja', 'Caja'], ['ventas', 'Historial'], ['inventario', 'Editar inventario y precios'], ['promos', 'Promociones']];
const EN_VENTA = ['caja', 'ventas', 'inventario', 'promos', 'cierre'];

function crearRouter(vistas) {
  const secciones = [...document.querySelectorAll('.view')];
  const nav = document.getElementById('nav-fase');
  let actual = null;

  function refrescar(nombre) {
    vistas[nombre]?.refrescar().catch((err) => {
      console.error(`No se pudo cargar la pantalla "${nombre}":`, err);
      avisarError('No se pudieron cargar los datos de la pantalla.');
    });
  }

  function mostrar(nombre) {
    actual = nombre;
    for (const seccion of secciones) seccion.hidden = seccion.dataset.view !== nombre;
    pintarNav(nombre);
    refrescar(nombre);
  }

  function pintarNav(nombre) {
    nav.hidden = !PESTANAS.some(([v]) => v === nombre);
    if (nav.hidden) return;

    nav.replaceChildren(
      ...PESTANAS.map(([vista, texto]) => {
        const activo = vista === nombre;
        return el('button', {
          class: `nav-btn${activo ? ' is-active' : ''}`,
          'aria-current': activo ? 'page' : null,
          text: texto,
          onclick: () => mostrar(vista),
        });
      }),
      el('span', { class: 'nav-espaciador' }),
      el('button', { class: 'btn btn-sm nav-cerrar', text: 'Cerrar caja', onclick: () => mostrar('cierre') }),
    );
  }

  return { mostrar, refrescarActual: () => refrescar(actual), actual: () => actual };
}

/* ---------- Arranque ---------- */

async function iniciar() {
  const seccion = (nombre) => document.querySelector(`.view[data-view="${nombre}"]`);

  let router;
  const irA = (nombre) => router.mostrar(nombre);

  const vistas = {
    login: montarVistaLogin(seccion('login'), {
      alEntrar: async () => {
        await sincronizar.sincronizar().catch(() => {});
        await abrirLaApp();
      },
    }),
    eventos: montarVistaEventos(seccion('eventos'), {
      alVerArmado: (id) => { vistas.armado.elegir(id); irA('armado'); },
      alAbrirCaja: (id) => { vistas.apertura.elegir(id); irA('apertura'); },
      alReabrir: () => irA('caja'),
    }),
    armado: montarVistaArmado(seccion('armado'), {
      alVolver: () => irA('eventos'),
    }),
    apertura: montarVistaApertura(seccion('apertura'), {
      alAbrir: () => irA('caja'),
      alVolver: () => irA('eventos'),
      alCargarInventario: (id) => { vistas.armado.elegir(id); irA('armado'); },
    }),
    caja: montarVistaCaja(seccion('caja'), {
      alFaltarEvento: () => irA('eventos'),
      alEditarInventario: () => irA('inventario'),
    }),
    ventas: montarVistaVentas(seccion('ventas')),
    inventario: montarVistaProductos(seccion('inventario'), {
      eventoActual: turnos.turnoAbierto,
      ayuda: 'Aquí cambias lo que hay en la mesa y sus precios: si alguien se llevó una polera, si llegó más merch, o si un precio estaba mal. Cada cambio queda anotado con su hora.',
    }),
    promos: montarVistaPromos(seccion('promos'), {
      eventoActual: turnos.turnoAbierto,
    }),
    cierre: montarVistaCierre(seccion('cierre'), {
      alCerrar: () => irA('eventos'),
      alCancelar: () => irA('caja'),
    }),
  };

  router = crearRouter(vistas);

  const datos = montarVistaDatos(document.getElementById('panel-config'), { registrarServiceWorker });
  const panelConfig = configurarPanel({
    alAbrir: () => datos.refrescar().catch((err) => console.error('No se pudo cargar la configuración:', err)),
  });
  elSinc.addEventListener('click', () => panelConfig.abrir());

  let conSesion = false;

  async function abrirLaApp() {
    conSesion = await sesion.hayToken();
    pintarIndicador(conSesion);
    panelConfig.disponible(conSesion);
    if (!conSesion) return irA('login');

    const eventoAbierto = await turnos.turnoAbierto();
    irA(eventoAbierto ? 'caja' : 'eventos');
  }

  sesion.alCambiar(async () => {
    if (await sesion.hayToken()) return;
    vistas.eventos.avisar(null);
    abrirLaApp();
  });

  sincronizar.alCambiar(() => pintarIndicador(conSesion));

  /* Llegó una copia nueva de la cuenta. Si el evento se abrió o se cerró
     en otro equipo, se cambia de pantalla; si no, se refresca la actual
     (el armado y la apertura vuelven solos a la lista si su evento ya no
     está en armado).
     Con el foco en un campo se espera a que salga: repintar borraría lo
     que se está tipeando. Con el dedo o el mouse apretado, a que suelte:
     repintar entre presionar y soltar se come el click. */
  let refrescoPendiente = false;
  let punteroAbajo = false;
  const enCampo = (nodo) => nodo && ['INPUT', 'TEXTAREA', 'SELECT'].includes(nodo.tagName);

  function intentarRefresco() {
    if (!refrescoPendiente || punteroAbajo || enCampo(document.activeElement)) return;
    refrescoPendiente = false;
    router.refrescarActual();
  }

  async function alBajarDatos() {
    if (!conSesion) return;
    const actual = router.actual();
    const abierto = await turnos.turnoAbierto();

    if (EN_VENTA.includes(actual) && !abierto && !vistas.cierre.mostrandoResultado()) {
      irA('eventos');
      vistas.eventos.avisar('El evento se cerró desde otro equipo.');
      return;
    }
    if (['eventos', 'armado', 'apertura'].includes(actual) && abierto) {
      irA('caja');
      return;
    }

    refrescoPendiente = true;
    intentarRefresco();
  }
  sincronizar.alBajar(() => { alBajarDatos().catch((err) => console.warn('No se pudo refrescar:', err)); });
  document.addEventListener('focusout', () => setTimeout(intentarRefresco, 0));
  document.addEventListener('pointerdown', () => { punteroAbajo = true; }, true);
  for (const tipo of ['pointerup', 'pointercancel']) {
    // El setTimeout deja pasar primero el click que viene después de soltar.
    document.addEventListener(tipo, () => { punteroAbajo = false; setTimeout(intentarRefresco, 0); }, true);
  }

  // Un menú ⋯ abierto se cierra al tocar fuera de él.
  document.addEventListener('click', (ev) => {
    for (const menu of document.querySelectorAll('details.menu-evento[open]')) {
      if (!menu.contains(ev.target)) menu.open = false;
    }
  });

  await abrirLaApp();
  sincronizar.arrancar();

  if (diagnostico.hayError(await datos.diagnosticar())) {
    avisarError('Hay un problema con la aplicación. Revisa el estado en Configuración.');
  }
}

iniciar().catch((err) => {
  avisarError('La aplicación no arrancó del todo bien. Conviene recargar la página.');
  console.error('Falló el arranque de la app:', err);
});
