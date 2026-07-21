/* ============================================================
   VISTA-TURNO.JS — Pantalla "Turno"
   ------------------------------------------------------------
   Tres situaciones, según el estado del turno:

     SIN TURNO   — se abre declarando cuánto efectivo hay en la caja.
     ABIERTO     — resumen de lo cobrado, cuánto efectivo debería haber,
                   y la lista de ventas para poder anular alguna.
     RECIÉN CERRADO — el resumen final con la diferencia de caja.

   No hay liquidación por banda ni comisiones: eso se revisa después en
   el Excel. Acá solo importa qué se vendió, cuándo, y que el efectivo
   cuadre.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import * as ventas from './ventas.js';

export function montarVistaTurno(contenedor) {
  const estado = {
    aperturaMonto: '',      // efectivo inicial al abrir
    conteoMonto: '',        // efectivo contado al cerrar
    anulandoId: null,       // venta que se está anulando
    montosDevolucion: {},   // método -> monto (texto), para la devolución mixta
    expandidas: new Set(),  // ventas con el detalle desplegado
    error: null,
    cierre: null,           // { turno, resumen } del turno recién cerrado
  };

  let turno = null;
  let resumen = null;

  async function refrescar() {
    turno = await turnos.turnoAbierto();
    resumen = turno ? await turnos.resumenTurno(turno) : null;
    pintar();
  }

  function pintar() {
    let cuerpo;
    if (estado.cierre) cuerpo = vistaCierre();
    else if (!turno) cuerpo = vistaSinTurno();
    else cuerpo = vistaAbierto();

    contenedor.replaceChildren(...[
      encabezado(),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      ...cuerpo,
    ].filter(Boolean));
  }

  function encabezado() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('h2', { text: 'Turno' }),
      el('p', { class: 'muted', text: 'Declara el efectivo con el que arrancas, revisa lo vendido, y al cerrar cuenta la caja para ver si cuadra.' }),
    ]);
  }

  /* ---------- Sin turno abierto ---------- */

  function vistaSinTurno() {
    const input = el('input', {
      id: 'apertura-monto', type: 'number', class: 'input input-num',
      min: 0, step: 1000, value: estado.aperturaMonto, placeholder: '0',
    });

    function abrir(evento) {
      evento.preventDefault();
      estado.aperturaMonto = input.value;
      turnos.abrirTurno({ openingFloat: input.value === '' ? 0 : input.value })
        .then(() => { estado.error = null; estado.aperturaMonto = ''; return refrescar(); })
        .catch((err) => { estado.error = err.message; pintar(); });
    }

    return [
      el('form', { class: 'tarjeta form', onsubmit: abrir }, [
        el('h3', { class: 'form-titulo', text: 'Abrir turno' }),
        el('div', { class: 'form-fila' }, [
          el('div', { class: 'campo' }, [
            el('label', { for: 'apertura-monto', text: 'Efectivo en la caja al empezar' }),
            input,
          ]),
          el('div', { class: 'campo campo-boton' }, [
            el('button', { type: 'submit', class: 'btn btn-primary', text: 'Abrir turno' }),
          ]),
        ]),
        el('p', { class: 'ayuda', text: 'Es la plata con la que arrancas para dar vuelto. Si te equivocas, se puede corregir mientras el turno esté abierto.' }),
      ]),
    ];
  }

  /* ---------- Turno abierto ---------- */

  function vistaAbierto() {
    return [
      bloqueResumen(),
      bloqueEfectivo(),
      bloqueVentas(),
      bloqueCierre(),
    ];
  }

  function bloqueResumen() {
    const hora = new Date(turno.openedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });

    // Tabla por medio de pago: cobrado, devuelto y neto.
    const filas = ventas.PAGOS
      .map((p) => ({ p, m: resumen.porMedio[p.valor] }))
      .filter(({ m }) => m && (m.cobrado > 0 || m.devuelto > 0))
      .map(({ p, m }) => el('tr', {}, [
        el('td', { text: p.etiqueta }),
        el('td', { class: 'num', text: formatearCLP(m.cobrado) }),
        el('td', { class: 'num', text: m.devuelto > 0 ? '−' + formatearCLP(m.devuelto) : '—' }),
        el('td', { class: 'num fuerte', text: formatearCLP(m.neto) }),
      ]));

    return el('div', { class: 'tarjeta bloque' }, [
      el('div', { class: 'bloque-cabecera' }, [
        el('h3', { class: 'form-titulo', text: `Turno abierto desde las ${hora}` }),
        el('span', { class: 'chip', text: `${resumen.ventas.length} venta${resumen.ventas.length === 1 ? '' : 's'}` }),
      ]),

      el('div', { class: 'total-destacado' }, [
        el('span', { text: 'Vendido' }),
        el('span', { class: 'total-destacado-monto', text: formatearCLP(resumen.totalVendido) }),
      ]),

      filas.length
        ? el('table', { class: 'tabla-medios' }, [
            el('thead', {}, el('tr', {}, [
              el('th', { text: 'Medio' }),
              el('th', { class: 'num', text: 'Cobrado' }),
              el('th', { class: 'num', text: 'Devuelto' }),
              el('th', { class: 'num', text: 'Neto' }),
            ])),
            el('tbody', {}, filas),
          ])
        : el('p', { class: 'ayuda', text: 'Todavía no hay ventas en este turno.' }),

      resumen.anuladas.length
        ? el('p', { class: 'ayuda', text: `${resumen.anuladas.length} venta(s) anulada(s) por ${formatearCLP(resumen.totalAnulado)}.` })
        : null,
    ]);
  }

  /* Efectivo en caja: de dónde sale el número esperado. Se muestra el
     desglose para que se entienda y no sea un número mágico. */
  function bloqueEfectivo() {
    const inputInicial = el('input', {
      type: 'number', class: 'input input-num', min: 0, step: 1000,
      value: turno.openingFloat, 'aria-label': 'Efectivo inicial',
    });

    function guardarInicial() {
      turnos.ajustarEfectivoInicial(turno.id, inputInicial.value)
        .then(() => { estado.error = null; return refrescar(); })
        .catch((err) => { estado.error = err.message; pintar(); });
    }

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Efectivo en la caja' }),

      el('div', { class: 'linea-calculo' }, [
        el('span', { text: 'Inicial' }),
        el('span', { class: 'linea-calculo-input' }, [
          inputInicial,
          el('button', { class: 'btn btn-sm', text: 'Guardar', onclick: guardarInicial }),
        ]),
      ]),
      el('div', { class: 'linea-calculo' }, [
        el('span', { text: 'Cobrado en efectivo' }),
        el('span', { class: 'precio', text: formatearCLP(resumen.efectivoCobrado) }),
      ]),
      el('div', { class: 'linea-calculo' }, [
        el('span', { text: 'Devuelto en efectivo' }),
        el('span', { class: 'precio', text: resumen.efectivoDevuelto > 0 ? '−' + formatearCLP(resumen.efectivoDevuelto) : '—' }),
      ]),
      el('div', { class: 'linea-calculo linea-total' }, [
        el('span', { text: 'Debería haber' }),
        el('span', { class: 'precio fuerte', text: formatearCLP(resumen.efectivoEsperado) }),
      ]),
    ]);
  }

  /* ---------- Lista de ventas, con anulación ---------- */

  function bloqueVentas() {
    if (resumen.todas.length === 0) return null;

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Ventas del turno' }),
      el('ul', { class: 'lista-ventas' }, resumen.todas.map(filaVenta)),
    ]);
  }

  function filaVenta(venta) {
    const hora = new Date(venta.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const medios = (venta.payments ?? [])
      .map((p) => `${ventas.etiquetaPago(p.method)} ${formatearCLP(p.amount)}`)
      .join(' · ');

    // Si esta venta es la que se está anulando, la fila se convierte en
    // el formulario de devolución.
    if (estado.anulandoId === venta.id) return el('li', { class: 'venta-item' }, formDevolucion(venta));

    const abierta = estado.expandidas.has(venta.id);

    return el('li', { class: `venta-item${venta.voidedAt ? ' anulada' : ''}` }, [
      el('div', { class: 'venta-fila' }, [
        // Toda la zona de datos abre y cierra el detalle de la venta.
        el('button', {
          class: 'venta-toggle', 'aria-expanded': String(abierta),
          onclick: () => alternarDetalle(venta.id),
        }, [
          el('span', { class: 'venta-chevron', 'aria-hidden': 'true', text: abierta ? '⌄' : '›' }),
          el('div', { class: 'venta-datos' }, [
            el('div', { class: 'venta-cabeza' }, [
              el('span', { class: 'venta-hora', text: hora }),
              el('span', { class: 'precio venta-monto', text: formatearCLP(venta.total) }),
              venta.voidedAt ? el('span', { class: 'chip chip-anulada', text: 'Anulada' }) : null,
            ]),
            el('span', { class: 'fila-sub', text: medios }),
            venta.voidedAt
              ? el('span', { class: 'fila-sub', text: 'Devuelto: ' + (venta.refunds ?? []).map((r) => `${ventas.etiquetaPago(r.method)} ${formatearCLP(r.amount)}`).join(' · ') })
              : null,
          ]),
        ]),
        venta.voidedAt
          ? null
          : el('button', { class: 'btn btn-sm', text: 'Anular', onclick: () => abrirAnulacion(venta) }),
      ]),
      abierta ? detalleVenta(venta) : null,
    ].filter(Boolean));
  }

  /* Qué se vendió en esa venta: una línea por producto, con su talla, la
     banda y el subtotal. Es lo que hace falta para revisar una venta sin
     tener que abrir el Excel. */
  function detalleVenta(venta) {
    const items = venta.items ?? [];
    if (items.length === 0) {
      return el('p', { class: 'ayuda venta-detalle', text: 'Esta venta no tiene detalle guardado.' });
    }

    return el('ul', { class: 'venta-detalle' }, items.map((item) => {
      const nombre = item.variantDescription
        ? `${item.productName} · ${item.variantDescription}`
        : item.productName;

      return el('li', { class: 'detalle-linea' }, [
        el('span', { class: 'detalle-cant', text: `${item.quantity} ×` }),
        el('span', { class: 'detalle-nombre' }, [
          el('span', { text: nombre }),
          item.bandName ? el('span', { class: 'detalle-banda', text: item.bandName }) : null,
        ].filter(Boolean)),
        el('span', { class: 'detalle-unit', text: `${formatearCLP(item.unitPrice)} c/u` }),
        el('span', { class: 'precio detalle-monto', text: formatearCLP(item.unitPrice * item.quantity) }),
      ]);
    }));
  }

  /* Formulario de devolución. Igual que el pago mixto, pero solo con los
     medios con los que se puede devolver (sin tarjeta), y con atajos para
     el caso común de devolver todo por un solo medio. */
  function formDevolucion(venta) {
    const faltaSpan = el('span', { class: 'mixto-falta' });
    const inputs = new Map();

    function refrescarEstado() {
      const falta = venta.total - sumaDevolucion();
      if (falta === 0) { faltaSpan.textContent = 'Listo'; faltaSpan.className = 'mixto-falta mixto-ok'; }
      else if (falta > 0) { faltaSpan.textContent = `Falta ${formatearCLP(falta)}`; faltaSpan.className = 'mixto-falta'; }
      else { faltaSpan.textContent = `Sobra ${formatearCLP(-falta)}`; faltaSpan.className = 'mixto-falta mixto-sobra'; }
      confirmar.disabled = Math.round(sumaDevolucion()) !== Math.round(venta.total);
    }

    const filas = ventas.DEVOLUCIONES.map((p) => {
      const input = el('input', {
        type: 'number', class: 'input input-num', min: 0, step: 100,
        value: estado.montosDevolucion[p.valor] ?? '', placeholder: '0',
        'aria-label': `Devolver en ${p.etiqueta}`,
      });
      input.addEventListener('input', () => {
        estado.montosDevolucion[p.valor] = input.value;
        refrescarEstado();
      });
      inputs.set(p.valor, input);
      return el('div', { class: 'mixto-fila' }, [
        el('span', { class: 'mixto-metodo', text: p.etiqueta }),
        input,
      ]);
    });

    // Atajos: devolver todo por un medio de una.
    const atajos = el('div', { class: 'atajos' }, ventas.DEVOLUCIONES.map((p) =>
      el('button', {
        class: 'btn btn-sm', type: 'button', text: `Todo en ${p.etiqueta.toLowerCase()}`,
        onclick: () => {
          for (const [valor, input] of inputs) {
            const monto = valor === p.valor ? String(venta.total) : '';
            input.value = monto;
            estado.montosDevolucion[valor] = monto;
          }
          refrescarEstado();
        },
      })));

    const confirmar = el('button', {
      class: 'btn btn-sm btn-peligro', type: 'button', text: 'Confirmar anulación',
      onclick: () => confirmarAnulacion(venta),
    });

    refrescarEstado();

    return [
      el('div', { class: 'anulacion' }, [
        el('p', { class: 'anulacion-titulo', text: `Anular venta de ${formatearCLP(venta.total)} — ¿cómo se devuelve?` }),
        el('p', { class: 'ayuda', text: 'La tarjeta no aparece: esa devolución no se hace desde la caja. Se puede repartir entre efectivo y transferencia.' }),
        atajos,
        ...filas,
        el('div', { class: 'mixto-estado' }, [
          el('span', { class: 'muted', text: `Total ${formatearCLP(venta.total)}` }),
          faltaSpan,
        ]),
        el('div', { class: 'form-acciones' }, [
          confirmar,
          el('button', { class: 'btn btn-sm', type: 'button', text: 'Cancelar', onclick: cerrarAnulacion }),
        ]),
      ]),
    ];
  }

  /* ---------- Cierre ---------- */

  function bloqueCierre() {
    const input = el('input', {
      id: 'conteo-monto', type: 'number', class: 'input input-num',
      min: 0, step: 1000, value: estado.conteoMonto, placeholder: '0',
    });
    const diferenciaSpan = el('span', { class: 'precio' , text: '—' });

    function refrescarDiferencia() {
      if (input.value === '') { diferenciaSpan.textContent = '—'; diferenciaSpan.className = 'precio'; return; }
      const dif = Number(input.value) - resumen.efectivoEsperado;
      diferenciaSpan.textContent = (dif > 0 ? '+' : '') + formatearCLP(dif);
      diferenciaSpan.className = 'precio ' + (dif === 0 ? 'dif-ok' : 'dif-alerta');
    }
    input.addEventListener('input', () => { estado.conteoMonto = input.value; refrescarDiferencia(); });
    refrescarDiferencia();

    function cerrar() {
      turnos.cerrarTurno(turno.id, { countedCash: input.value === '' ? 0 : input.value })
        .then((cierre) => {
          estado.error = null;
          estado.conteoMonto = '';
          estado.cierre = cierre;
          pintar();
        })
        .catch((err) => { estado.error = err.message; pintar(); });
    }

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Cerrar turno' }),
      el('div', { class: 'linea-calculo' }, [
        el('span', { text: 'Debería haber' }),
        el('span', { class: 'precio', text: formatearCLP(resumen.efectivoEsperado) }),
      ]),
      el('div', { class: 'linea-calculo' }, [
        el('label', { for: 'conteo-monto', text: 'Conté' }),
        input,
      ]),
      el('div', { class: 'linea-calculo linea-total' }, [
        el('span', { text: 'Diferencia' }),
        diferenciaSpan,
      ]),
      el('button', { class: 'btn btn-primary btn-cerrar-turno', text: 'Cerrar turno', onclick: cerrar }),
    ]);
  }

  // Resumen del turno recién cerrado.
  function vistaCierre() {
    const { turno: t, resumen: r } = estado.cierre;
    const dif = t.difference;

    return [
      el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Turno cerrado' }),
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Vendido' }), el('span', { class: 'precio', text: formatearCLP(r.totalVendido) })]),
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Debería haber' }), el('span', { class: 'precio', text: formatearCLP(r.efectivoEsperado) })]),
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Conté' }), el('span', { class: 'precio', text: formatearCLP(t.countedCash) })]),
        el('div', { class: 'linea-calculo linea-total' }, [
          el('span', { text: 'Diferencia' }),
          el('span', { class: 'precio ' + (dif === 0 ? 'dif-ok' : 'dif-alerta'), text: (dif > 0 ? '+' : '') + formatearCLP(dif) }),
        ]),
        el('p', { class: 'ayuda', text: 'El detalle de las ventas queda guardado para exportarlo al Excel.' }),
        el('button', {
          class: 'btn btn-primary', text: 'Abrir un turno nuevo',
          onclick: () => { estado.cierre = null; refrescar(); },
        }),
      ]),
    ];
  }

  /* ---------- Acciones ---------- */

  function sumaDevolucion() {
    return ventas.DEVOLUCIONES.reduce((s, p) => s + (Number(estado.montosDevolucion[p.valor]) || 0), 0);
  }

  function alternarDetalle(id) {
    if (estado.expandidas.has(id)) estado.expandidas.delete(id);
    else estado.expandidas.add(id);
    pintar();
  }

  function abrirAnulacion(venta) {
    estado.anulandoId = venta.id;
    estado.montosDevolucion = {};
    estado.error = null;
    pintar();
  }

  function cerrarAnulacion() {
    estado.anulandoId = null;
    estado.montosDevolucion = {};
    pintar();
  }

  function confirmarAnulacion(venta) {
    const refunds = ventas.DEVOLUCIONES
      .map((p) => ({ method: p.valor, amount: Number(estado.montosDevolucion[p.valor]) || 0 }))
      .filter((r) => r.amount > 0);

    ventas.anularVenta({ saleId: venta.id, refunds })
      .then(() => { estado.anulandoId = null; estado.montosDevolucion = {}; estado.error = null; return refrescar(); })
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  refrescar();

  return { refrescar };
}
