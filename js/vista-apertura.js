/* VISTA-APERTURA.JS — abrir un evento: efectivo inicial, comisión de
   tarjeta, título y qué se lleva (las casillas de Visible del catálogo).
   La apertura no deja bitácora: se está montando el inventario. */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import * as catalogo from './catalogo.js';
import * as ajustes from './ajustes.js';
import { montarVistaProductos } from './vista-productos.js';

export function montarVistaApertura(contenedor, { alAbrir, alCancelar } = {}) {
  const estado = {
    monto: '', titulo: '', error: null, abriendo: false,
    comision: null,
    confirmando: null,
  };

  const cabecera = el('div', {});
  const zonaInventario = el('div', {});
  const pie = el('div', {});
  contenedor.replaceChildren(cabecera, zonaInventario, pie);

  const inventario = montarVistaProductos(zonaInventario, { conVisibilidad: true });

  let hayVariantes = false;

  async function refrescar() {
    if (!estado.titulo) estado.titulo = turnos.tituloPorFecha();

    if (estado.comision === null) {
      estado.comision = String(await ajustes.leerUltimaComision());
    }

    hayVariantes = (await catalogo.variantesPlanas()).length > 0;
    await inventario.refrescar();
    pintar();
  }

  function pintar() {
    const input = el('input', {
      id: 'apertura-monto', type: 'number', class: 'input input-num',
      min: 0, step: 1000, value: estado.monto, placeholder: '0',
    });
    input.addEventListener('input', () => { estado.monto = input.value; });

    const inputTitulo = el('input', {
      id: 'apertura-titulo', type: 'text', class: 'input',
      maxlength: 60, autocomplete: 'off', value: estado.titulo,
      placeholder: 'Ej.: Feria de invierno',
    });
    inputTitulo.addEventListener('input', () => { estado.titulo = inputTitulo.value; });

    const inputComision = el('input', {
      id: 'apertura-comision', type: 'number', class: 'input input-num',
      min: 0, max: 100, step: '0.01', inputmode: 'decimal',
      value: estado.comision ?? '', placeholder: '0',
    });
    inputComision.addEventListener('input', () => { estado.comision = inputComision.value; });

    cabecera.replaceChildren(...[
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a eventos', onclick: () => alCancelar?.() }),
        el('h2', { text: 'Abrir un evento' }),
      ]),

      el('div', { class: 'tarjeta bloque' }, [
        el('div', { class: 'form-fila' }, [
          el('div', { class: 'campo campo-crece' }, [
            el('label', { for: 'apertura-titulo', text: 'Nombre del evento' }),
            inputTitulo,
          ]),
          el('div', { class: 'campo' }, [
            el('label', { for: 'apertura-monto', text: 'Efectivo en la caja' }),
            input,
          ]),
          el('div', { class: 'campo' }, [
            el('label', { for: 'apertura-comision', text: 'Comisión de tarjeta (%)' }),
            inputComision,
          ]),
        ]),
      ]),

      el('div', { class: 'aviso-atencion' }, [
        el('strong', { text: 'Revisa el stock antes de abrir.' }),
        el('span', { text: ' Estas cantidades vienen del cierre anterior.' }),
      ]),

    ].filter(Boolean));

    pie.replaceChildren(...[
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      el('div', { class: 'apertura-pie' }, estado.confirmando ? confirmacion() : [
        hayVariantes
          ? null
          : el('p', { class: 'ayuda', text: 'Todavía no hay productos cargados. Puedes abrir igual y cargarlos durante el evento.' }),
        el('button', {
          class: 'btn btn-primary btn-abrir-evento',
          text: 'Abrir evento y empezar a vender',
          onclick: pedirConfirmacion,
        }),
      ].filter(Boolean)),
    ].filter(Boolean));
  }

  async function pedirConfirmacion() {
    const monto = estado.monto === '' ? 0 : Number(estado.monto);
    if (!Number.isFinite(monto) || monto < 0) {
      estado.error = 'El efectivo inicial debe ser un número mayor o igual a 0.';
      pintar();
      return;
    }

    let comision;
    try {
      comision = ajustes.normalizarComision(estado.comision === '' ? 0 : estado.comision);
    } catch (err) {
      estado.error = err.message;
      pintar();
      return;
    }

    const ocultos = inventario.ocultos();
    const arbol = catalogo.soloVisibles(await catalogo.arbol(), {
      hiddenBands: ocultos.bandas,
      hiddenProducts: ocultos.productos,
    });
    const planas = catalogo.aplanar(arbol);

    estado.error = null;
    estado.confirmando = {
      monto,
      comision,
      ocultos,
      fuera: ocultos.bandas.length + ocultos.productos.length,
      unidades: planas.reduce((suma, v) => suma + v.stock, 0),
      nombre: estado.titulo.trim() || turnos.tituloPorFecha(),
    };
    pintar();
  }

  function confirmacion() {
    const { monto, comision, unidades, nombre, ocultos, fuera } = estado.confirmando;

    return [
      el('div', { class: 'tarjeta bloque apertura-confirmar' }, [
        el('p', { class: 'apertura-confirmar-linea' }, [
          el('span', { text: 'Abres ' }),
          el('strong', { text: `«${nombre}»` }),
          el('span', { text: ' con ' }),
          el('strong', { class: 'precio', text: formatearCLP(monto) }),
          el('span', { text: ' de efectivo inicial y ' }),
          el('strong', { text: `${unidades} unidad${unidades === 1 ? '' : 'es'}` }),
          el('span', { text: ' en inventario.' }),
        ]),
        el('p', { class: 'apertura-confirmar-linea' }, [
          el('span', { text: 'La comisión de tarjeta queda en ' }),
          el('strong', { text: ajustes.formatearPorcentaje(comision) }),
          el('span', { text: '.' }),
        ]),
        fuera ? el('p', { class: 'apertura-confirmar-linea' }, [
          el('span', { text: 'Quedan fuera ' }),
          el('strong', { text: listaFuera(ocultos) }),
          el('span', { text: '. Se pueden sumar después, con el evento abierto.' }),
        ]) : null,
        el('p', { class: 'ayuda', text: 'El efectivo inicial no se puede cambiar después.' }),
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn btn-primary', text: 'Confirmar y empezar a vender', onclick: abrir }),
          el('button', {
            class: 'btn', text: 'Revisar de nuevo',
            onclick: () => { estado.confirmando = null; pintar(); },
          }),
        ]),
      ].filter(Boolean)),
    ];
  }

  function listaFuera({ bandas, productos }) {
    const partes = [];
    if (bandas.length) partes.push(`${bandas.length} banda${bandas.length === 1 ? '' : 's'}`);
    if (productos.length) partes.push(`${productos.length} producto${productos.length === 1 ? '' : 's'}`);
    return partes.join(' y ');
  }

  function abrir(evento) {
    if (estado.abriendo) return;
    estado.abriendo = true;
    if (evento?.currentTarget) evento.currentTarget.disabled = true;

    turnos.abrirTurno({
      openingFloat: estado.confirmando.monto,
      cardFeePct: estado.confirmando.comision,
      title: estado.titulo,
      hiddenBands: estado.confirmando.ocultos.bandas,
      hiddenProducts: estado.confirmando.ocultos.productos,
    })
      .then(() => {
        estado.error = null; estado.monto = ''; estado.titulo = '';
        estado.comision = null;
        estado.confirmando = null;
        estado.abriendo = false;
        alAbrir?.();
      })
      .catch((err) => {
        estado.error = err.message;
        estado.confirmando = null;
        estado.abriendo = false;
        pintar();
      });
  }

  return { refrescar };
}
