/* VISTA-ARMADO.JS — cargar el inventario de un evento en armado: bandas,
   productos, precios y cantidades. Se entra desde su botón en la lista y
   se puede volver cuantas veces haga falta antes de la tocata. El nombre,
   la fecha y eliminar están en el menú de la lista; abrir la caja es otra
   pantalla (vista-apertura.js). */

import { el } from './ui.js';
import * as turnos from './turnos.js';
import { montarVistaProductos } from './vista-productos.js';

export function montarVistaArmado(contenedor, { alVolver } = {}) {
  let id = null;
  let turno = null;

  const cabecera = el('div', {});
  const zonaInventario = el('div', {});
  contenedor.replaceChildren(cabecera, zonaInventario);

  const inventario = montarVistaProductos(zonaInventario, {
    eventoActual: () => turnos.obtenerTurno(id),
    conEncabezado: false,
  });

  function elegir(nuevo) {
    id = nuevo;
  }

  async function refrescar() {
    turno = id ? await turnos.obtenerTurno(id) : null;
    // Lo eliminaron o le abrieron la caja desde otro equipo.
    if (!turnos.estaArmado(turno)) { alVolver?.(); return; }
    pintar();
    await inventario.refrescar();
  }

  const fechaLarga = (t) => turnos.fechaDe(t)
    .toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  function pintar() {
    cabecera.replaceChildren(
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a eventos', onclick: () => alVolver?.() }),
        el('div', { class: 'detalle-titulo' }, [
          el('h2', { text: turnos.tituloDe(turno) }),
          el('span', { class: 'chip', text: 'En armado' }),
        ]),
        el('p', { class: 'fila-sub', text: fechaLarga(turno) }),
      ]),
      el('p', { class: 'ayuda ayuda-pantalla', text: 'Carga lo que se lleva a la tocata: bandas, productos, precios y cantidades. Quien abra la caja lo va a revisar contra lo que está en la mesa.' }),
    );
  }

  return { refrescar, elegir };
}
