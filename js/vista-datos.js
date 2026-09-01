/* ============================================================
   VISTA-DATOS.JS — Panel de configuración
   ------------------------------------------------------------
   Dos cosas conviven acá.

   El ESTADO DE LA APLICACIÓN: los seis chequeos que confirman que va
   a aguantar un evento sin señal (js/diagnostico.js). Se revisa antes
   de salir, igual que los respaldos, y por eso vive acá y ya no en un
   botón permanente del encabezado.

   Y la red de seguridad de los datos:

     RESPALDO AUTOMÁTICO — una copia a una carpeta real, cada 15 min.
     RESPALDO            — copia completa a mano, para guardarla aparte.
     RESTAURAR           — vuelve a cargar un respaldo. Es destructivo:
       reemplaza todo lo que haya, así que pide confirmación.

   El informe del evento NO vive acá: es un resultado de un evento, no
   un ajuste de la app. Se ofrece al cerrar el evento y en el detalle de
   cada evento de la lista, que es donde uno lo busca. La comisión de
   tarjeta tampoco, por lo mismo: hubo un campo para dejarla fija de una
   vez y se eliminó (ver LISTA-DE-CAMBIOS.md, C5). El porcentaje real
   llega con la liquidación del proveedor, o sea después del evento, así
   que se escribe en el evento y ese es el único lugar.
   ============================================================ */

import { el, descargarArchivo, formatearCLP } from './ui.js';
import * as exportar from './exportar.js';
import * as respaldoAuto from './respaldo-auto.js';
import * as diagnostico from './diagnostico.js';
import * as instalar from './instalar.js';
import * as sesion from './sesion.js';
import * as envio from './envio.js';
import * as historial from './historial.js';
/* 'servidor' y no 'cuenta': acá 'cuenta' ya nombra a la sesión de este
   equipo, y son dos cosas distintas — el token que tengo yo contra lo
   que sabe el servidor de todos. */
import * as servidor from './cuenta.js';

/* Nombres legibles de cada almacén, para el resumen. Son los nombres de
   la INTERFAZ, no los del modelo: 'shifts' se llama Turno en la base y en
   el código —calcado del esquema de la tienda—, pero en pantalla siempre
   fue Evento, y este contador era el único lugar donde asomaba la palabra
   de adentro. */
const ETIQUETAS = {
  bands: 'Bandas',
  products: 'Productos',
  variants: 'Tallas',
  shifts: 'Eventos',
  sales: 'Ventas',
  saleItems: 'Líneas vendidas',
  movements: 'Movimientos',
};

/* Lo mismo para lo que hay del otro lado. Es la misma familia de
   números a propósito: puestos uno debajo del otro, la comparación
   —¿está todo arriba?— se hace sola y sin explicar nada. */
const ETIQUETAS_SERVIDOR = {
  bandas: 'Bandas',
  productos: 'Productos',
  eventos: 'Eventos',
  ventas: 'Ventas',
  movimientos: 'Movimientos',
  operaciones: 'Operaciones',
};

