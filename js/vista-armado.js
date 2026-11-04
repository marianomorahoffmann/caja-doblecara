/* VISTA-ARMADO.JS — un evento en armado: sus datos, su inventario y el
   botón de abrir caja, que pide solo el efectivo inicial. Se entra al
   tocarlo en la lista; se puede volver cuantas veces haga falta antes
   de la tocata. */

import { el, formatearCLP, inputPesos, leerPesos } from './ui.js';
import * as turnos from './turnos.js';
import * as catalogo from './catalogo.js';
import * as ajustes from './ajustes.js';
import { montarVistaProductos } from './vista-productos.js';

export function montarVistaArmado(contenedor, { alAbrirCaja, alVolver } = {}) {
  const estado = {
    id: null,
    editandoDatos: null,   // borrador { title, date, cardFeePct } mientras se corrige
    monto: '',
    confirmando: null,
    error: null,
    ocupado: false,
  };

  const cabecera = el('div', {});
  const zonaInventario = el('div', {});
  const pie = el('div', { class: 'armado-pie' });
  contenedor.replaceChildren(cabecera, zonaInventario, pie);

  let turno = null;
  let otraAbierta = null;
  let unidades = 0;

  const inventario = montarVistaProductos(zonaInventario, {
    eventoActual: () => turnos.obtenerTurno(estado.id),
    conEncabezado: false,
    alCambiar: () => contarYPintarPie().catch(() => {}),
  });

  // Las unidades cargadas cambian con cada producto que se agrega.
  async function contarYPintarPie() {
    if (!turno) return;
    unidades = (await catalogo.variantesPlanas(turno.id)).reduce((s, v) => s + Math.max(0, v.stock), 0);
    pie.replaceChildren(bloqueAbrirCaja());
  }

  function elegir(id) {
    estado.id = id;
    estado.editandoDatos = null;
    estado.monto = '';
    estado.confirmando = null;
    estado.error = null;
  }

  async function refrescar() {
    turno = estado.id ? await turnos.obtenerTurno(estado.id) : null;
    // Lo eliminaron o le abrieron la caja desde otro equipo.
    if (!turnos.estaArmado(turno)) { alVolver?.(); return; }

    otraAbierta = await turnos.turnoAbierto();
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
      ]),
      el('p', { class: 'ayuda ayuda-pantalla', text: 'Carga lo que se lleva a la tocata: bandas, productos, precios y cantidades. Puedes hacerlo días antes y abrir la caja el día del evento.' }),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      estado.editandoDatos ? formDatos() : resumenDatos(),
    ].filter(Boolean));
    pie.replaceChildren(bloqueAbrirCaja());

  }

  const fechaLarga = (t) => turnos.fechaDe(t)
    .toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  function resumenDatos() {
    return el('div', { class: 'tarjeta bloque' }, [
      el('div', { class: 'linea-calculo' }, [
        el('span', { text: 'Comisión de tarjeta' }),
        el('span', { class: 'precio', text: ajustes.formatearPorcentaje(turno.cardFeePct ?? 0) }),
      ]),
      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-sm', text: 'Editar nombre, fecha o comisión',
          onclick: () => {
            estado.editandoDatos = { title: turno.title ?? '', date: turno.date ?? turnos.hoyISO(), cardFeePct: String(turno.cardFeePct ?? '') };
            pintar();
          },
        }),
        el('button', { class: 'btn btn-sm', text: 'Eliminar evento', disabled: estado.ocupado || null, onclick: eliminar }),
      ]),
    ]);
  }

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
          const pct = ajustes.normalizarComision(b.cardFeePct === '' ? 0 : b.cardFeePct);
          if (b.title.trim() !== (turno.title ?? '') || b.date !== turno.date) {
            await turnos.corregirDatos(turno.id, { title: b.title, date: b.date });
          }
          if (pct !== turno.cardFeePct) await turnos.fijarComisionTarjeta(turno.id, pct);
          estado.editandoDatos = null;
        });
      },
    }, [
      el('div', { class: 'form-fila' }, [
        campo('armado-titulo', 'Nombre del evento', { type: 'text', maxlength: 60, autocomplete: 'off' }, 'title'),
        campo('armado-fecha', 'Fecha del evento', { type: 'date', required: true }, 'date'),
        campo('armado-comision', 'Comisión de tarjeta (%)', {
          type: 'number', min: 0, max: 100, step: '0.01', inputmode: 'decimal', class: 'input input-num',
        }, 'cardFeePct'),
      ]),
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: 'Guardar', disabled: estado.ocupado || null }),
        el('button', { type: 'button', class: 'btn btn-sm', text: 'Cancelar', onclick: () => { estado.editandoDatos = null; pintar(); } }),
      ]),
    ]);
  }

  function bloqueAbrirCaja() {
    if (otraAbierta) {
      return el('div', { class: 'aviso-atencion' }, [
        el('strong', { text: 'Hay otra caja abierta. ' }),
        el('span', { text: `Cierra «${turnos.tituloDe(otraAbierta)}» antes de abrir esta.` }),
      ]);
    }

    if (estado.confirmando) {
      const { monto } = estado.confirmando;
      return el('div', { class: 'tarjeta bloque apertura-confirmar' }, [
        el('p', { class: 'apertura-confirmar-linea' }, [
          el('span', { text: 'Abres la caja de ' }),
          el('strong', { text: `«${turnos.tituloDe(turno)}»` }),
          el('span', { text: ' con ' }),
          el('strong', { class: 'precio', text: formatearCLP(monto) }),
          el('span', { text: ' de efectivo inicial y ' }),
          el('strong', { text: `${unidades} unidad${unidades === 1 ? '' : 'es'}` }),
          el('span', { text: ' en inventario.' }),
        ]),
        el('p', { class: 'ayuda', text: 'El efectivo inicial no se puede cambiar después.' }),
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn btn-primary', text: 'Confirmar y empezar a vender', disabled: estado.ocupado || null, onclick: abrir }),
          el('button', { class: 'btn', text: 'Revisar de nuevo', onclick: () => { estado.confirmando = null; pintar(); } }),
        ]),
      ]);
    }

    const input = inputPesos({ id: 'armado-monto', value: estado.monto });
    input.addEventListener('input', () => { estado.monto = input.value; });

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Abrir caja' }),
      el('p', { class: 'ayuda', text: 'Cuenta el efectivo con que parte la caja, el sencillo para dar vuelto. Al cerrar se compara con lo que debería haber.' }),
      el('div', { class: 'form-fila form-fila-derecha' }, [
        el('div', { class: 'campo' }, [el('label', { for: 'armado-monto', text: 'Efectivo inicial' }), input]),
        el('div', { class: 'campo campo-boton' }, [
          el('button', { class: 'btn btn-primary', text: 'Abrir caja', onclick: pedirConfirmacion }),
        ]),
      ]),
      unidades === 0
        ? el('p', { class: 'ayuda', text: 'Todavía no hay nada cargado. Puedes abrir igual y cargarlo con la caja abierta.' })
        : null,
    ].filter(Boolean));
  }

  function pedirConfirmacion() {
    const monto = String(estado.monto).trim() === '' ? 0 : leerPesos(estado.monto);
    if (monto === null) {
      estado.error = 'El efectivo inicial va en pesos, sin decimales (ej.: 20.000).';
      pintar();
      return;
    }
    estado.error = null;
    estado.confirmando = { monto };
    pintar();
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

  function abrir() {
    const { monto } = estado.confirmando;
    ocupado(() => turnos.abrirCaja(turno.id, { openingFloat: monto })).then((ok) => {
      if (!ok) { estado.confirmando = null; pintar(); return; }
      elegir(null);
      alAbrirCaja?.();
    });
  }

  function eliminar() {
    if (!window.confirm(`Vas a eliminar «${turnos.tituloDe(turno)}» con todo su inventario, en todos los equipos. No se puede deshacer. ¿Eliminar?`)) return;
    ocupado(() => turnos.eliminarTurno(turno.id)).then((ok) => { if (ok) alVolver?.(); });
  }

  return { refrescar, elegir };
}
