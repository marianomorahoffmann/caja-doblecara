/* ============================================================
   PANEL.JS — El panel del operador (SINCRONIZACION.md §4.25)
   ------------------------------------------------------------
   La otra mitad de la Fase 2. La primera fue el servidor: una identidad
   que NO es una caja, con sus propias tablas (sql/05) y sus propios
   endpoints. Esto es lo que se abre en el teléfono.

   Contesta el punto 1 del §1: parado en cualquier lado, ver qué sellos
   hay, cuáles están vendiendo esta noche y cuánto llevan.

   ------------------------------------------------------------
   POR QUÉ ES UNA PÁGINA APARTE Y NO UNA PANTALLA MÁS DE LA CAJA
   ------------------------------------------------------------
   Desde que el login es obligatorio (§4.9), abrir la app registra el
   equipo que la abre. Mirar el panel desde el celular con la app de la
   caja dejaría ese celular anotado como un equipo del sello: un
   notebook fantasma en la lista que existe justamente para contar
   notebooks, y con un token de caja adentro que nadie va a acordarse de
   revocar.

   Además son dos cosas con requisitos opuestos. La caja tiene que
   funcionar sin señal y por eso vive en un service worker cache-first.
   Esto no tiene NADA que hacer sin señal: todo lo que muestra vive del
   otro lado. Un modo offline acá sería una pantalla de datos viejos con
   cara de datos.

   Lo que sí se comparte es lo que no puede diferir:
     ../css/tokens.css  — la identidad visual
     ../js/red.js       — la única puerta a la red, con su perilla ?red=
     ../js/ui.js        — el() y los formatos (plata, "hace 3 h")
     ../js/equipo.js    — qué significa el estado de un equipo

   Lo que NO se comparte, y es deliberado: la base. Este archivo no
   importa js/db.js ni js/sesion.js y no abre IndexedDB ni una vez. Es
   el mismo origen que la app, así que PODRÍA — y justamente por eso
   conviene decirlo en voz alta. Un panel de lectura no tiene por qué
   tener un mango agarrado a los datos de la caja.

   ------------------------------------------------------------
   Una sola pantalla, sin navegación
   ------------------------------------------------------------
   Los sellos se listan y cada uno se abre EN EL LUGAR. No hay rutas, no
   hay "volver" y no se pierde de vista el resto: en un teléfono, entrar
   y salir de tres niveles para comparar dos sellos es todo el trabajo.

   Y coincide con lo que el servidor cuenta como una visita (§4.12):
   abrir una tarjeta es entrar a ese sello, y eso —y no cargar la
   lista— es lo que queda registrado.
   ============================================================ */

import { el, formatearCLP, hace } from '../js/ui.js';
import { resumirEquipo } from '../js/equipo.js';
import * as red from '../js/red.js';

/* Cada cuánto se rehace la consulta con el panel a la vista. El servidor
   junta las visitas de una misma media hora en una sola fila
   (MINUTOS_ENTRE_VISITAS en cuenta.mjs), así que refrescar solo no
   ensucia el registro de accesos: eso se decidió sabiendo que esto iba
   a existir. */
const CADA = 60_000;

const ETIQUETAS = {
  bandas: 'Bandas',
  productos: 'Productos',
  eventos: 'Eventos',
  ventas: 'Ventas',
  movimientos: 'Movimientos',
  operaciones: 'Operaciones',
};

/* ------------------------------------------------------------
   La sesión del operador
   ------------------------------------------------------------
   En localStorage y no en IndexedDB, que es donde la caja guarda la
   suya. No es un descuido: la caja necesita su token dentro de la misma
   base que todo lo demás porque lo lee dentro de transacciones. Acá no
   hay base ni transacciones, y abrir IndexedDB solo para guardar una
   cadena obligaría a este panel a conocer el esquema de la app.

   localStorage y no sessionStorage porque la sesión del operador dura
   30 días (ver operador-sesion.mjs): cerrar la pestaña del teléfono no
   tiene por qué costar volver a tipear la contraseña.
   ------------------------------------------------------------ */
