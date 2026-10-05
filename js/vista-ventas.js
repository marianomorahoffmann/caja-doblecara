/* VISTA-VENTAS.JS — el evento en curso: su resumen, sus ventas (con
   Anular) y su bitácora. Es la misma pantalla que el detalle de un evento
   pasado (piezas-evento.js), con las acciones encendidas. */

import { el } from './ui.js';
import * as turnos from './turnos.js';
import * as ventas from './ventas.js';
import { cargarEvento, bloquesDeEvento, crearListaVentas } from './piezas-evento.js';

export function montarVistaVentas(contenedor) {
  const estado = { error: null };

  let datos = null;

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

  function anular(saleId, { reason, refunds }) {
    ventas.anularVenta({ saleId, reason, refunds })
      .then(() => { estado.error = null; return refrescar(); })
      .catch((err) => { estado.error = err.message; return refrescar(); });
  }

  return { refrescar };
}