export function montarVistaDatos(contenedor, { registrarServiceWorker } = {}) {
  const estado = {
    mensaje: null,        // { tipo: 'ok' | 'error', texto }
    archivoPendiente: null, // respaldo leído, esperando confirmación
  };

  let conteo = {};
  let auto = { modo: 'no-soportado' };
  // La cuenta de este equipo y cómo va la subida. 'sinc' y no 'estado'
  // porque ese nombre ya está tomado por el estado de la pantalla.
  let cuenta = null;
  let sinc = envio.verEstado();
  let entrando = false;   // guarda de re-entrada del botón Entrar
  let errorLogin = null;
  // El historial local y si ya se ofreció subirlo.
  let hist = { resumen: null, hecho: null, rechazado: false, subiendo: false, avance: null, mensaje: null };
  /* Lo que el servidor sabe de la cuenta: sus equipos y lo que quedó
     guardado allá. 'sin-pedir' | 'pidiendo' | 'ok' | 'falla'. */
  let enElServidor = { estado: 'sin-pedir' };
  // Resultado de los chequeos; null mientras no hayan corrido nunca.
  let checks = null;

  async function refrescar() {
    conteo = await exportar.resumenDatos();
    auto = await respaldoAuto.estado();
    cuenta = await sesion.actual();
    sinc = envio.verEstado();
    hist = {
      ...hist,
      resumen: await historial.resumenLocal(),
      hecho: await historial.yaSeImporto(),
      rechazado: Boolean(await historial.fueRechazado()),
    };
    pintar();
    /* Al final y sin bloquear lo demás: el diagnóstico y la consulta a
       la cuenta salen a la red, y todo lo anterior es local. Las dos a
       la vez porque son independientes; en serie, el panel tardaría la
       suma de las dos esperas. */
    await Promise.all([diagnosticar(), consultarServidor()]);
  }

  /* Lo que el servidor sabe de la cuenta. Se pide al abrir el panel y
     nada más: no hay temporizador ni reintento. Es una pantalla que se
     mira un rato y se cierra, y lo que muestra no cambia solo. */
  async function consultarServidor() {
    if (!cuenta) { enElServidor = { estado: 'sin-pedir' }; return; }

    enElServidor = { estado: 'pidiendo' };
    pintar();

    const r = await servidor.traer();
    enElServidor = r.ok
      ? { estado: 'ok', datos: r.datos }
      : { estado: 'falla', mensaje: r.mensaje };
    pintar();
  }

  /* Los chequeos se rehacen cada vez que se abre el panel, no una sola vez
     al arrancar: el espacio libre, el permiso de la carpeta y hasta el modo
     incógnito cambian mientras la app está abierta, y un diagnóstico de
     hace tres horas no sirve para decidir si salir a un evento. */
  async function diagnosticar() {
    checks = await diagnostico.correr({
      registrarServiceWorker,
      // Repinta a medida que avanza, en vez de dejar la lista en blanco
      // hasta que termina el último.
      alAvanzar: (parcial) => { checks = parcial; pintar(); },
    });
    pintar();
    return checks;
  }

  // El respaldo automático avisa cuando escribe o cambia de estado, para
  // que la pantalla muestre la hora de la última copia sin recargar.
  respaldoAuto.alCambiar(() => {
    respaldoAuto.estado().then((nuevo) => { auto = nuevo; pintar(); });
  });

  // Lo mismo con la oferta de instalar: Chrome la habilita cuando quiere,
  // y el botón vive dentro del bloque de estado.
  instalar.alCambiar(pintar);

  /* El motor de envío avisa cada vez que sube algo, para que el contador
     baje a la vista en vez de quedarse en el número de cuando se abrió el
     panel. Es lo único que hace visible que la sincronización existe. */
  envio.alCambiar(() => { sinc = envio.verEstado(); pintar(); });
  /* Entrar y salir repintan, y además vuelven a preguntarle al
     servidor: recién iniciada la sesión hay algo que preguntar y antes
     no lo había, y al salir lo que se mostraba deja de ser de nadie. */
  sesion.alCambiar(() => {
    sesion.actual().then((c) => {
      cuenta = c;
      pintar();
      return consultarServidor();
    });
  });

  function pintar() {
    contenedor.replaceChildren(...[
      encabezado(),
      estado.mensaje ? bloqueMensaje() : null,
      diagnostico.bloque(checks),
      bloqueSincronizacion(),
      bloqueResumen(),
      bloqueAutomatico(),
      bloqueRespaldo(),
    ].filter(Boolean));
  }

  function encabezado() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('h2', { text: 'Configuración' }),
    ]);
  }

  function bloqueMensaje() {
    const { tipo, texto } = estado.mensaje;
    return el('div', { class: `banner-caja banner-${tipo}`, role: 'status' }, [
      el('span', { text: texto }),
      el('button', { class: 'banner-cerrar', 'aria-label': 'Cerrar', text: '×', onclick: () => { estado.mensaje = null; pintar(); } }),
    ]);
  }

  /* ---------- Qué hay guardado ---------- */

  function bloqueResumen() {
    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Lo que hay guardado' }),
      el('div', { class: 'conteos' }, Object.entries(ETIQUETAS).map(([store, etiqueta]) =>
        el('div', { class: 'conteo' }, [
          el('span', { class: 'conteo-num', text: String(conteo[store] ?? 0) }),
          el('span', { class: 'conteo-label', text: etiqueta }),
        ]))),
    ]);
  }

  /* ---------- Respaldo automático ---------- */

  /* ------------------------------------------------------------
     El historial: subir a la cuenta lo que este equipo ya tenía
     ------------------------------------------------------------
     Tres estados, y el del medio es el que importa.

     Nunca se ofreció   → la oferta, con los números a la vista.
     Se dijo que no     → el mismo botón, sin el bloque encima.
     Ya se subió        → una línea que lo recuerda.

     Que decir que no lo baje a botón en vez de hacerlo desaparecer es
     deliberado: si no volviera nunca, un click equivocado dejaría a este
     equipo sin poder subir su historial jamás. Y que no vuelva a
     ofrecerse en grande evita el cartel que se aprende a ignorar.
     ------------------------------------------------------------ */
  function bloqueHistorial() {
    if (!hist.resumen) return null;

    if (hist.hecho) {
      const cuando = new Date(hist.hecho.en).toLocaleDateString('es-CL');
      return el('p', { class: 'ayuda', text: `Historial subido el ${cuando}: ${hist.hecho.eventos} evento(s) y ${hist.hecho.ventas} venta(s).` });
    }

    if (hist.resumen.eventos === 0) return null;

    if (hist.subiendo) {
      return el('p', { class: 'ayuda', text: hist.avance
        ? `Subiendo el historial… ${hist.avance.hechos} de ${hist.avance.total}.`
        : 'Subiendo el historial…' });
    }

    const boton = el('button', {
      class: 'btn btn-primary', text: 'Subir el historial', onclick: subirHistorial,
    });

    // Ya dijo que no: queda el botón y nada más.
    if (hist.rechazado) {
      return el('div', {}, [
        el('p', { class: 'ayuda', text: `Este equipo tiene ${hist.resumen.eventos} evento(s) que la cuenta no conoce.` }),
        hist.mensaje ? el('p', { class: 'aviso-error', role: 'alert', text: hist.mensaje }) : null,
        el('div', { class: 'form-acciones' }, [boton]),
      ].filter(Boolean));
    }

    return el('div', { class: 'anulacion' }, [
      el('p', { class: 'anulacion-titulo', text: 'Este equipo tiene eventos que la cuenta no conoce' }),
      el('p', { class: 'ayuda', text: `${hist.resumen.eventos} evento(s), ${hist.resumen.ventas} venta(s) y ${hist.resumen.movimientos} movimiento(s), más el catálogo (${hist.resumen.bandas} banda(s), ${hist.resumen.productos} producto(s)).` }),
      /* La advertencia va en gris y no en rojo. Subir el historial es
         irreversible pero no destructivo: no borra ni pisa nada. El rojo
         de esta app está reservado para lo que puede romper algo — la
         restauración de un respaldo, ahí abajo, sí lo lleva. */
      el('p', { class: 'ayuda', text: 'Quedan guardados en la cuenta del sello. Desde acá no se pueden bajar.' }),
      hist.mensaje ? el('p', { class: 'aviso-error', role: 'alert', text: hist.mensaje }) : null,
      el('div', { class: 'form-acciones' }, [
        boton,
        el('button', { class: 'btn', text: 'Ahora no', onclick: async () => {
          await historial.rechazar();
          hist = { ...hist, rechazado: true };
          pintar();
        } }),
      ]),
    ].filter(Boolean));
  }

  async function subirHistorial() {
    // Guarda de re-entrada: dos clicks serían dos subidas simultáneas.
    if (hist.subiendo) return;
    hist = { ...hist, subiendo: true, mensaje: null, avance: null };
    pintar();

    const r = await historial.subir((avance) => { hist = { ...hist, avance }; pintar(); });

    hist = {
      ...hist,
      subiendo: false,
      mensaje: r.ok ? null : r.mensaje,
      hecho: r.ok ? await historial.yaSeImporto() : null,
    };
    if (r.ok) {
      estado.mensaje = {
        tipo: 'ok',
        texto: `Historial subido: ${r.resumen.eventos} evento(s) y ${r.resumen.ventas} venta(s).`
          + (r.resumen.catalogo === 'ya-estaba' ? ' El catálogo ya lo había subido otro equipo.' : ''),
      };
    }
    pintar();
  }

  /* ------------------------------------------------------------
     Sincronización: la cuenta de este equipo y qué falta subir
     ------------------------------------------------------------
     Vive en Configuración, junto al diagnóstico y los respaldos, porque
     es de la misma familia: cosas que se revisan ANTES de salir a un
     evento, no mientras se cobra.

     El login todavía no bloquea el arranque de la app. §4.9 dice que va
     a hacerlo, y se va a hacer, pero es el único cambio del proyecto que
     puede dejar una caja sin poder abrir: separarlo permite que esto se
     use —y se pruebe en un evento de verdad— antes de tomar ese riesgo.
     ------------------------------------------------------------ */
  function bloqueSincronizacion() {
    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Sincronización' }),
      ...(cuenta ? conCuenta() : sinCuenta()),
    ]);
  }

  function sinCuenta() {
    const usuario = el('input', { class: 'input', id: 'sinc-usuario', type: 'text',
      autocomplete: 'username', placeholder: 'usuario' });
    const clave = el('input', { class: 'input', id: 'sinc-clave', type: 'password',
      autocomplete: 'current-password', placeholder: 'contraseña' });

    async function entrar() {
      // Guarda de re-entrada, como toda acción asincrónica de esta app:
      // dos clicks son dos intentos, y los intentos están limitados.
      if (entrando) return;
      entrando = true;
      errorLogin = null;
      pintar();

      const r = await sesion.entrar({ usuario: usuario.value, clave: clave.value });
      entrando = false;
      if (!r.ok) errorLogin = r.mensaje;
      cuenta = await sesion.actual();
      pintar();
    }

    return [
      /* Se dice qué se gana, porque no es evidente y porque nada obliga
         a hacerlo: sin esto, el bloque sería un formulario sin motivo. */
      el('p', { class: 'ayuda', text: 'Con la cuenta del sello, las ventas de este equipo se copian al servidor mientras hay señal. La contraseña se tipea una sola vez por equipo.' }),
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'sinc-usuario', text: 'Usuario' }), usuario,
        ]),
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'sinc-clave', text: 'Contraseña' }), clave,
        ]),
      ]),
      errorLogin ? el('p', { class: 'aviso-error', role: 'alert', text: errorLogin }) : null,
      pendientesSueltas(),
      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary',
          text: entrando ? 'Entrando…' : 'Entrar',
          disabled: entrando,
          onclick: entrar,
        }),
      ]),
    ].filter(Boolean);
  }

  /* El contador cuando NO hay sesión. Se muestra igual —el dato es
     cierto— pero diciendo qué falta para que baje. Un número que sube y
     no se puede resolver sería una alarma falsa, y esta pantalla existe
     para lo contrario. */
  function pendientesSueltas() {
    if (!sinc.pendientes) return null;
    return el('p', { class: 'ayuda', text: `Hay ${sinc.pendientes} operación(es) guardadas esperando. Van a subir solas apenas este equipo inicie sesión.` });
  }

  function conCuenta() {
    const alDia = sinc.pendientes === 0;

    return [
      el('div', { class: 'auto-estado' }, [
        el('span', { class: `punto-estado ${alDia ? 'punto-ok' : 'punto-alerta'}` }),
        el('div', {}, [
          el('div', { text: `Cuenta: ${cuenta.sello?.nombre ?? 'sin nombre'}` }),
          el('div', { class: 'ayuda', text: alDia
            ? (sinc.ultimaSubida
              ? `Todo subido. Última vez, ${new Date(sinc.ultimaSubida).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}.`
              : 'Todo subido.')
            /* El número se dice tal cual, sin suavizarlo. Que haya cosas
               sin subir es NORMAL en un evento sin señal, y por eso el
               punto es ámbar y no rojo: no es una falla, es el estado
               que la app está hecha para aguantar. */
            : `${sinc.pendientes} sin subir. Suben solas cuando haya señal.` }),
        ]),
      ]),

      /* El único caso que sí hay que anunciar: el servidor rechazó algo
         de lo que este equipo mandó. No se arregla esperando, y el
         contador no va a bajar solo. */
      sinc.ultimoError ? el('p', { class: 'aviso-error', role: 'alert', text: sinc.ultimoError }) : null,

      bloqueHistorial(),
      bloqueServidor(),

      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn', text: 'Cerrar sesión en este equipo', onclick: async () => {
          await sesion.salir();
          cuenta = null;
          pintar();
        } }),
      ]),
    ].filter(Boolean);
  }

  /* ------------------------------------------------------------
     Lo que el servidor sabe de la cuenta (§4.25)
     ------------------------------------------------------------
     Los equipos del sello con lo que reportó el último latido de cada
     uno, y lo que quedó guardado del otro lado.

     Todavía NO es el panel del §4.25, que se lee desde el celular y a
     treinta cuadras: para eso hace falta una identidad que no sea una
     caja (el operador del §4.12, Fase 2), porque entrar desde el
     teléfono con la cuenta del sello registraría ese teléfono como un
     equipo más — un notebook fantasma en la lista que existe justo para
     contar notebooks.

     Lo que sí contesta, con la identidad que ya hay, son las mismas
     preguntas desde un equipo que entró. Con dos cajas en un evento,
     parado en una se ve cómo va la otra.
     ------------------------------------------------------------ */
  function bloqueServidor() {
    if (enElServidor.estado === 'pidiendo') {
      return el('p', { class: 'ayuda', text: 'Consultando la cuenta…' });
    }

    /* Sin señal esto no se puede contestar, y sin señal es el estado
       normal de un evento: no hay nada roto, hay menos información. Una
       línea gris, no un aviso rojo, y el resto del panel sigue — todo lo
       demás que muestra es local. */
    if (enElServidor.estado === 'falla') {
      return el('p', { class: 'ayuda', text: enElServidor.mensaje });
    }
    if (enElServidor.estado !== 'ok') return null;

    const datos = enElServidor.datos;

    return el('div', { class: 'bloque-servidor' }, [
      el('h4', { class: 'form-titulo', text: 'Los equipos de la cuenta' }),
      ...datos.equipos.map(filaEquipo),

      el('h4', { class: 'form-titulo', text: 'Lo que hay en el servidor' }),
      el('div', { class: 'conteos' }, Object.entries(ETIQUETAS_SERVIDOR).map(([clave, etiqueta]) =>
        el('div', { class: 'conteo' }, [
          el('span', { class: 'conteo-num', text: String(datos.guardado[clave] ?? 0) }),
          el('span', { class: 'conteo-label', text: etiqueta }),
        ]))),

      /* El renglón que evita la lectura equivocada. Los eventos y las
         ventas de arriba salen de la importación del historial; lo que
         pasa desde que este equipo entró se apila como operaciones y
         todavía nadie las aplica (eso es la Fase 3). Sin esta línea, un
         sello que vendió una noche entera vería los mismos cinco eventos
         de siempre y concluiría —razonablemente— que no subió nada. */
      el('p', { class: 'fila-sub', text: datos.guardado.ultimaOperacion
        ? `Última operación recibida ${servidor.hace(datos.guardado.ultimaOperacion)}.`
        : 'Todavía no llegó ninguna operación.' }),

      ...(datos.eventos.length > 0 ? [
        el('h4', { class: 'form-titulo', text: 'Los últimos eventos' }),
        ...datos.eventos.map(filaEvento),
      ] : []),
    ]);
  }

  /* Un equipo, con lo que dijo su último latido.

     EL PUNTO MIRA LO QUE EL EQUIPO REPORTÓ, no hace cuánto lo reportó.
     Un notebook apagado desde el jueves está perfecto: los eventos son
     los sábados. Si el color dependiera del silencio, este panel estaría
     en ámbar todos los lunes y el ámbar dejaría de querer decir algo.
     Cuándo se lo vio por última vez está en el texto, que es donde se
     lee sin que parezca una alarma. */
  function filaEquipo(equipo) {
    const salud = equipo.salud ?? null;
    const problemas = salud?.chequeos?.problemas ?? [];
    const pendientes = salud?.pendientes ?? null;

    const atencion = equipo.revocado
      || Boolean(salud?.trabada)
      || pendientes > 0
      || problemas.length > 0;

    /* Gris —y no verde— para el que nunca latió: no dijo que está bien,
       no dijo nada. Entró antes de que el latido existiera, o entró y se
       cerró sin llegar a mandar el primero. */
    const punto = (salud || equipo.revocado)
      ? (atencion ? 'punto-alerta' : 'punto-ok')
      : 'punto-apagado';

    const detalle = [
      servidor.version(equipo.version),
      salud?.instalada ? 'instalada' : null,
      pendientes === null ? null : (pendientes === 0 ? 'al día' : `${pendientes} sin subir`),
      espacioLibre(salud?.espacio),
      servidor.hace(equipo.vistoEn),
    ].filter(Boolean).join(' · ');

    const esteEquipo = equipo.id === cuenta?.dispositivoId;

    return el('div', { class: 'auto-estado' }, [
      el('span', { class: `punto-estado ${punto}`, 'aria-hidden': 'true' }),
      el('div', {}, [
        el('div', { text: (equipo.nombre || 'Equipo sin nombre') + (esteEquipo ? ' · este equipo' : '') }),
        el('div', { class: 'fila-sub', text: detalle || 'Todavía no reportó nada.' }),
        equipo.revocado
          ? el('div', { class: 'fila-sub', text: 'Dado de baja: no puede subir ni volver a entrar.' })
          : null,
        salud?.trabada
          ? el('div', { class: 'fila-sub', text: `Cola trabada: ${salud.trabada}` })
          : null,
        problemas.length > 0
          ? el('div', { class: 'fila-sub', text: `Diagnóstico: ${problemas.map((p) => p.titulo).join(', ')}` })
          : null,
      ].filter(Boolean)),
    ]);
  }

  /* El espacio se dice como lo que QUEDA y no como lo usado: la pregunta
     de antes de salir es "¿aguanta la noche?", no "¿cuánto pesa la
     base?". En GB arriba del giga, porque «58412 MB» no se lee. */
  function espacioLibre(espacio) {
    if (!espacio?.totalMB) return null;
    const libres = espacio.totalMB - (espacio.usadoMB ?? 0);
    return libres >= 1024 ? `${Math.round(libres / 1024)} GB libres` : `${libres} MB libres`;
  }

  /* Un evento, con lo VENDIDO y no con el arqueo: el arqueo lo arma el
     informe con el efectivo inicial, la comisión y las devoluciones por
     medio de pago, y calcularlo en un segundo lugar es la forma
     garantizada de que algún día los dos números no coincidan. */
  function filaEvento(evento) {
    const cuando = evento.abiertoEn
      ? new Date(evento.abiertoEn).toLocaleDateString('es-CL')
      : null;

    return el('div', { class: 'linea-calculo' }, [
      el('span', { text: `${evento.titulo || cuando || 'Evento'}${evento.cerradoEn ? '' : ' · abierto'}` }),
      el('span', { class: 'precio', text: `${evento.ventas} venta(s) · ${formatearCLP(evento.vendido)}` }),
    ]);
  }

  function bloqueAutomatico() {
    const contenido = [
      el('h3', { class: 'form-titulo', text: 'Respaldo automático' }),
    ];

    if (auto.modo === 'no-soportado') {
      contenido.push(
        el('p', { class: 'ayuda', text: 'Este navegador no permite que la app escriba en una carpeta. En Chrome o Edge sí funciona; mientras tanto, descarga el respaldo a mano.' }),
      );
      return el('div', { class: 'tarjeta bloque' }, contenido);
    }

    if (auto.modo === 'sin-carpeta') {
      contenido.push(
        el('p', { class: 'ayuda', text: 'Una copia cada 15 minutos en la carpeta que elijas.' }),
        el('button', { class: 'btn btn-primary', text: 'Elegir carpeta…', onclick: elegirCarpeta }),
      );
      return el('div', { class: 'tarjeta bloque' }, contenido);
    }

    // Ya hay carpeta: mostramos su nombre y el estado.
    contenido.push(
      el('div', { class: 'auto-estado' }, [
        el('span', {
          class: `punto-estado ${auto.modo === 'activo' ? 'punto-ok' : 'punto-alerta'}`,
          'aria-hidden': 'true',
        }),
        el('div', {}, [
          el('div', { text: auto.modo === 'activo' ? `Guardando en «${auto.carpeta}»` : `Pausado — falta permiso sobre «${auto.carpeta}»` }),
          el('div', {
            class: 'fila-sub',
            text: auto.ultimo
              ? `Última copia: ${new Date(auto.ultimo).toLocaleString('es-CL')}`
              : 'Todavía no se guardó ninguna copia.',
          }),
        ]),
      ]),
    );

    if (auto.modo === 'sin-permiso') {
      contenido.push(
        el('p', { class: 'ayuda', text: 'Falta confirmar el acceso a la carpeta.' }),
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn btn-primary', text: 'Reactivar', onclick: reactivar }),
          el('button', { class: 'btn', text: 'Elegir otra carpeta…', onclick: elegirCarpeta }),
        ]),
      );
    } else {
      contenido.push(
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn', text: 'Guardar copia ahora', onclick: respaldarAhora }),
          el('button', { class: 'btn', text: 'Cambiar carpeta…', onclick: elegirCarpeta }),
        ]),
      );
    }

    return el('div', { class: 'tarjeta bloque' }, contenido);
  }

  function elegirCarpeta() {
    respaldoAuto.elegirCarpeta()
      .then((nombre) => {
        // null = el usuario cerró el selector sin elegir.
        if (nombre) estado.mensaje = { tipo: 'ok', texto: `Respaldo automático activado en «${nombre}».` };
        return refrescar();
      })
      .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
  }

  function reactivar() {
    respaldoAuto.reactivar()
      .then((ok) => {
        estado.mensaje = ok
          ? { tipo: 'ok', texto: 'Respaldo automático reactivado.' }
          : { tipo: 'error', texto: 'No se dio permiso a la carpeta.' };
        return refrescar();
      })
      .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
  }

  function respaldarAhora() {
    respaldoAuto.respaldarAhora()
      .then((r) => {
        estado.mensaje = r.ok
          ? { tipo: 'ok', texto: r.sinCambios ? 'La copia ya estaba al día.' : 'Copia guardada en la carpeta.' }
          : { tipo: 'error', texto: r.motivo };
        return refrescar();
      })
      .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
  }

  /* ---------- Respaldo y restauración ---------- */

  function bloqueRespaldo() {
    function descargarRespaldo() {
      exportar.respaldoCompleto()
        .then((respaldo) => {
          descargarArchivo(
            exportar.nombreConFecha('respaldo-caja', 'json'),
            JSON.stringify(respaldo, null, 2),
            'application/json',
          );
          estado.mensaje = { tipo: 'ok', texto: 'Respaldo descargado. Guárdalo en un lugar seguro.' };
          pintar();
        })
        .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
    }

    // El input de archivo va oculto: el botón visible lo dispara. Un
    // <input type="file"> crudo se ve distinto en cada navegador.
    const inputArchivo = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
    inputArchivo.addEventListener('change', () => {
      const archivo = inputArchivo.files?.[0];
      if (!archivo) return;
      archivo.text()
        .then((texto) => {
          const respaldo = JSON.parse(texto);
          estado.archivoPendiente = { nombre: archivo.name, respaldo };
          estado.mensaje = null;
          pintar();
        })
        .catch(() => {
          estado.mensaje = { tipo: 'error', texto: 'No se pudo leer el archivo: no parece un .json válido.' };
          pintar();
        });
    });

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Respaldo' }),
      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn btn-primary', text: 'Descargar respaldo (.json)', onclick: descargarRespaldo }),
        el('button', { class: 'btn', text: 'Restaurar desde archivo…', onclick: () => inputArchivo.click() }),
      ]),
      inputArchivo,

      estado.archivoPendiente ? confirmacionRestaurar() : null,
    ]);
  }

  /* Restaurar pisa todo lo que haya, así que antes de hacerlo mostramos
     qué trae el archivo y pedimos confirmación explícita. */
  function confirmacionRestaurar() {
    const { nombre, respaldo } = estado.archivoPendiente;
    const datos = respaldo?.datos ?? {};
    const fecha = respaldo?.exportadoEl
      ? new Date(respaldo.exportadoEl).toLocaleString('es-CL')
      : 'fecha desconocida';

    function confirmar(evento) {
      // Restaurar reemplaza toda la base: que se dispare dos veces no
      // corrompe nada (la segunda escribe lo mismo), pero son dos borrados
      // completos seguidos y no hay razón para permitirlo.
      if (evento?.currentTarget) evento.currentTarget.disabled = true;

      exportar.restaurarRespaldo(respaldo)
        .then(() => {
          estado.archivoPendiente = null;
          estado.mensaje = { tipo: 'ok', texto: 'Respaldo restaurado. Los datos anteriores fueron reemplazados.' };
          return refrescar();
        })
        .catch((err) => {
          estado.archivoPendiente = null;
          estado.mensaje = { tipo: 'error', texto: err.message };
          pintar();
        });
    }

    return el('div', { class: 'anulacion' }, [
      el('p', { class: 'anulacion-titulo', text: `Restaurar «${nombre}»` }),
      el('p', { class: 'ayuda', text: `Respaldo del ${fecha}. Trae ${(datos.sales ?? []).length} venta(s), ${(datos.products ?? []).length} producto(s) y ${(datos.bands ?? []).length} banda(s).` }),
      el('p', { class: 'aviso-error', role: 'alert', text: 'Esto reemplaza TODOS los datos actuales. Si lo que tienes ahora te sirve, descarga primero un respaldo.' }),
      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn btn-sm btn-peligro', text: 'Sí, reemplazar todo', onclick: confirmar }),
        el('button', { class: 'btn btn-sm', text: 'Cancelar', onclick: () => { estado.archivoPendiente = null; pintar(); } }),
      ]),
    ]);
  }

  /* Los datos los pide app.js cada vez que se ABRE el panel, no al
     arrancar la app: así los conteos son los de ese momento y no los de
     cuando se cargó la página hace tres horas.

     diagnosticar() se expone aparte porque es lo único de este panel que
     sí corre al arrancar, con el panel cerrado: uno de los chequeos es el
     que registra el service worker. */
  return { refrescar, diagnosticar };
}