const LLAVE = 'doblecara.operador';

function leerSesion() {
  try {
    const crudo = localStorage.getItem(LLAVE);
    if (!crudo) return null;
    const s = JSON.parse(crudo);
    return s?.token ? s : null;
  } catch {
    // Un localStorage bloqueado (modo privado en algunos navegadores) o
    // un JSON roto valen lo mismo que no haber entrado nunca.
    return null;
  }
}

function guardarSesion(s) {
  try { localStorage.setItem(LLAVE, JSON.stringify(s)); } catch { /* ver arriba */ }
}

function olvidarSesion() {
  try { localStorage.removeItem(LLAVE); } catch { /* ver arriba */ }
}

/* ------------------------------------------------------------
   Una llamada a la API
   ------------------------------------------------------------
   Devuelve { ok: true, datos } o { ok: false, mensaje }. No lanza, por
   la misma razón que js/cuenta.js: quien llama necesita una frase para
   mostrar, no una excepción que atajar.

   Un 401 es el único error que hace algo más que mostrarse: la sesión
   se venció o la revocaron del otro lado, así que se borra acá también
   y la pantalla vuelve sola a la puerta. Dejar el token muerto guardado
   convertiría cada refresco en un error que no se puede resolver.
   ------------------------------------------------------------ */
async function pedirApi(ruta) {
  const s = leerSesion();
  if (!s) return { ok: false, mensaje: 'No hay sesión.' };

  let respuesta;
  try {
    respuesta = await red.pedir(ruta, { headers: { authorization: `Bearer ${s.token}` } });
  } catch (err) {
    return {
      ok: false,
      mensaje: red.esFalloDeRed(err)
        ? 'Sin conexión: no se pudo consultar.'
        : 'No se pudo consultar.',
    };
  }

  /* Se consume el cuerpo siempre, aunque sea un error: el temporizador
     de red.pedir no se puede cancelar y aborta la respuesta si a esa
     altura nadie la leyó, dejando un error falso en la consola. */
  const cuerpo = await respuesta.json().catch(() => null);

  if (respuesta.status === 401) {
    olvidarSesion();
    sesion = null;
    /* La explicación se deja en la puerta y no en el panel, porque el
       panel deja de existir en la línea de arriba: quien estaba mirando
       un sello aparece de golpe frente al formulario, y sin este
       renglón no tiene forma de saber por qué. */
    errorPuerta = 'La sesión venció. Volvé a entrar.';
    return { ok: false, mensaje: 'La sesión venció. Volvé a entrar.' };
  }
  if (!respuesta.ok) {
    return { ok: false, mensaje: cuerpo?.error ?? 'No se pudo consultar.' };
  }
  return { ok: true, datos: cuerpo };
}

/* ------------------------------------------------------------
   Estado
   ------------------------------------------------------------ */
let sesion = leerSesion();
let portada = { estado: 'inicial' };   // 'inicial' | 'pidiendo' | 'ok' | 'falla'
let abierto = null;                    // id del sello desplegado, o null
let detalle = null;                    // lo que contestó /api/cuenta?sello=
let entrando = false;
let errorPuerta = null;
let pidiendo = false;

const raiz = document.getElementById('panel');

/* Los campos de la puerta se crean UNA vez y se reusan. Si se
   redibujaran en cada pintada, el foco se perdería con cada tecla — es
   la misma lección que js/vista-login.js. */
const campoUsuario = el('input', {
  type: 'text', id: 'usuario', class: 'campo',
  autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false',
});
const campoClave = el('input', {
  type: 'password', id: 'clave', class: 'campo', autocomplete: 'current-password',
});

function pintar() {
  raiz.replaceChildren(sesion ? vistaPanel() : vistaPuerta());
}

/* ------------------------------------------------------------
   La puerta
   ------------------------------------------------------------ */
