/* ============================================================
   VISTA-EVENTOS.JS — Fase 1: la casa de la app
   ------------------------------------------------------------
   Es lo primero que se ve cuando no hay ningún evento abierto, y
   tiene una sola tarea principal: abrir uno.

   Debajo, la lista de eventos anteriores. Tocar uno abre su detalle:
   el mismo resumen y la misma lista de ventas que se ven durante el
   evento, pero sin poder tocar nada. Un evento cerrado es un hecho
   consumado.

   Con una excepción, la comisión de tarjeta: se puede corregir aunque el
   evento esté cerrado. Lo consumado es lo que se vendió y lo que se
   contó; cuánto se quedó el proveedor del posnet no cambia ninguna venta
   ni el arqueo (ver bloqueComision más abajo).

   Abrir un evento no se resuelve acá: lleva a vista-apertura.js, que es
   donde se declaran el efectivo y la comisión, y se revisa el stock.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import * as informe from './informe.js';
import * as instalar from './instalar.js';
import * as ventasDom from './ventas.js';
import * as ajustes from './ajustes.js';
import * as eventosRemotos from './eventos-remotos.js';
/* Tres cosas y no siete: desde que la pantalla del evento se arma en
   piezas-evento.js, acá no se nombra ningún bloque suelto. Los tonos y
   los movimientos también se piden allá (cargarEvento), así que sus
   módulos ya no hacen falta en este archivo. */
import { cargarEvento, bloquesDeEvento, crearListaVentas } from './piezas-evento.js';

