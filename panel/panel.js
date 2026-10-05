/* El panel del operador: una página aparte, para el celular. Lista los
   sellos, abre uno en el lugar (eso queda registrado como visita) y deja
   renombrar o dar de baja un equipo.

   No es la app: no usa IndexedDB ni el service worker, y sin señal no
   tiene nada que mostrar. Comparte con la caja tokens.css, red.js y ui.js.
   Su sesión vive en localStorage. */


import { el, formatearCLP, hace, version } from '../js/ui.js';
import * as red from '../js/red.js';

const CADA = 60_000;

const ETIQUETAS = {
  bandas: 'Bandas',
  productos: 'Productos',
  eventos: 'Eventos',
  ventas: 'Ventas',
  movimientos: 'Movimientos',
  operaciones: 'Operaciones',
};

const LLAVE = 'doblecara.operador';

function leerSesion() {
  try {
    const crudo = localStorage.getItem(LLAVE);
    if (!crudo) return null;
    const s = JSON.parse(crudo);
    return s?.token ? s : null;
  } catch {
    return null;
  }
}

function guardarSesion(s) {
  try { localStorage.setItem(LLAVE, JSON.stringify(s)); } catch { }
}

function olvidarSesion() {
  try { localStorage.removeItem(LLAVE); } catch { }
}

async function pedirApi(ruta, aMandar = null) {
  const s = leerSesion();
  if (!s) return { ok: false, mensaje: 'No hay sesión.' };

  const opciones = { headers: { authorization: `Bearer ${s.token}` } };
  if (aMandar) {
    opciones.method = 'POST';
    opciones.headers['content-type'] = 'application/json';
    opciones.body = JSON.stringify(aMandar);
  }

  let respuesta;
  try {
    respuesta = await red.pedir(ruta, opciones);
  } catch (err) {
    return {
      ok: false,
      mensaje: red.esFalloDeRed(err)
        ? 'Sin conexión: no se pudo consultar.'
        : 'No se pudo consultar.',
    };
  }

  const cuerpo = await respuesta.json().catch(() => null);

  if (respuesta.status === 401) {
    olvidarSesion();
    sesion = null;
    errorPuerta = 'La sesión venció. Volvé a entrar.';
    return { ok: false, mensaje: 'La sesión venció. Volvé a entrar.' };
  }
  if (!respuesta.ok) {
    return { ok: false, mensaje: cuerpo?.error ?? 'No se pudo consultar.' };
  }
  return { ok: true, datos: cuerpo };
}

let sesion = leerSesion();
let portada = { estado: 'inicial' };
let abierto = null;
let detalle = null;
let entrando = false;
let errorPuerta = null;
let pidiendo = false;

let editando = null;
let confirmando = null;
let guardando = false;
let errorEquipo = null;

const raiz = document.getElementById('panel');

const campoUsuario = el('input', {
  type: 'text', id: 'usuario', class: 'campo',
  autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false',
});
const campoClave = el('input', {
  type: 'password', id: 'clave', class: 'campo', autocomplete: 'current-password',
});

const campoNombre = el('input', {
  type: 'text', class: 'campo campo-nombre', maxlength: '60',
  autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Nombre del equipo',
});

function pintar() {
  raiz.replaceChildren(sesion ? vistaPanel() : vistaPuerta());
}

function vistaPuerta() {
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
  if (entrando) return;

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
  errorPuerta = null;
  campoClave.value = '';
  pintar();
}

function vistaPanel() {
  return el('div', {}, [
    el('div', { class: 'barra' }, [
      el('span', { class: 'apagado', text: sesion.operador?.nombre ?? 'Operador' }),
      el('button', { class: 'btn btn-chico', text: 'Salir', onclick: salir }),
    ]),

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
  editando = null;
  confirmando = null;
  errorEquipo = null;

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

    el('p', { class: 'sub', text: d.guardado.ultimaOperacion
      ? `Última operación recibida ${hace(d.guardado.ultimaOperacion)}.`
      : 'Todavía no llegó ninguna operación.' }),

    ...(d.eventos.length > 0 ? [
      el('h2', { text: 'Los últimos eventos' }),
      ...d.eventos.map(filaEvento),
    ] : []),
  ]);
}