function vistaPuerta() {
  /* Un <form> de verdad y no dos inputs sueltos: Enter manda, y los
     administradores de contraseñas reconocen el par usuario/clave. */
  return el('form', {
    class: 'puerta',
    onsubmit: (e) => { e.preventDefault(); entrar(); },
  }, [
    el('label', { for: 'usuario', text: 'Usuario' }),
    campoUsuario,
    el('label', { for: 'clave', text: 'Contraseña' }),
    campoClave,
    errorPuerta ? el('p', { class: 'error', text: errorPuerta }) : null,
    el('button', {
      type: 'submit', class: 'btn btn-acento',
      text: entrando ? 'Entrando…' : 'Entrar',
      disabled: entrando ? true : null,
    }),
    el('p', { class: 'apagado', text: 'Esta cuenta ve todos los sellos. Cada sello que se abre queda registrado.' }),
  ].filter(Boolean));
}

async function entrar() {
  if (entrando) return;   // guarda de re-entrada: un doble toque no son dos logins

  const usuario = campoUsuario.value.trim();
  const clave = campoClave.value;
  if (!usuario || !clave) {
    errorPuerta = 'Falta el usuario o la contraseña.';
    return pintar();
  }

  entrando = true;
  errorPuerta = null;
  pintar();

  try {
    const respuesta = await red.pedir('/api/operador-sesion', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ usuario, clave }),
    });
    const cuerpo = await respuesta.json().catch(() => null);

    if (!respuesta.ok) {
      errorPuerta = cuerpo?.error ?? 'No se pudo entrar.';
    } else {
      sesion = { token: cuerpo.token, vence: cuerpo.vence, operador: cuerpo.operador };
      guardarSesion(sesion);
      /* La contraseña no se queda en un nodo vivo del DOM más tiempo del
         necesario, y de paso la puerta arranca limpia si se vuelve. */
      campoClave.value = '';
      cargarPortada();
    }
  } catch (err) {
    errorPuerta = red.esFalloDeRed(err)
      ? 'Sin conexión. Este panel necesita internet: todo lo que muestra está del otro lado.'
      : 'No se pudo entrar.';
  } finally {
    entrando = false;
    pintar();
  }
}

function salir() {
  olvidarSesion();
  sesion = null;
  portada = { estado: 'inicial' };
  abierto = null;
  detalle = null;
  // Salir a propósito no es un error: la puerta arranca limpia.
  errorPuerta = null;
  campoClave.value = '';
  pintar();
}

/* ------------------------------------------------------------
   El panel
   ------------------------------------------------------------ */
function vistaPanel() {
  return el('div', {}, [
    el('div', { class: 'barra' }, [
      el('span', { class: 'apagado', text: sesion.operador?.nombre ?? 'Operador' }),
      el('button', { class: 'btn btn-chico', text: 'Salir', onclick: salir }),
    ]),

    /* La perilla de red simulada vale también acá, porque la llamada
       pasa por el mismo js/red.js que la app. Si está puesta se dice: un
       panel que no carga por un parámetro de la URL, sin avisar, es
       media hora perdida buscando un problema que no existe. */
    red.modoDePrueba()
      ? el('p', { class: 'aviso', text: `Red simulada: ${red.modoDePrueba()}. Quitá ?red= de la URL.` })
      : null,

    cuerpoPortada(),
  ].filter(Boolean));
}

function cuerpoPortada() {
  if (portada.estado === 'pidiendo' || portada.estado === 'inicial') {
    return el('p', { class: 'apagado', text: 'Cargando los sellos…' });
  }
  if (portada.estado === 'falla') {
    return el('div', {}, [
      el('p', { class: 'error', text: portada.mensaje }),
      el('button', { class: 'btn', text: 'Reintentar', onclick: cargarPortada }),
    ]);
  }
  if (portada.sellos.length === 0) {
    return el('p', { class: 'apagado', text: 'Todavía no hay ningún sello.' });
  }
  return el('div', { class: 'sellos' }, portada.sellos.map(tarjetaSello));
}