export function montarVistaEventos(contenedor, { alIrAApertura, alReabrir, alUnirse } = {}) {
  const estado = {
    viendoId: null,     // evento pasado que se está inspeccionando
    error: null,
    aviso: null,        // confirmación de un cambio (la comisión guardada)
    reabriendo: false,  // hay una reapertura en curso (guarda de re-entrada)
    guardandoComision: false,
    // Lo que se está tecleando en el campo de comisión; null = mostrar lo
    // que rige. Sobrevive a los repintados, que es lo que hace falta
    // cuando el valor se rechaza y hay que ver qué se escribió.
    comisionTexto: null,
  };

  let lista = [];
  let breves = new Map();   // id de evento -> { totalVendido, nVentas } para la lista
  /* El evento abierto del sello, según el servidor. 'sin-pedir' mientras
     no se preguntó; queda en 'falla' sin señal y no se muestra nada, que
     es lo correcto: esta pantalla es local y tiene que funcionar igual
     con el servidor caído. */
  let enElSello = { estado: 'sin-pedir' };
  let uniendose = false;
  let errorUnirse = null;
  let detalle = null;   // { turno, resumen } del evento que se inspecciona

  // La lista de ventas del detalle va en solo lectura: sin 'alAnular'.
  const listaVentas = crearListaVentas({ alCambiar: () => pintar() });

  /* El aviso de "se puede instalar" puede llegar despues de que esta
     pantalla ya se dibujó, y también desaparece al instalar. En los dos
     casos hay que repintar para que la tarjeta aparezca o se vaya. */
  instalar.alCambiar(() => pintar());

  async function refrescar() {
    lista = await turnos.listarTurnos();

    /* El total de cada evento para mostrarlo en su fila. Es una consulta
       liviana por evento (solo las cabeceras de venta, no los ítems), y van
       en paralelo. Sin esto la lista era solo fecha y título: no se veía de
       un vistazo qué evento movió dinero y cuál casi nada. */
    breves = new Map(await Promise.all(
      lista.map(async (t) => [t.id, await turnos.resumenBreve(t.id)]),
    ));

    if (estado.viendoId) {
      // La misma carga que usa la pantalla de Ventas: un evento se lee
      // igual se lo esté vendiendo o revisando (ver piezas-evento.js).
      const turno = await turnos.obtenerTurno(estado.viendoId);
      detalle = turno ? await cargarEvento(turno) : null;
      if (!detalle) estado.viendoId = null;
    } else {
      detalle = null;
    }
    pintar();

    /* Al final y sin bloquear: todo lo de arriba es local y tiene que
       estar en pantalla aunque el servidor no conteste nunca. Misma
       forma que el panel de Configuración. */
    await preguntarPorElSello();
  }

  /* ¿El sello tiene un evento abierto que este equipo no conoce?
     ------------------------------------------------------------
     Se pregunta cada vez que se muestra esta pantalla, y no en un
     temporizador: acá se llega al empezar la noche o al cerrar un
     evento, que son exactamente los dos momentos en que la respuesta
     importa. Un reloj preguntando cada treinta segundos gastaría señal
     durante horas para contestar lo mismo. */
  async function preguntarPorElSello() {
    enElSello = { estado: 'pidiendo' };
    const r = await eventosRemotos.eventoAbierto();
    enElSello = r.ok ? { estado: 'ok', evento: r.evento } : { estado: 'falla' };
    pintar();
  }

  function pintar() {
    const piezas = detalle ? vistaDetalle() : vistaLista();
    contenedor.replaceChildren(...piezas.filter(Boolean));
  }

  /* ---------- Lista de eventos + apertura ---------- */

  function vistaLista() {
    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('h2', { text: 'Eventos' }),
      ]),
      llamadaInstalar(),
      llamadaUnirse(),
      llamadaApertura(),
      lista.length ? listaEventos() : el('p', { class: 'vacio', text: 'Todavía no hay eventos. Abre el primero acá arriba.' }),
    ];
  }

  /* La invitación a instalar va en la vista inicial, arriba de todo:
     es lo que hay que hacer UNA vez, con internet, antes del evento.
     Enterarse recién en el lugar, sin señal, es tarde.

     Solo aparece si el navegador dice que se puede instalar. Cuando la
     app ya está instalada (o corriendo como PWA) no hay evento, así
     que la tarjeta no se dibuja y no queda ocupando lugar. */
  function llamadaInstalar() {
    if (!instalar.disponible()) return null;

    // El título sería el mismo texto del botón; queda solo el porqué.
    return el('div', { class: 'tarjeta bloque' }, [
      el('p', { class: 'ayuda', text: 'Hazlo ahora, con señal: en el evento puede no haber.' }),
      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary',
          text: 'Instalar la aplicación',
          onclick: () => instalar.pedir(),
        }),
      ]),
    ]);
  }

  /* Abrir un evento no es apretar un botón y listo: hay que declarar el
     efectivo y revisar el stock. Por eso lleva a su propia pantalla, en
     vez de resolverse con un campo suelto acá. */
  /* ------------------------------------------------------------
     Unirse al evento que el sello ya tiene abierto (Fase 3c)
     ------------------------------------------------------------
     Va ARRIBA de "Abrir un evento" y no debajo, porque cuando aparece
     es la acción correcta y la de abajo es el error que viene a evitar:
     un segundo equipo que abre su propio evento parte la tocata en dos
     arqueos que no cuadran ninguno.

     Solo aparece si el evento del servidor no está en la lista de acá.
     Si ya está —porque este equipo lo abrió, o porque se unió antes y
     lo cerró— no hay nada que ofrecer. */
  function llamadaUnirse() {
    if (enElSello.estado !== 'ok' || !enElSello.evento) return null;
    if (lista.some((t) => t.id === enElSello.evento.id)) return null;

    const remoto = enElSello.evento;
    const desde = new Date(remoto.openedAt);

    return el('div', { class: 'tarjeta bloque' }, [
      el('p', { class: 'anulacion-titulo', text: 'El sello tiene un evento abierto' }),
      /* Dos líneas y no una: la hora la escribe el navegador y en
         castellano termina en punto («04:11 a. m.»), así que cualquier
         frase pegada atrás quedaba con dos puntos seguidos. */
      el('p', { class: 'ayuda', text: `«${remoto.title ?? 'sin título'}» · desde las `
        + desde.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) }),
      el('p', { class: 'ayuda', text: 'Unirse trae también el catálogo.' }),

      errorUnirse ? el('p', { class: 'aviso-error', role: 'alert', text: errorUnirse }) : null,

      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary',
          text: uniendose ? 'Uniéndose…' : 'Unirse al evento',
          disabled: uniendose,
          onclick: unirseAlEvento,
        }),
      ]),
    ].filter(Boolean));
  }

  async function unirseAlEvento() {
    // Guarda de re-entrada, como toda acción asincrónica de esta app.
    if (uniendose) return;
    uniendose = true;
    errorUnirse = null;
    pintar();

    const r = await eventosRemotos.unirse();

    uniendose = false;
    errorUnirse = r.ok ? null : r.mensaje;
    pintar();

    /* Y a vender. No hace falta refrescar esta pantalla: el evento pasa
       a ser el abierto de este equipo, así que lo que corresponde es la
       caja — igual que después de abrir uno. */
    if (r.ok) alUnirse?.();
  }

  function llamadaApertura() {
    /* El botón suelto, sin tarjeta alrededor. Cuando la tarjeta explicaba
       algo, envolverlo tenía sentido; vaciada de texto quedaba un recuadro
       grande con un botón chico arriba a la izquierda y mucho aire al
       lado, que se lee como algo a medio cargar. Es la acción principal de
       la pantalla: que ocupe el ancho y se note. */
    return el('button', {
      class: 'btn btn-primary btn-abrir-evento',
      text: 'Abrir un evento',
      onclick: () => alIrAApertura?.(),
    });
  }

  /* "Historial" y no "Eventos anteriores": el encabezado de la pantalla ya
     dice Eventos, y además acá puede aparecer uno todavía abierto —raro,
     pero la lista no lo excluye—, con lo cual "anteriores" mentiría. */
  function listaEventos() {
    return el('div', { class: 'tarjeta bloque' }, [
      el('div', { class: 'bloque-cabecera' }, [
        el('h3', { class: 'form-titulo', text: 'Historial' }),
        el('span', { class: 'chip', text: `${lista.length} evento${lista.length === 1 ? '' : 's'}` }),
      ]),
      el('ul', { class: 'lista-eventos' }, lista.map(filaEvento)),
    ]);
  }

  /* La fecha como bloque a la izquierda de cada fila.
     ------------------------------------------------------------
     Es la columna que ordena la lista, y puesta al principio de cada fila
     deja recorrer la cronología de un vistazo, sin leer una palabra —que
     es como se busca un evento: por cuándo fue—. Antes iba disuelta en la
     línea gris de abajo, entre la hora y el número de ventas.

     El año solo aparece cuando NO es el de hoy. Escrito en todas las filas
     es la parte que menos distingue una de otra; ausente, su presencia
     avisa que ese evento es de otra temporada. */
  function bloqueFecha(d) {
    const mes = d.toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
    const otroAnio = d.getFullYear() !== new Date().getFullYear();

    return el('span', { class: 'evento-fecha' }, [
      el('span', { class: 'evento-dia', text: String(d.getDate()).padStart(2, '0') }),
      el('span', { class: 'evento-mes', text: mes }),
      otroAnio ? el('span', { class: 'evento-anio', text: String(d.getFullYear()) }) : null,
    ].filter(Boolean));
  }

  function filaEvento(turno) {
    const d = new Date(turno.openedAt);
    const hora = d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const abierto = !turno.closedAt;

    const breve = breves.get(turno.id) ?? { totalVendido: 0, nVentas: 0 };
    const sub = `${abierto ? `Desde las ${hora}` : hora} · ${breve.nVentas} venta${breve.nVentas === 1 ? '' : 's'}`;

    /* El descuadre del cierre, si lo hubo. Es lo que uno viene a buscar
       cuando repasa eventos viejos, y hasta ahora había que entrar a cada
       uno para enterarse. Mismo color que en el detalle: ámbar, que acá
       quiere decir "mirá este". */
    const dif = turno.difference;
    const descuadre = !abierto && Number.isFinite(dif) && dif !== 0
      ? el('span', { class: 'dif-alerta', text: ` · caja ${dif > 0 ? '+' : ''}${formatearCLP(dif)}` })
      : null;

    return el('li', { class: 'evento-item' }, [
      el('button', {
        class: 'evento-abrir',
        onclick: () => { estado.viendoId = turno.id; limpiarEdicion(); refrescar(); },
      }, [
        // span y no div: dentro de un <button> solo va contenido de texto.
        bloqueFecha(d),
        el('span', { class: 'evento-datos' }, [
          el('span', { class: 'evento-cabeza' }, [
            el('span', { class: 'evento-titulo', text: turnos.tituloDe(turno) }),
            abierto ? el('span', { class: 'chip chip-abierto', text: 'Abierto' }) : null,
          ].filter(Boolean)),
          el('span', { class: 'fila-sub' }, [
            el('span', { text: sub }),
            descuadre,
          ].filter(Boolean)),
        ]),
        /* El total es su propia columna a la derecha, y no la última cosa
           de la primera línea: ahí quedaba a la altura del título mientras
           el chevron se centraba entre las dos líneas, y los dos elementos
           del extremo derecho se leían escalonados. */
        el('span', { class: 'evento-monto', text: formatearCLP(breve.totalVendido) }),
        el('span', { class: 'venta-chevron', 'aria-hidden': 'true', text: '›' }),
      ]),
    ]);
  }

  function imprimirInforme(turno) {
    informe.abrirInformeDeEvento(turno)
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  /* Reabrir descarta el arqueo del cierre, así que se confirma primero: no
     es un click que uno quiera acertar de casualidad. La guarda de
     re-entrada evita que un doble click dispare dos reaperturas. */
  function reabrir(turno) {
    if (estado.reabriendo) return;
    const ok = window.confirm(
      'Vas a reabrir este evento para seguir vendiendo. Se descarta el conteo del cierre (efectivo e inventario): se vuelve a contar al cerrar de nuevo. ¿Continuás?'
    );
    if (!ok) return;

    estado.reabriendo = true;
    turnos.reabrirTurno(turno.id)
      .then(() => { estado.reabriendo = false; estado.viendoId = null; alReabrir?.(); })
      .catch((err) => { estado.reabriendo = false; estado.error = err.message; pintar(); });
  }

  /* Al entrar o salir de un detalle se descartan los mensajes y lo que
     hubiera a medio escribir: son de ese evento, no del siguiente. */
  function limpiarEdicion() {
    estado.error = null;
    estado.aviso = null;
    estado.comisionTexto = null;
  }

  /* ---------- Detalle de un evento (casi todo, solo lectura) ---------- */

  function vistaDetalle() {
    const { turno, resumen } = detalle;
    const fecha = new Date(turno.openedAt).toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('button', {
          class: 'enlace-volver', text: '‹ Volver a eventos',
          onclick: () => { estado.viendoId = null; limpiarEdicion(); refrescar(); },
        }),
        el('div', { class: 'detalle-titulo' }, [
          el('h2', { text: turnos.tituloDe(turno) }),
          turno.closedAt ? null : el('span', { class: 'chip chip-abierto', text: 'Abierto' }),
        ].filter(Boolean)),
        el('p', { class: 'fila-sub', text: fecha }),
        el('div', { class: 'form-acciones' }, [
          el('button', {
            class: 'btn btn-primary', text: 'Informe (PDF)',
            title: 'Abrir el informe para imprimir o guardar como PDF',
            onclick: () => imprimirInforme(turno),
          }),
          // Solo tiene sentido reabrir lo que está cerrado.
          turno.closedAt ? el('button', {
            class: 'btn', text: 'Reabrir evento',
            title: 'Volver a la caja para seguir vendiendo en este evento',
            onclick: () => reabrir(turno),
          }) : null,
        ].filter(Boolean)),
      ]),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      estado.aviso ? el('p', { class: 'ayuda ayuda-ok', role: 'status', text: estado.aviso }) : null,
      ...bloquesDeEvento(detalle, {
        listaVentas,
        revision: true,
        comision: bloqueComision(turno, resumen),
      }),
    ];
  }

  /* ---------- Comisión de tarjeta de este evento ----------
     El único campo editable del detalle, y una REPARACIÓN: la comisión se
     declara al abrir el evento, junto al efectivo inicial (ver
     vista-apertura.js). Esto existe para cuando el número declarado
     resulta estar mal —el proveedor cambió la tasa y la liquidación lo
     dice semanas después— y para los eventos abiertos antes de que la
     apertura la pidiera, que llegan acá sin porcentaje propio.

     Corregirlo no toca ninguna venta ni el arqueo —ese dinero nunca estuvo
     en el cajón—, solo cambia lo que el informe le descuenta a cada banda.
     Por eso se puede sobre un evento cerrado sin romper la regla de que un
     cierre es un hecho consumado: lo consumado es lo que se vendió y lo que
     se contó, no lo que terminó cobrando el banco.

     La alternativa era obligar a reabrir el evento, y reabrir descarta el
     conteo: habría que recontar la caja entera para cambiar un número que
     nunca estuvo en ella.

     Si no hubo ni un peso cobrado con tarjeta el bloque no se dibuja: no
     hay nada sobre qué aplicar un porcentaje. */
  function bloqueComision(turno, resumen) {
    const cobradoTarjeta = resumen.porMedio[ventasDom.TARJETA]?.cobrado ?? 0;
    if (cobradoTarjeta === 0) return null;

    const pct = detalle.pctComision;
    const comision = ajustes.comisionSobre(cobradoTarjeta, pct);
    /* null = evento abierto antes de que la apertura pidiera la comisión;
       se está mostrando el último porcentaje usado, a la espera de que
       alguien lo confirme. En los eventos nuevos nunca es null. */
    const propia = turno.cardFeePct != null;

    const input = el('input', {
      class: 'input input-num',
      id: 'comision-evento',
      type: 'number', min: '0', max: '100', step: '0.01', inputmode: 'decimal',
      value: estado.comisionTexto ?? String(pct),
      oninput: (evento) => { estado.comisionTexto = evento.currentTarget.value; },
    });

    return el('div', { class: 'tarjeta bloque' }, [
      el('div', { class: 'bloque-cabecera' }, [
        el('h3', { class: 'form-titulo', text: 'Comisión de tarjeta' }),
        el('span', { class: 'chip', text: propia ? 'De este evento' : 'Último valor usado' }),
      ]),
      el('div', { class: 'linea-calculo' }, [
        el('span', { text: 'Cobrado con tarjeta' }),
        el('span', { class: 'precio', text: formatearCLP(cobradoTarjeta) }),
      ]),
      el('div', { class: 'linea-calculo linea-total' }, [
        el('span', { text: `Comisión (${ajustes.formatearPorcentaje(pct)})` }),
        el('span', { class: 'precio fuerte', text: comision > 0 ? '−' + formatearCLP(comision) : '—' }),
      ]),

      /* El control se va al borde derecho, donde están los montos que
         modifica. La etiqueta sigue pegada arriba de su casilla —que es
         como se pide un dato acá—, pero el bloque entero alineado a la
         izquierda dejaba la casilla debajo de la palabra "Comisión" y a
         media tarjeta del número que cambia. */
      el('div', { class: 'form-fila form-fila-derecha' }, [
        el('div', { class: 'campo' }, [
          el('label', { for: 'comision-evento', text: 'Porcentaje (%)' }),
          input,
        ]),
        el('div', { class: 'campo campo-boton' }, [
          el('button', {
            class: 'btn btn-primary',
            // "Corregir" y no "Guardar": el porcentaje ya se declaró al
            // abrir el evento, así que esto siempre está cambiando algo.
            text: 'Corregir',
            disabled: estado.guardandoComision ? true : null,
            onclick: () => guardarComision(turno, input.value),
          }),
        ]),
      ]),
    ]);
  }

  /* Guarda de re-entrada como toda escritura de la app. Después de guardar
     hay que refrescar: la comisión cambia la tabla por banda de arriba. */
  function guardarComision(turno, valor) {
    if (estado.guardandoComision) return;
    estado.guardandoComision = true;
    estado.error = null;
    estado.aviso = null;

    turnos.fijarComisionTarjeta(turno.id, valor)
      .then((actualizado) => {
        estado.guardandoComision = false;
        estado.comisionTexto = null;
        estado.aviso = `Comisión de este evento: ${ajustes.formatearPorcentaje(actualizado.cardFeePct)}. Vuelve a generar el informe para que salga con el número nuevo.`;
        return refrescar();
      })
      .catch((err) => {
        estado.guardandoComision = false;
        estado.error = err.message;
        pintar();
      });
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