function filaEquipo(equipo) {
  const resumen = {
    nombre: equipo.nombre || 'Equipo sin nombre',
    detalle: [version(equipo.version), hace(equipo.vistoEn)].filter(Boolean).join(' · ') || 'Todavía no subió nada.',
    avisos: equipo.revocado ? ['Dado de baja: no puede subir ni volver a entrar.'] : [],
  };
  const abierto = editando === equipo.id;
  const error = errorEquipo?.id === equipo.id ? errorEquipo.mensaje : null;

  return el('div', { class: 'equipo' }, [
    el('div', { class: 'equipo-cuerpo' }, [
      el('div', { class: 'equipo-titulo' }, abierto
        ? [campoNombre]
        : [
          el('span', { text: resumen.nombre }),
          el('button', {
            class: 'btn btn-chico', text: 'Cambiar',
            onclick: () => abrirEdicion(equipo),
          }),
        ]),

      el('div', { class: 'sub', text: resumen.detalle }),
      ...resumen.avisos.map((aviso) => el('div', { class: 'sub', text: aviso })),

      ...(abierto ? [bloqueEdicion(equipo)] : []),
      error ? el('p', { class: 'error', text: error }) : null,
    ].filter(Boolean)),
  ]);
}

function bloqueEdicion(equipo) {
  const preguntando = confirmando === equipo.id;

  return el('div', { class: 'equipo-acciones' }, [
    el('div', { class: 'botones' }, [
      el('button', {
        class: 'btn btn-chico btn-acento',
        text: guardando ? 'Guardando…' : 'Guardar nombre',
        disabled: guardando ? true : null,
        onclick: () => guardarNombre(equipo),
      }),
      el('button', {
        class: 'btn btn-chico', text: 'Cancelar',
        disabled: guardando ? true : null,
        onclick: cerrarEdicion,
      }),
    ]),

    equipo.revocado
      ? el('div', { class: 'botones' }, [
        el('button', {
          class: 'btn btn-chico', text: 'Devolverle el acceso',
          disabled: guardando ? true : null,
          onclick: () => cambiarBaja(equipo, false),
        }),
      ])
      : preguntando
        ? el('div', { class: 'botones' }, [
          el('span', { class: 'sub', text: 'No borra ninguna venta; deja de poder subir.' }),
          el('button', {
            class: 'btn btn-chico btn-peligro', text: 'Sí, dar de baja',
            disabled: guardando ? true : null,
            onclick: () => cambiarBaja(equipo, true),
          }),
          el('button', {
            class: 'btn btn-chico', text: 'No',
            onclick: () => { confirmando = null; pintar(); },
          }),
        ])
        : el('div', { class: 'botones' }, [
          el('button', {
            class: 'btn btn-chico', text: 'Dar de baja',
            onclick: () => { confirmando = equipo.id; errorEquipo = null; pintar(); },
          }),
        ]),
  ]);
}

function abrirEdicion(equipo) {
  editando = equipo.id;
  confirmando = null;
  errorEquipo = null;
  campoNombre.value = equipo.nombre ?? '';
  pintar();
  campoNombre.focus();
}

function cerrarEdicion() {
  editando = null;
  confirmando = null;
  errorEquipo = null;
  pintar();
}

async function guardarNombre(equipo) {
  const nombre = campoNombre.value.trim();
  await mandarEquipo(equipo, { id: equipo.id, nombre: nombre || null });
}

async function cambiarBaja(equipo, revocado) {
  await mandarEquipo(equipo, { id: equipo.id, revocado });
}

async function mandarEquipo(equipo, cuerpo) {
  if (guardando) return;
  guardando = true;
  errorEquipo = null;
  pintar();

  const r = await pedirApi('/api/operador-equipo', cuerpo);
  guardando = false;

  if (!sesion) return pintar();

  if (!r.ok) {
    errorEquipo = { id: equipo.id, mensaje: r.mensaje };
    return pintar();
  }

  const equipos = detalle?.datos?.equipos;
  const i = equipos?.findIndex((e) => e.id === equipo.id) ?? -1;
  if (i >= 0) equipos[i] = r.datos.equipo;

  editando = null;
  confirmando = null;
  pintar();
}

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

async function cargarPortada() {
  if (!sesion) return;
  if (portada.estado !== 'ok') portada = { estado: 'pidiendo' };
  pintar();

  const r = await pedirApi('/api/operador-sellos');
  if (!sesion) return pintar();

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
  if (abierto !== id) return;

  detalle = r.ok ? { estado: 'ok', datos: r.datos } : { estado: 'falla', mensaje: r.mensaje };
  pintar();
}

async function tic() {
  if (!sesion || pidiendo || document.visibilityState !== 'visible') return;
  if (editando || confirmando || guardando) return;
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

pintar();
if (sesion) cargarPortada();