/* Una tarjeta por sello, y SIN semáforo.

   La portada no sabe qué reportó ningún equipo: /api/operador-sellos
   trae cuántos hay y cuándo fue el último latido, nada más. Pintar un
   punto de color con eso obligaría a deducirlo del silencio, que es
   exactamente el error que js/equipo.js documenta — un notebook apagado
   desde el jueves está perfecto, los eventos son los sábados.

   Así que acá van hechos —cuántos equipos, cuántas operaciones, cuándo
   fue la última— y el color aparece adentro, por equipo, donde el dato
   existe de verdad. */
function tarjetaSello(sello) {
  const estaAbierto = abierto === sello.id;

  const equipos = [
    `${sello.equipos.total} equipo${sello.equipos.total === 1 ? '' : 's'}`,
    sello.equipos.revocados > 0 ? `${sello.equipos.revocados} de baja` : null,
  ].filter(Boolean).join(', ');

  const actividad = sello.operaciones.ultima
    ? `última operación ${hace(sello.operaciones.ultima)}`
    : 'sin operaciones todavía';

  const ultimo = sello.eventos.ultimo;
  const evento = ultimo
    ? `${ultimo.titulo || 'Evento'}${ultimo.cerradoEn ? '' : ' · abierto'} · ${fecha(ultimo.abiertoEn)}`
    : 'sin eventos importados';

  return el('div', { class: 'sello' }, [
    /* Toda la fila es el botón: en un teléfono, un objetivo del ancho de
       la pantalla se acierta sin mirar. */
    el('button', {
      class: 'sello-cabecera',
      'aria-expanded': String(estaAbierto),
      onclick: () => alternar(sello.id),
    }, [
      el('div', { class: 'sello-nombre' }, [
        el('span', { text: sello.nombre }),
        sello.activo ? null : el('span', { class: 'chip', text: 'desactivado' }),
      ].filter(Boolean)),
      el('div', { class: 'sub', text: `${equipos} · ${actividad}` }),
      el('div', { class: 'sub', text: evento }),
      el('span', { class: 'flecha', text: estaAbierto ? '−' : '+', 'aria-hidden': 'true' }),
    ]),
    estaAbierto ? cuerpoDetalle() : null,
  ].filter(Boolean));
}

function alternar(id) {
  if (abierto === id) {
    abierto = null;
    detalle = null;
    return pintar();
  }
  abierto = id;
  detalle = { estado: 'pidiendo' };
  pintar();
  cargarDetalle();
}

function cuerpoDetalle() {
  if (!detalle || detalle.estado === 'pidiendo') {
    return el('div', { class: 'detalle' }, el('p', { class: 'apagado', text: 'Consultando…' }));
  }
  if (detalle.estado === 'falla') {
    return el('div', { class: 'detalle' }, el('p', { class: 'error', text: detalle.mensaje }));
  }

  const d = detalle.datos;

  return el('div', { class: 'detalle' }, [
    el('h2', { text: 'Los equipos' }),
    ...(d.equipos.length > 0
      ? d.equipos.map(filaEquipo)
      : [el('p', { class: 'apagado', text: 'Ningún equipo entró todavía.' })]),

    el('h2', { text: 'Lo que hay guardado' }),
    el('div', { class: 'conteos' }, Object.entries(ETIQUETAS).map(([clave, etiqueta]) =>
      el('div', { class: 'conteo' }, [
        el('span', { class: 'conteo-num', text: String(d.guardado[clave] ?? 0) }),
        el('span', { class: 'conteo-label', text: etiqueta }),
      ]))),

    /* El renglón que evita la lectura equivocada, igual que en el panel
       de la caja. Los eventos y las ventas de acá salen de la
       importación del historial; lo que pasa esta noche se apila como
       operaciones y todavía nadie las aplica (Fase 3). Sin esta línea,
       mirar un sello que está vendiendo mostraría los eventos de
       siempre y parecería que no subió nada. */
    el('p', { class: 'sub', text: d.guardado.ultimaOperacion
      ? `Última operación recibida ${hace(d.guardado.ultimaOperacion)}.`
      : 'Todavía no llegó ninguna operación.' }),

    ...(d.eventos.length > 0 ? [
      el('h2', { text: 'Los últimos eventos' }),
      ...d.eventos.map(filaEvento),
    ] : []),
  ]);
}

