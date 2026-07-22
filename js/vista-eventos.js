/* ============================================================
   VISTA-EVENTOS.JS — Fase 1: la casa de la app
   ------------------------------------------------------------
   Es lo primero que se ve cuando no hay ningún evento abierto, y
   tiene una sola tarea principal: abrir uno.

   Debajo, la lista de eventos anteriores. Tocar uno abre su detalle
   en SOLO LECTURA: el mismo resumen y la misma lista de ventas que
   se ven durante el evento, pero sin poder tocar nada. Un evento
   cerrado es un hecho consumado.

   El conteo de inventario al abrir llega en el paso siguiente; por
   ahora la apertura pide el efectivo inicial.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import { bloqueResumen, bloqueEfectivo, crearListaVentas } from './piezas-evento.js';

export function montarVistaEventos(contenedor, { alAbrirEvento } = {}) {
  const estado = {
    aperturaMonto: '',
    error: null,
    viendoId: null,     // evento pasado que se está inspeccionando
  };

  let lista = [];
  let detalle = null;   // { turno, resumen } del evento que se inspecciona

  // La lista de ventas del detalle va en solo lectura: sin 'alAnular'.
  const listaVentas = crearListaVentas({ alCambiar: () => pintar() });

  async function refrescar() {
    lista = await turnos.listarTurnos();

    if (estado.viendoId) {
      const turno = await turnos.obtenerTurno(estado.viendoId);
      detalle = turno ? { turno, resumen: await turnos.resumenTurno(turno) } : null;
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
      formApertura(),
      lista.length ? listaEventos() : el('p', { class: 'vacio', text: 'Todavía no hay eventos. Abre el primero acá arriba.' }),
    ];
  }

  function formApertura() {
    const input = el('input', {
      id: 'apertura-monto', type: 'number', class: 'input input-num',
      min: 0, step: 1000, value: estado.aperturaMonto, placeholder: '0',
    });

    function abrir(evento) {
      evento.preventDefault();
      estado.aperturaMonto = input.value;
      turnos.abrirTurno({ openingFloat: input.value === '' ? 0 : input.value })
        .then(() => {
          estado.error = null;
          estado.aperturaMonto = '';
          alAbrirEvento?.();          // la app cambia de fase
        })
        .catch((err) => { estado.error = err.message; pintar(); });
    }

    return el('form', { class: 'tarjeta form', onsubmit: abrir }, [
      el('h3', { class: 'form-titulo', text: 'Abrir un evento' }),
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo' }, [
          el('label', { for: 'apertura-monto', text: 'Efectivo en la caja al empezar' }),
          input,
        ]),
        el('div', { class: 'campo campo-boton' }, [
          el('button', { type: 'submit', class: 'btn btn-primary', text: 'Abrir evento' }),
        ]),
      ]),
      el('p', { class: 'ayuda', text: 'Es la plata con la que arrancas para dar vuelto. Si te equivocas, se puede corregir mientras el evento esté abierto.' }),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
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
    const dif = turno.difference ?? 0;

    return el('li', { class: 'evento-item' }, [
      el('button', {
        class: 'evento-abrir',
        onclick: () => { estado.viendoId = turno.id; refrescar(); },
      }, [
        el('div', { class: 'evento-datos' }, [
          el('div', { class: 'evento-cabeza' }, [
            el('span', { class: 'evento-fecha', text: fecha }),
            abierto ? el('span', { class: 'chip chip-abierto', text: 'Abierto' }) : null,
          ].filter(Boolean)),
          el('span', { class: 'fila-sub', text: abierto
            ? `Desde las ${hora}`
            : `${hora} · diferencia de caja ${(dif > 0 ? '+' : '') + formatearCLP(dif)}` }),
        ]),
        el('span', { class: 'venta-chevron', 'aria-hidden': 'true', text: '›' }),
      ]),
    ]);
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
          el('h2', { text: fecha }),
          turno.closedAt ? null : el('span', { class: 'chip chip-abierto', text: 'Abierto' }),
        ].filter(Boolean)),
        el('p', { class: 'muted', text: turno.closedAt
          ? 'Evento cerrado. Se muestra tal como quedó: no se puede modificar.'
          : 'Este evento sigue abierto.' }),
      ]),
      bloqueResumen(turno, resumen),
      bloqueEfectivo(turno, resumen, { editable: false }),
      listaVentas.nodo(resumen),
    ];
  }

  refrescar();

  return { refrescar };
}
