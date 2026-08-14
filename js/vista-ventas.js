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
import * as bandas from './bandas.js';
import { bloqueResumen, bloqueEfectivo, bloqueMovimientos, crearListaVentas } from './piezas-evento.js';

export function montarVistaVentas(contenedor) {
  const estado = { error: null };

  let turno = null;
  let resumen = null;
  let movs = [];
  let tonos = new Map();   // nombre de banda -> su color, igual que en la caja

  const listaVentas = crearListaVentas({
    alAnular: anular,
    alCambiar: () => pintar(),
  });

  async function refrescar() {
    turno = await turnos.turnoAbierto();
    resumen = turno ? await turnos.resumenTurno(turno) : null;
    movs = turno ? await movimientos.listarDeTurno(turno.id) : [];
    tonos = bandas.tonosPorNombre(await bandas.listarBandas());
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
      ]),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      bloqueResumen(turno, resumen),
      bloqueEfectivo(turno, resumen),
      listaVentas.nodo(resumen),
      bloqueMovimientos(movs, { tonos }),
    ].filter(Boolean));
  }

  // La lista manda qué pasó con la venta (ver ventas.MOTIVOS_ANULACION);
  // una corrección viene sin devoluciones porque no movió dinero.
  function anular(saleId, { reason, refunds }) {
    ventas.anularVenta({ saleId, reason, refunds })
      .then(() => { estado.error = null; return refrescar(); })
      .catch((err) => { estado.error = err.message; return refrescar(); });
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
