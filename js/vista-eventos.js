/* ============================================================
   VISTA-EVENTOS.JS — Fase 1: la casa de la app
   ------------------------------------------------------------
   Es lo primero que se ve cuando no hay ningún evento abierto, y
   tiene una sola tarea principal: abrir uno.

   Debajo, la lista de eventos anteriores. Tocar uno abre su detalle
   en SOLO LECTURA: el mismo resumen y la misma lista de ventas que
   se ven durante el evento, pero sin poder tocar nada. Un evento
   cerrado es un hecho consumado.

   Abrir un evento no se resuelve acá: lleva a vista-apertura.js, que
   es donde se declara el efectivo y se revisa el stock.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import * as exportar from './exportar.js';
import * as informe from './informe.js';
import * as movimientos from './movimientos.js';
import * as instalar from './instalar.js';
import { bloqueResumen, bloquePorBanda, bloqueEfectivo, bloqueMovimientos, crearListaVentas } from './piezas-evento.js';

export function montarVistaEventos(contenedor, { alIrAApertura, alReabrir } = {}) {
  const estado = {
    viendoId: null,     // evento pasado que se está inspeccionando
    error: null,
    reabriendo: false,  // hay una reapertura en curso (guarda de re-entrada)
  };

  let lista = [];
  let breves = new Map();   // id de evento -> { totalVendido, nVentas } para la lista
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
       un vistazo qué evento movió plata y cuál casi nada. */
    breves = new Map(await Promise.all(
      lista.map(async (t) => [t.id, await turnos.resumenBreve(t.id)]),
    ));

    if (estado.viendoId) {
      const turno = await turnos.obtenerTurno(estado.viendoId);
      detalle = turno
        ? {
            turno,
            resumen: await turnos.resumenTurno(turno),
            movimientos: await movimientos.listarDeTurno(turno.id),
          }
        : null;
      if (!detalle) estado.viendoId = null;
    } else {
      detalle = null;
    }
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
        el('p', { class: 'muted', text: 'Abre un evento para empezar a vender. Abajo están los anteriores, para consultarlos.' }),
      ]),
      llamadaInstalar(),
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

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Instalar la aplicación' }),
      el('p', { class: 'ayuda', text: 'Instálala en este equipo para que funcione sin internet y se abra como una aplicación, sin barra del navegador. Hazlo ahora, con señal: en el evento puede no haber.' }),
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
  function llamadaApertura() {
    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Abrir un evento' }),
      el('p', { class: 'ayuda', text: 'Vas a declarar el efectivo con el que arrancas y a revisar el stock de cada producto. Eso queda como punto de partida para el cierre.' }),
      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary btn-abrir-evento',
          text: 'Abrir un evento',
          onclick: () => alIrAApertura?.(),
        }),
      ]),
    ]);
  }

  function listaEventos() {
    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Eventos anteriores' }),
      el('ul', { class: 'lista-eventos' }, lista.map(filaEvento)),
    ]);
  }

  function filaEvento(turno) {
    const fecha = new Date(turno.openedAt).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' });
    const hora = new Date(turno.openedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const abierto = !turno.closedAt;

    // Sin título, la fecha hace ese trabajo y pasa a la línea de arriba.
    const encabezado = turno.title || fecha;
    const cuando = turno.title
      ? `${fecha} · ${abierto ? `Desde las ${hora}` : hora}`
      : (abierto ? `Desde las ${hora}` : hora);

    const breve = breves.get(turno.id) ?? { totalVendido: 0, nVentas: 0 };
    const sub = `${cuando} · ${breve.nVentas} venta${breve.nVentas === 1 ? '' : 's'}`;

    /* El botón de exportar va FUERA del que abre el detalle: un botón
       dentro de otro botón no es HTML válido, y además tocar "ZIP" no
       debería llevarte a otra pantalla. */
    return el('li', { class: 'evento-item' }, [
      el('button', {
        class: 'evento-abrir',
        onclick: () => { estado.viendoId = turno.id; refrescar(); },
      }, [
        // span y no div: dentro de un <button> solo va contenido de texto.
        el('span', { class: 'evento-datos' }, [
          el('span', { class: 'evento-cabeza' }, [
            el('span', { class: 'evento-fecha', text: encabezado }),
            abierto ? el('span', { class: 'chip chip-abierto', text: 'Abierto' }) : null,
            // El total, a la derecha de la fila: es el dato que más se busca.
            el('span', { class: 'evento-monto', text: formatearCLP(breve.totalVendido) }),
          ].filter(Boolean)),
          el('span', { class: 'fila-sub', text: sub }),
        ]),
        el('span', { class: 'venta-chevron', 'aria-hidden': 'true', text: '›' }),
      ]),
      el('button', {
        class: 'btn btn-sm', text: 'ZIP',
        title: 'Descargar el reporte de este evento para Excel',
        onclick: () => descargarReporte(turno),
      }),
    ]);
  }

  function descargarReporte(turno) {
    exportar.descargarReporteDeEvento(turno)
      .catch((err) => { estado.error = err.message; pintar(); });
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

  /* ---------- Detalle de un evento (solo lectura) ---------- */

  function vistaDetalle() {
    const { turno, resumen } = detalle;
    const fecha = new Date(turno.openedAt).toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('button', {
          class: 'enlace-volver', text: '‹ Volver a eventos',
          onclick: () => { estado.viendoId = null; refrescar(); },
        }),
        el('div', { class: 'detalle-titulo' }, [
          el('h2', { text: turno.title || fecha }),
          turno.closedAt ? null : el('span', { class: 'chip chip-abierto', text: 'Abierto' }),
        ].filter(Boolean)),
        turno.title ? el('p', { class: 'fila-sub', text: fecha }) : null,
        el('p', { class: 'muted', text: turno.closedAt
          ? 'Evento cerrado. Se muestra tal como quedó. Si te cerraste de más, podés reabrirlo para seguir vendiendo.'
          : 'Este evento sigue abierto.' }),
        el('div', { class: 'form-acciones' }, [
          el('button', {
            class: 'btn btn-primary', text: 'Informe (PDF)',
            title: 'Abrir el informe para imprimir o guardar como PDF',
            onclick: () => imprimirInforme(turno),
          }),
          el('button', {
            class: 'btn', text: 'Datos (.zip)',
            title: 'Descargar el reporte de este evento para Excel',
            onclick: () => descargarReporte(turno),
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
      bloqueResumen(turno, resumen),
      bloquePorBanda(resumen),
      bloqueEfectivo(turno, resumen),
      bloqueInventario(turno),
      listaVentas.nodo(resumen),
      bloqueMovimientos(detalle.movimientos),
    ];
  }

  /* Cómo cerró el inventario. Se muestran solo las tallas que no
     cuadraron: si están todas bien, alcanza con decirlo en una línea. */
  function bloqueInventario(turno) {
    const stock = turno.closingStock ?? [];
    if (stock.length === 0) return null;

    const descuadres = stock.filter((s) => s.diferencia !== 0);

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Inventario al cerrar' }),
      descuadres.length === 0
        ? el('p', { class: 'ayuda ayuda-ok', text: `Las ${stock.length} tallas contadas cuadraron con lo esperado.` })
        : el('div', {}, [
            el('p', { class: 'ayuda', text: `${stock.length - descuadres.length} de ${stock.length} tallas cuadraron. Estas no:` }),
            el('ul', { class: 'lista-descuadres' }, descuadres.map((s) => el('li', { class: 'descuadre' }, [
              el('div', { class: 'descuadre-datos' }, [
                el('span', { class: 'descuadre-nombre', text: `${s.productName} · ${s.talla}` }),
                el('span', { class: 'fila-sub', text: s.bandName ?? '' }),
              ]),
              el('span', { class: 'descuadre-num', text: `esperado ${s.esperado}` }),
              el('span', { class: 'descuadre-num', text: `contado ${s.contado}` }),
              el('span', {
                class: 'descuadre-dif ' + (s.diferencia < 0 ? 'dif-alerta' : 'dif-sobra'),
                text: (s.diferencia > 0 ? '+' : '') + s.diferencia,
              }),
            ]))),
          ]),
    ]);
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
