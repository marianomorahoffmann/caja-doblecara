/* VISTA-ARMADO.JS — cargar el inventario de un evento en armado: bandas,
   productos, precios y cantidades. Se entra desde su botón en la lista y
   se puede volver cuantas veces haga falta antes de la tocata. Abrir la
   caja es otra pantalla (vista-apertura.js). */

import { el } from './ui.js';
import * as turnos from './turnos.js';
import { montarVistaProductos } from './vista-productos.js';

export function montarVistaArmado(contenedor, { alVolver } = {}) {
  const estado = {
    id: null,
    editandoDatos: null,   // borrador { title, date } mientras se corrige
    error: null,
    ocupado: false,
  };

  const cabecera = el('div', {});
  const zonaInventario = el('div', {});
  contenedor.replaceChildren(cabecera, zonaInventario);

  let turno = null;

  const inventario = montarVistaProductos(zonaInventario, {
    eventoActual: () => turnos.obtenerTurno(estado.id),
    conEncabezado: false,
  });

  function elegir(id) {
    estado.id = id;
    estado.editandoDatos = null;
    estado.error = null;
  }

  async function refrescar() {
    turno = estado.id ? await turnos.obtenerTurno(estado.id) : null;
    // Lo eliminaron o le abrieron la caja desde otro equipo.
    if (!turnos.estaArmado(turno)) { alVolver?.(); return; }
    pintar();
    await inventario.refrescar();
  }

  function pintar() {
    cabecera.replaceChildren(...[
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a eventos', onclick: () => alVolver?.() }),
        el('div', { class: 'detalle-titulo' }, [
          el('h2', { text: turnos.tituloDe(turno) }),
          el('span', { class: 'chip', text: 'En armado' }),
        ]),
        el('p', { class: 'fila-sub', text: fechaLarga(turno) }),
        estado.editandoDatos ? null : el('div', { class: 'form-acciones' }, [
          el('button', {
            class: 'btn btn-sm', text: 'Editar nombre o fecha',
            onclick: () => {
              estado.editandoDatos = { title: turno.title ?? '', date: turno.date ?? turnos.hoyISO() };
              pintar();
            },
          }),
          el('button', { class: 'btn btn-sm', text: 'Eliminar evento', disabled: estado.ocupado || null, onclick: eliminar }),
        ]),
      ].filter(Boolean)),
      el('p', { class: 'ayuda ayuda-pantalla', text: 'Carga lo que se lleva a la tocata: bandas, productos, precios y cantidades. Quien abra la caja lo va a revisar contra lo que está en la mesa.' }),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      estado.editandoDatos ? formDatos() : null,
    ].filter(Boolean));
  }

  const fechaLarga = (t) => turnos.fechaDe(t)
    .toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  function formDatos() {
    const b = estado.editandoDatos;
    const campo = (id, etiqueta, attrs, clave) => {
      const input = el('input', { id, class: 'input', value: b[clave], ...attrs });
      input.addEventListener('input', () => { b[clave] = input.value; });
      return el('div', { class: attrs.type === 'text' ? 'campo campo-crece' : 'campo' }, [
        el('label', { for: id, text: etiqueta }), input,
      ]);
    };

    return el('form', {
      class: 'tarjeta form',
      onsubmit: (ev) => {
        ev.preventDefault();
        ocupado(async () => {
          await turnos.corregirDatos(turno.id, { title: b.title, date: b.date });
          estado.editandoDatos = null;
        });
      },
    }, [
      el('div', { class: 'form-fila' }, [
        campo('armado-titulo', 'Nombre del evento', { type: 'text', maxlength: 60, autocomplete: 'off' }, 'title'),
        campo('armado-fecha', 'Fecha del evento', { type: 'date', required: true }, 'date'),
      ]),
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: 'Guardar', disabled: estado.ocupado || null }),
        el('button', { type: 'button', class: 'btn btn-sm', text: 'Cancelar', onclick: () => { estado.editandoDatos = null; pintar(); } }),
      ]),
    ]);
  }

  async function ocupado(accion) {
    if (estado.ocupado) return false;
    estado.ocupado = true;
    estado.error = null;
    pintar();
    try {
      await accion();
      return true;
    } catch (err) {
      estado.error = err.message;
      return false;
    } finally {
      estado.ocupado = false;
      if (turnos.estaArmado(await turnos.obtenerTurno(estado.id))) await refrescar();
    }
  }

  function eliminar() {
    if (!window.confirm(`Vas a eliminar «${turnos.tituloDe(turno)}» con todo su inventario, en todos los equipos. No se puede deshacer. ¿Eliminar?`)) return;
    ocupado(() => turnos.eliminarTurno(turno.id)).then((ok) => { if (ok) alVolver?.(); });
  }

  return { refrescar, elegir };
}
