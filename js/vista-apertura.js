/* VISTA-APERTURA.JS — abrir la caja de un evento en armado. Quien abre no
   es necesariamente quien cargó el inventario: cuenta el efectivo inicial
   y revisa las cantidades cargadas contra lo que está en la mesa. Lo que
   corrige acá todavía es armado (no deja bitácora); al abrir se saca la
   foto del stock. */

import { el, formatearCLP } from './ui.js';
import { conteoEfectivo, nuevoConteo, totalDe, mensajeError } from './conteo-efectivo.js';
import * as turnos from './turnos.js';
import * as catalogo from './catalogo.js';
import * as variantes from './variantes.js';

export function montarVistaApertura(contenedor, { alAbrir, alVolver, alCargarInventario } = {}) {
  const estado = {
    id: null,
    efectivo: nuevoConteo(),
    stock: {},          // variantId -> texto tipeado; sin entrada vale lo cargado
    confirmando: null,  // { monto, unidades, corregidas }
    error: null,
    ocupado: false,
  };

  let turno = null;
  let arbol = [];
  const pie = el('div', { class: 'apertura-pie' });

  function elegir(id) {
    estado.id = id;
    estado.efectivo = nuevoConteo();
    estado.stock = {};
    estado.confirmando = null;
    estado.error = null;
  }

  async function refrescar() {
    turno = estado.id ? await turnos.obtenerTurno(estado.id) : null;
    // Lo eliminaron o le abrieron la caja desde otro equipo.
    if (!turnos.estaArmado(turno)) { alVolver?.(); return; }
    arbol = (await catalogo.arbol(turno.id))
      .map((b) => ({ ...b, productos: b.productos.filter((p) => p.variantes.length > 0) }))
      .filter((b) => b.productos.length > 0);
    pintar();
  }

  const tipeado = (v) => estado.stock[v.id] ?? String(v.stock);
  const todas = () => arbol.flatMap((b) => b.productos.flatMap((p) => p.variantes));

  function pintar() {
    contenedor.replaceChildren(...[
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a eventos', onclick: () => alVolver?.() }),
        el('div', { class: 'detalle-titulo' }, [el('h2', { text: `Abrir caja · ${turnos.tituloDe(turno)}` })]),
      ]),
      el('p', { class: 'ayuda ayuda-pantalla', text: 'Cuenta el efectivo con que parte la caja y revisa que lo cargado calce con lo que está en la mesa. Si algo no calza, corrígelo antes de abrir.' }),
      bloqueEfectivo(),
      bloqueInventario(),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      pie,
    ].filter(Boolean));
    pintarPie();
  }

  function pintarPie() {
    if (arbol.length === 0) {
      pie.replaceChildren(el('button', {
        class: 'btn btn-primary btn-abrir-evento', text: 'Cargar inventario', onclick: () => alCargarInventario?.(turno.id),
      }));
      return;
    }
    pie.replaceChildren(estado.confirmando ? confirmacion() : el('button', {
      class: 'btn btn-primary btn-abrir-evento', text: 'Abrir caja', onclick: pedirConfirmacion,
    }));
  }

  // Lo que se confirmó ya no es lo que está en pantalla: se vuelve a pedir.
  function alTipear() {
    if (!estado.confirmando) return;
    estado.confirmando = null;
    pintarPie();
  }

  function bloqueEfectivo() {
    return conteoEfectivo(estado.efectivo, { titulo: 'Efectivo inicial', alCambiar: alTipear });
  }

  function bloqueInventario() {
    if (arbol.length === 0) {
      return el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Inventario' }),
        el('p', { class: 'ayuda', text: 'No hay nada cargado. La caja no se abre con el inventario vacío.' }),
      ]);
    }

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Inventario' }),
      ...arbol.map((banda) => el('div', { class: `conteo-banda tono-${banda.tono}` }, [
        el('h4', { class: 'conteo-banda-titulo', text: banda.name }),
        ...banda.productos.map((producto) => el('div', { class: 'conteo-producto' }, [
          el('div', { class: 'conteo-producto-nombre' }, [
            el('span', { text: producto.name }),
            el('span', { class: 'precio conteo-producto-precio', text: formatearCLP(producto.basePrice) }),
          ]),
          el('div', { class: 'grilla-tallas' }, producto.variantes.map((variante, _i, lista) => {
            const input = el('input', {
              type: 'number', class: 'qty', min: 0, step: 1, value: tipeado(variante),
              'aria-label': `${producto.name}, talla ${variante.size || 'Única'}`,
            });
            input.addEventListener('input', () => { estado.stock[variante.id] = input.value; alTipear(); });
            return el('label', { class: 'grilla-talla' }, [
              lista.length > 1 ? el('span', { class: 'grilla-talla-label', text: variante.size || 'Única' }) : null,
              input,
            ].filter(Boolean));
          })),
        ])),
      ])),
    ]);
  }

  function pedirConfirmacion() {
    const monto = totalDe(estado.efectivo);
    if (monto === null) {
      estado.error = mensajeError(estado.efectivo);
      pintar();
      return;
    }
    const mal = todas().find((v) => !/^\d+$/.test(tipeado(v).trim()));
    if (mal) {
      estado.error = 'Cada cantidad va como un número entero, 0 o más.';
      pintar();
      return;
    }
    if (todas().every((v) => Number(tipeado(v)) === 0)) {
      estado.error = 'No queda nada en el inventario: con todo en 0 la caja no se abre.';
      pintar();
      return;
    }
    estado.error = null;
    estado.confirmando = {
      monto,
      unidades: todas().reduce((s, v) => s + Number(tipeado(v)), 0),
      corregidas: todas().filter((v) => Number(tipeado(v)) !== v.stock).length,
    };
    pintar();
  }

  function confirmacion() {
    const { monto, unidades, corregidas } = estado.confirmando;
    return el('div', { class: 'tarjeta bloque apertura-confirmar' }, [
      el('p', { class: 'apertura-confirmar-linea' }, [
        el('span', { text: 'Abres la caja con ' }),
        el('strong', { class: 'precio', text: formatearCLP(monto) }),
        el('span', { text: ' de efectivo inicial y ' }),
        el('strong', { text: `${unidades} unidad${unidades === 1 ? '' : 'es'}` }),
        el('span', { text: corregidas > 0 ? ` (corregiste ${corregidas} talla${corregidas === 1 ? '' : 's'}).` : '.' }),
      ]),
      el('p', { class: 'ayuda', text: 'El efectivo inicial no se puede cambiar después.' }),
      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn btn-primary', text: 'Confirmar y empezar a vender', disabled: estado.ocupado || null, onclick: abrir }),
        el('button', { class: 'btn', text: 'Revisar de nuevo', onclick: () => { estado.confirmando = null; pintar(); } }),
      ]),
    ]);
  }

  async function abrir() {
    if (estado.ocupado) return;
    estado.ocupado = true;
    pintar();
    try {
      // Las correcciones van primero, para que la foto del stock las incluya.
      for (const producto of arbol.flatMap((b) => b.productos)) {
        if (producto.variantes.every((v) => Number(tipeado(v)) === v.stock)) continue;
        await variantes.sincronizarTallas(producto.id,
          Object.fromEntries(producto.variantes.map((v) => [v.size ?? '', tipeado(v)])));
      }
      await turnos.abrirCaja(turno.id, { openingFloat: estado.confirmando.monto });
      elegir(null);
      alAbrir?.();
    } catch (err) {
      estado.error = err.message;
      estado.confirmando = null;
      await refrescar();
    } finally {
      estado.ocupado = false;
    }
  }

  return { refrescar, elegir };
}
