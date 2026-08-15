/* ============================================================
   VISTA-VENTAS.JS — Fase 2: historial del evento en curso
   ------------------------------------------------------------
   La otra cara de la fase de venta: qué se vendió hasta ahora,
   cuánto entró por cada medio, cuánto efectivo debería haber en el
   cajón, y la lista de ventas para poder anular alguna.

   Es la misma pantalla que el detalle de un evento pasado, con dos
   diferencias: acá la lista de ventas deja anular —el evento está
   abierto— y no se muestran los bloques de revisión. Qué bloques van y
   con qué datos lo decide bloquesDeEvento (piezas-evento.js), que es de
   donde salen las dos pantallas.
   ============================================================ */

import { el } from './ui.js';
import * as turnos from './turnos.js';
import * as ventas from './ventas.js';
import { cargarEvento, bloquesDeEvento, crearListaVentas } from './piezas-evento.js';

export function montarVistaVentas(contenedor) {
  const estado = { error: null };

  let datos = null;   // lo que devuelve cargarEvento, o null si no hay evento

  const listaVentas = crearListaVentas({
    alAnular: anular,
    alCambiar: () => pintar(),
  });

  async function refrescar() {
    const turno = await turnos.turnoAbierto();
    datos = turno ? await cargarEvento(turno) : null;
    pintar();
  }

  function pintar() {
    if (!datos) {
      contenedor.replaceChildren(el('p', { class: 'vacio', text: 'No hay ningún evento abierto.' }));
      return;
    }

    contenedor.replaceChildren(...[
      el('div', { class: 'seccion-encabezado' }, [
        el('h2', { text: 'Ventas del evento' }),
      ]),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      ...bloquesDeEvento(datos, { listaVentas }),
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
