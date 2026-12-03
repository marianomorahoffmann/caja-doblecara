/* VISTA-ARMADO.JS — cargar el inventario de un evento en armado: bandas,
   productos, precios y cantidades. Se entra desde su botón en la lista y
   se puede volver cuantas veces haga falta antes de la tocata. El nombre,
   la fecha y eliminar están en el menú de la lista; abrir la caja es otra
   pantalla (vista-apertura.js). */

import { el } from './ui.js';
import * as turnos from './turnos.js';
import { montarVistaProductos } from './vista-productos.js';
import { montarVistaPromos } from './vista-promos.js';

export function montarVistaArmado(contenedor, { alVolver } = {}) {
  let id = null;
  let turno = null;

  const cabecera = el('div', {});
  const zonaInventario = el('div', {});
  const zonaPromos = el('div', { class: 'armado-promos' });
  contenedor.replaceChildren(cabecera, zonaInventario, zonaPromos);

  let promos = null;
  const inventario = montarVistaProductos(zonaInventario, {
    eventoActual: () => turnos.obtenerTurno(id),
    conEncabezado: false,
    // Un producto nuevo o borrado cambia lo que se puede elegir en las promos.
    alCambiar: () => promos?.refrescar(),
  });
  promos = montarVistaPromos(zonaPromos, {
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

  // Si algo no entra, se queda acá con el error a la vista.
  async function guardarYVolver(evento) {
    const boton = evento.currentTarget;
    boton.disabled = true;
    try {
      if (await inventario.guardarPendientes()) alVolver?.();
    } finally {
      boton.disabled = false;
    }
  }

  function pintar() {
    cabecera.replaceChildren(
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'btn btn-volver', text: 'Guardar y volver', onclick: guardarYVolver }),
        el('div', { class: 'detalle-titulo' }, [
          el('h2', { text: turnos.tituloDe(turno) }),
          el('span', { class: 'chip', text: 'En armado' }),
        ]),
      ]),
      el('p', { class: 'ayuda ayuda-pantalla', text: 'Carga lo que se lleva a la tocata: bandas, productos, precios y cantidades. Quien abra la caja lo va a revisar contra lo que está en la mesa.' }),
    );
  }

  return { refrescar, elegir };
}