/* El estado sale de js/equipo.js, que es el mismo archivo que consulta
   el panel de Configuración de la caja. Acá solo se elige con qué se
   pinta. */
function filaEquipo(equipo) {
  const resumen = resumirEquipo(equipo);

  return el('div', { class: 'equipo' }, [
    el('span', { class: `punto punto-${resumen.punto}`, 'aria-hidden': 'true' }),
    el('div', {}, [
      el('div', { text: resumen.nombre }),
      el('div', { class: 'sub', text: resumen.detalle }),
      ...resumen.avisos.map((aviso) => el('div', { class: 'sub', text: aviso })),
    ]),
  ]);
}

/* Un evento, con lo VENDIDO y no con el arqueo. El arqueo lo arma el
   informe con el efectivo inicial, la comisión y las devoluciones por
   medio de pago; calcularlo en un segundo lugar es la forma garantizada
   de que algún día los dos números no coincidan. */
function filaEvento(evento) {
  return el('div', { class: 'evento' }, [
    el('span', { text: `${evento.titulo || fecha(evento.abiertoEn) || 'Evento'}${evento.cerradoEn ? '' : ' · abierto'}` }),
    el('span', { class: 'monto', text: `${evento.ventas} ${evento.ventas === 1 ? 'venta' : 'ventas'} · ${formatearCLP(evento.vendido)}` }),
  ]);
}

function fecha(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString('es-CL');
}

/* ------------------------------------------------------------
   Las consultas
   ------------------------------------------------------------ */
async function cargarPortada() {
  if (!sesion) return;
  /* Con datos en pantalla no se vuelve a "Cargando…": un refresco
     automático que borra la lista cada minuto la vuelve ilegible. */
  if (portada.estado !== 'ok') portada = { estado: 'pidiendo' };
  pintar();

  const r = await pedirApi('/api/operador-sellos');
  if (!sesion) return pintar();   // el 401 ya nos mandó a la puerta

  portada = r.ok
    ? { estado: 'ok', sellos: r.datos.sellos }
    : { estado: 'falla', mensaje: r.mensaje };
  pintar();
}

async function cargarDetalle() {
  const id = abierto;
  if (!id) return;

  const r = await pedirApi(`/api/cuenta?sello=${encodeURIComponent(id)}`);
  if (!sesion) return pintar();
  /* Si mientras tanto se cerró la tarjeta o se abrió otra, esta
     respuesta ya no le corresponde a nadie. */
  if (abierto !== id) return;

  detalle = r.ok ? { estado: 'ok', datos: r.datos } : { estado: 'falla', mensaje: r.mensaje };
  pintar();
}

/* ------------------------------------------------------------
   Refrescarse solo
   ------------------------------------------------------------
   Es lo que hace que esto sirva DURANTE un evento: se deja abierto en
   el teléfono y los números se mueven. Solo con la pestaña a la vista,
   porque un panel en el bolsillo consultando cada minuto es batería y
   datos gastados en nada.

   Al volver a la pestaña se consulta de inmediato, sin esperar el
   próximo turno: quien la trae al frente lo hace justamente para mirar.
   ------------------------------------------------------------ */
async function tic() {
  if (!sesion || pidiendo || document.visibilityState !== 'visible') return;
  pidiendo = true;
  try {
    await cargarPortada();
    if (abierto) await cargarDetalle();
  } finally {
    pidiendo = false;
  }
}

setInterval(tic, CADA);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') tic();
});

/* Arranque. Con sesión guardada se entra derecho: el token vive 30 días
   y volver a pedir la contraseña en cada visita no protegería nada que
   el token no proteja ya. */
pintar();
if (sesion) cargarPortada();
