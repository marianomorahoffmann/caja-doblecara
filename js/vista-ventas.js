/* ============================================================
   VISTA-VENTAS.JS — Fase 2: historial del evento en curso
   ------------------------------------------------------------
   La otra cara de la fase de venta: qué se vendió hasta ahora,
   cuánto entró por cada medio, cuánto efectivo debería haber en el
   cajón, y la lista de ventas para poder anular alguna.

   Usa los mismos bloques que el detalle de un evento pasado (ver
   piezas-evento.js), pero acá van editables: el evento está abierto.
   ============================================================ */

import { el } from './ui.js';
import * as turnos from './turnos.js';
import * as ventas from './ventas.js';
import * as movimientos from './movimientos.js';
import { bloqueResumen, bloqueEfectivo, bloqueMovimientos, crearListaVentas } from './piezas-evento.js';

export function montarVistaVentas(contenedor) {
  const estado = { error: null };

  let turno = null;
  let resumen = null;
  let movs = [];

  const listaVentas = crearListaVentas({
    alAnular: anular,
    alCambiar: () => pintar(),
  });

  async function refrescar() {
    turno = await turnos.turnoAbierto();
    resumen = turno ? await turnos.resumenTurno(turno) : null;
    movs = turno ? await movimientos.listarDeTurno(turno.id) : [];
    pintar();
  }

  function pintar() {
    if (!turno) {
      contenedor.replaceChildren(el('p', { class: 'vacio', text: 'No hay ningún evento abierto.' }));
      return;
    }

    contenedor.replaceChildren(...[
      el('div', { class: 'seccion-encabezado' }, [
        el('h2', { text: 'Ventas del evento' }),
        el('p', { class: 'muted', text: 'Lo vendido hasta ahora. Toca una venta para ver qué se llevó, o anúlala si hubo un error.' }),
      ]),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      bloqueResumen(turno, resumen),
      bloqueEfectivo(turno, resumen, { editable: true, alGuardarInicial: guardarInicial }),
      listaVentas.nodo(resumen),
      bloqueMovimientos(movs),
    ].filter(Boolean));
  }

  function guardarInicial(monto) {
    turnos.ajustarEfectivoInicial(turno.id, monto)
      .then(() => { estado.error = null; return refrescar(); })
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  function anular(saleId, refunds) {
    ventas.anularVenta({ saleId, refunds })
      .then(() => { estado.error = null; return refrescar(); })
      .catch((err) => { estado.error = err.message; return refrescar(); });
  }

  refrescar();

  return { refrescar };
}
