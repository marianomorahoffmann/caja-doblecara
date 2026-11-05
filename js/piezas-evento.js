/* PIEZAS-EVENTO.JS — la pantalla de un evento, en bloques.

   La comparten la fase de venta (pestaña Ventas) y el detalle de un evento
   pasado: resumen, por banda, efectivo, inventario, registro de ventas y
   bitácora. cargarEvento junta los datos y bloquesDeEvento los dibuja. */

import { el, formatearCLP, inputPesos, leerPesos } from './ui.js';
import * as ventas from './ventas.js';
import * as movimientos from './movimientos.js';
import * as ajustes from './ajustes.js';
import * as turnos from './turnos.js';
import * as bandas from './bandas.js';

export function claseTono(tonos, nombre) {
  const tono = tonos.get(nombre);
  return tono ? ` tono-${tono}` : '';
}

export function bloqueMovimientos(lista, {
  tonos = new Map(),
  titulo = 'Movimientos del evento',
  ayuda = 'Cambios de stock y de precio hechos con la caja abierta.',
  vacio = 'No se tocó el catálogo durante el evento.',
} = {}) {
  if (lista.length === 0) {
    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: titulo }),
      el('p', { class: 'ayuda', text: vacio }),
    ]);
  }

  return el('div', { class: 'tarjeta bloque' }, [
    el('div', { class: 'bloque-cabecera' }, [
      el('h3', { class: 'form-titulo', text: titulo }),
      el('span', { class: 'chip', text: `${lista.length} cambio${lista.length === 1 ? '' : 's'}` }),
    ]),
    el('p', { class: 'ayuda', text: ayuda }),
    el('ul', { class: 'lista-movimientos' }, lista.map((m) => filaMovimiento(m, tonos))),
  ]);
}

function filaMovimiento(m, tonos) {
  const hora = new Date(m.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });

  const esMonto = m.tipo === 'PRECIO' || m.tipo === 'ALTA';
  const comoValor = (x) => (esMonto ? formatearCLP(x) : String(x));

  const cambio = m.desde == null && m.hasta == null ? ''
    : m.desde == null ? comoValor(m.hasta)
    : m.hasta == null ? comoValor(m.desde)
    : `${comoValor(m.desde)} → ${comoValor(m.hasta)}`;

  const nombre = m.talla ? `${m.productName} · ${m.talla}` : m.productName;

  return el('li', { class: 'movimiento' }, [
    el('span', { class: 'movimiento-hora', text: hora }),
    el('span', { class: `chip chip-mov chip-mov-${m.tipo.toLowerCase()}`, text: movimientos.etiquetaTipo(m.tipo) }),
    el('div', { class: 'movimiento-datos' }, [
      el('span', { class: 'movimiento-nombre', text: nombre }),
      m.bandName ? el('span', { class: 'fila-sub banda-nombre' + claseTono(tonos, m.bandName), text: m.bandName }) : null,
    ].filter(Boolean)),
    el('span', { class: 'movimiento-cambio', text: cambio }),
    el('span', { class: 'movimiento-motivo', text: m.motivo || '—' }),
  ]);
}

export function bloqueResumen(turno, resumen, { titulo } = {}) {
  const abierto = !turno.closedAt;
  const hora = new Date(turno.openedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });

  const filas = ventas.PAGOS
    .map((p) => ({ p, m: resumen.porMedio[p.valor] }))
    .filter(({ m }) => m && (m.cobrado > 0 || m.devuelto > 0))
    .map(({ p, m }) => el('tr', {}, [
      el('td', { text: p.etiqueta }),
      el('td', { class: 'num', dataset: { label: 'Cobrado' }, text: formatearCLP(m.cobrado) }),
      el('td', { class: 'num', dataset: { label: 'Devuelto' }, text: m.devuelto > 0 ? '−' + formatearCLP(m.devuelto) : '—' }),
      el('td', { class: 'num fuerte', dataset: { label: 'Neto' }, text: formatearCLP(m.neto) }),
    ]));

  return el('div', { class: 'tarjeta bloque' }, [
    el('div', { class: 'bloque-cabecera' }, [
      el('h3', { class: 'form-titulo', text: titulo ?? (abierto ? `Caja abierta desde las ${hora}` : 'Resumen del evento') }),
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
      : el('p', { class: 'ayuda', text: 'No hubo ventas en este evento.' }),

    resumen.devueltas.length
      ? el('p', { class: 'ayuda', text: resumen.devueltas.length === 1
          ? `1 devolución por ${formatearCLP(resumen.totalDevuelto)}.`
          : `${resumen.devueltas.length} devoluciones por ${formatearCLP(resumen.totalDevuelto)}.` })
      : null,
    resumen.correcciones.length
      ? el('p', { class: 'ayuda', text: resumen.correcciones.length === 1
          ? `1 venta registrada por error, por ${formatearCLP(resumen.totalCorregido)}. No suma a ningún total.`
          : `${resumen.correcciones.length} ventas registradas por error, por ${formatearCLP(resumen.totalCorregido)}. No suman a ningún total.` })
      : null,
  ]);
}

export function bloquePorBanda(resumen, { pctComision = 0, tonos = new Map() } = {}) {
  const deBandas = resumen.porBanda ?? [];
  if (deBandas.length === 0) return null;

  const filas = deBandas.map((b) => ({
    ...b,
    comision: ajustes.comisionSobre(b.baseTarjeta ?? 0, pctComision),
  }));
  const conComision = filas.some((f) => f.comision > 0);

  return el('div', { class: 'tarjeta bloque' }, [
    el('div', { class: 'bloque-cabecera' }, [
      el('h3', { class: 'form-titulo', text: 'Ventas por banda' }),
      el('span', { class: 'chip', text: `${deBandas.length} banda${deBandas.length === 1 ? '' : 's'}` }),
    ]),
    el('table', { class: 'tabla-medios' }, [
      el('thead', {}, el('tr', {}, [
        el('th', { text: 'Banda' }),
        el('th', { class: 'num', text: 'Unidades' }),
        el('th', { class: 'num', text: conComision ? 'Bruto' : 'Total' }),
        conComision ? el('th', { class: 'num', text: `Comisión (${ajustes.formatearPorcentaje(pctComision)})` }) : null,
        conComision ? el('th', { class: 'num', text: 'A repartir' }) : null,
      ].filter(Boolean))),
      el('tbody', {}, filas.map((b) => el('tr', {}, [
        el('td', { class: 'banda-nombre' + claseTono(tonos, b.bandName), text: b.bandName }),
        el('td', { class: 'num', dataset: { label: 'Unidades' }, text: String(b.unidades) }),
        el('td', { class: 'num' + (conComision ? '' : ' fuerte'), dataset: { label: conComision ? 'Bruto' : 'Total' }, text: formatearCLP(b.total) }),
        conComision ? el('td', { class: 'num', dataset: { label: `Comisión (${ajustes.formatearPorcentaje(pctComision)})` }, text: b.comision > 0 ? '−' + formatearCLP(b.comision) : '—' }) : null,
        conComision ? el('td', { class: 'num fuerte', dataset: { label: 'A repartir' }, text: formatearCLP(b.total - b.comision) }) : null,
      ].filter(Boolean)))),
    ]),
  ]);
}

export function filaStock(s, tonos, numeros) {
  return el('li', { class: 'fila-stock' }, [
    el('div', { class: 'fila-stock-datos' }, [
      el('span', { class: 'fila-stock-nombre', text: `${s.productName} · ${s.talla}` }),
      el('span', { class: 'fila-sub banda-nombre' + claseTono(tonos, s.bandName), text: s.bandName ?? '' }),
    ]),
    ...numeros.map(([etiqueta, valor]) => el('span', {
      class: 'fila-stock-num',
      text: `${etiqueta} ${valor == null ? '—' : valor}`,
    })),
    s.diferencia ? el('span', {
      class: 'fila-stock-dif ' + (s.diferencia < 0 ? 'dif-alerta' : 'dif-sobra'),
      text: (s.diferencia > 0 ? '+' : '') + s.diferencia,
    }) : null,
  ].filter(Boolean));
}

export function bloqueInventario(turno, { tonos = new Map() } = {}) {
  const apertura = turno.openingStock ?? [];
  const cierre = turno.closingStock ?? [];
  if (apertura.length === 0 && cierre.length === 0) return null;

  const cerrado = cierre.length > 0;
  const descuadres = cierre.filter((s) => s.diferencia !== 0);
  const completo = turnos.inventarioDeTurno(turno);

  const numeros = (s) => (cerrado
    ? [['al abrir', s.inicial], ['al cerrar', s.contado]]
    : [['al abrir', s.inicial]]);

  const lista = el('ul', { class: 'lista-stock' }, completo.map((s) => filaStock(s, tonos, numeros(s))));
  lista.hidden = true;

  const productos = new Set(completo.map((s) => `${s.bandName}|${s.productName}`)).size;
  const plegado = `Ver los ${productos} producto${productos === 1 ? '' : 's'} del evento`;
  const ver = el('button', {
    class: 'enlace-toggle', type: 'button', text: plegado, 'aria-expanded': 'false',
    onclick: () => {
      lista.hidden = !lista.hidden;
      ver.setAttribute('aria-expanded', String(!lista.hidden));
      ver.textContent = lista.hidden ? plegado : 'Ocultar el inventario completo';
    },
  });

  return el('div', { class: 'tarjeta bloque' }, [
    el('h3', { class: 'form-titulo', text: cerrado ? 'Inventario del evento' : 'Inventario al abrir' }),
    !cerrado ? null : descuadres.length === 0
      ? el('p', { class: 'ayuda ayuda-ok', text: `Las ${cierre.length} tallas contadas cuadraron con lo esperado.` })
      : el('div', {}, [
          el('p', { class: 'ayuda', text: `${cierre.length - descuadres.length} de ${cierre.length} tallas cuadraron. Estas no:` }),
          el('ul', { class: 'lista-stock' }, descuadres.map((s) =>
            filaStock(s, tonos, [['esperado', s.esperado], ['contado', s.contado]]))),
        ]),
    ver,
    lista,
  ].filter(Boolean));
}

export function bloqueEfectivo(turno, resumen) {
  const cerrado = !!turno.closedAt;

  return el('div', { class: 'tarjeta bloque' }, [
    el('h3', { class: 'form-titulo', text: 'Efectivo en la caja' }),
    el('div', { class: 'linea-calculo' }, [
      el('span', { text: 'Inicial' }),
      el('span', { class: 'precio', text: formatearCLP(turno.openingFloat) }),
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
      el('span', { text: cerrado ? 'Debía haber' : 'Debería haber' }),
      el('span', { class: 'precio fuerte', text: formatearCLP(resumen.efectivoEsperado) }),
    ]),

    cerrado ? el('div', { class: 'linea-calculo' }, [
      el('span', { text: 'Se contó' }),
      el('span', { class: 'precio', text: formatearCLP(turno.countedCash ?? 0) }),
    ]) : null,
    cerrado ? el('div', { class: 'linea-calculo linea-total' }, [
      el('span', { text: 'Diferencia' }),
      el('span', {
        class: 'precio ' + ((turno.difference ?? 0) === 0 ? 'dif-ok' : 'dif-alerta'),
        text: ((turno.difference ?? 0) > 0 ? '+' : '') + formatearCLP(turno.difference ?? 0),
      }),
    ]) : null,
  ]);
}

export function crearListaVentas({ alAnular = null, alCambiar } = {}) {
  const estado = {
    expandidas: new Set(),
    anulandoId: null,
    motivo: null,
    modoDevolucion: 'simple',
    metodoDevolucion: ventas.DEVOLUCIONES[0].valor,
    montosDevolucion: {},
  };

  const soloLectura = alAnular === null;

  function nodo(resumen) {
    if (resumen.todas.length === 0) {
      return el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Ventas' }),
        el('p', { class: 'ayuda', text: 'Todavía no hay ventas en este evento.' }),
      ]);
    }
    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Registro de ventas' }),
      el('ul', { class: 'lista-ventas' }, resumen.todas.map(fila)),
    ]);
  }

  function fila(venta) {
    const hora = new Date(venta.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const medios = (venta.payments ?? [])
      .map((p) => `${ventas.etiquetaPago(p.method)} ${formatearCLP(p.amount)}`)
      .join(' · ');

    const anulando = estado.anulandoId === venta.id;

    const abierta = estado.expandidas.has(venta.id);

    const esError = ventas.esErrorDeRegistro(venta);

    return el('li', { class: `venta-item${venta.voidedAt ? ' anulada' : ''}${anulando ? ' anulando' : ''}` }, [
      el('div', { class: 'venta-fila' }, [
        el('button', {
          class: 'venta-toggle', 'aria-expanded': String(abierta),
          onclick: () => { abierta ? estado.expandidas.delete(venta.id) : estado.expandidas.add(venta.id); alCambiar(); },
        }, [
          el('span', { class: 'venta-chevron', 'aria-hidden': 'true', text: abierta ? '⌄' : '›' }),
          el('span', { class: 'venta-datos' }, [
            el('span', { class: 'venta-cabeza' }, [
              el('span', { class: 'venta-hora', text: hora }),
              el('span', { class: 'precio venta-monto', text: formatearCLP(venta.total) }),
            ]),
            el('span', { class: 'fila-sub', text: medios }),
            (venta.refunds ?? []).length
              ? el('span', { class: 'fila-sub', text: 'Devuelto: ' + venta.refunds.map((r) => `${ventas.etiquetaPago(r.method)} ${formatearCLP(r.amount)}`).join(' · ') })
              : null,
          ]),
        ]),
        venta.voidedAt
          ? el('span', { class: 'chip chip-anulada', text: esError ? 'Por error' : 'Devuelta' })
          : (soloLectura || anulando ? null : el('button', {
              class: 'btn btn-sm', text: 'Anular',
              onclick: () => { reiniciar(); estado.anulandoId = venta.id; alCambiar(); },
            })),
      ]),
      abierta ? detalle(venta) : null,
      ...(anulando ? formAnulacion(venta) : []),
    ].filter(Boolean));
  }

  function detalle(venta) {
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

  function reiniciar() {
    estado.anulandoId = null;
    estado.motivo = null;
    estado.modoDevolucion = 'simple';
    estado.metodoDevolucion = ventas.DEVOLUCIONES[0].valor;
    estado.montosDevolucion = {};
  }

  function cancelar() {
    reiniciar();
    alCambiar();
  }

  function formAnulacion(venta) {
    if (estado.motivo === ventas.DEVOLUCION) return formDevolucion(venta);

    const botones = ventas.MOTIVOS_ANULACION.map((m) => {
      const boton = el('button', {
        class: 'btn motivo-opcion', type: 'button',
        onclick: () => {
          if (m.valor !== ventas.ERROR_DE_REGISTRO) {
            estado.motivo = m.valor;
            alCambiar();
            return;
          }
          boton.disabled = true;
          const id = venta.id;
          reiniciar();
          alAnular(id, { reason: ventas.ERROR_DE_REGISTRO });
        },
      }, [
        el('span', { class: 'motivo-titulo', text: m.etiqueta }),
        el('span', { class: 'fila-sub', text: m.detalle }),
      ]);
      return boton;
    });

    return [
      el('div', { class: 'anulacion' }, [
        el('p', { class: 'anulacion-titulo', text: '¿Qué pasó con esta venta?' }),
        el('div', { class: 'motivos' }, botones),
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn btn-sm', type: 'button', text: 'Cancelar', onclick: cancelar }),
        ]),
      ]),
    ];
  }

  function formDevolucion(venta) {
    const mixto = estado.modoDevolucion === 'mixto';

    const sumaMixta = () => ventas.DEVOLUCIONES.reduce((s, p) => s + (leerPesos(estado.montosDevolucion[p.valor]) ?? 0), 0);

    const confirmar = el('button', {
      class: 'btn btn-peligro', type: 'button', text: 'Confirmar anulación',
      onclick: () => {
        confirmar.disabled = true;

        const refunds = mixto
          ? ventas.DEVOLUCIONES
              .filter((p) => String(estado.montosDevolucion[p.valor] ?? '').trim() !== '')
              .map((p) => ({ method: p.valor, amount: estado.montosDevolucion[p.valor] }))
          : [{ method: estado.metodoDevolucion, amount: venta.total }];

        const id = venta.id;
        reiniciar();
        alAnular(id, { reason: ventas.DEVOLUCION, refunds });
      },
    });

    return [
      el('div', { class: 'anulacion' }, [
        el('p', { class: 'anulacion-titulo', text: `¿Cómo se le devuelven los ${formatearCLP(venta.total)}?` }),
        mixto ? devolucionDividida(venta, confirmar, sumaMixta) : devolucionSimple(),
        el('div', { class: 'form-acciones' }, [
          confirmar,
          el('button', { class: 'btn btn-sm', type: 'button', text: 'Cancelar', onclick: cancelar }),
        ]),
      ]),
    ];
  }

  function devolucionSimple() {
    return el('div', {}, [
      el('div', { class: 'pagos' }, ventas.DEVOLUCIONES.map((p) =>
        el('button', {
          class: `btn btn-sm pago${estado.metodoDevolucion === p.valor ? ' pago-activo' : ''}`,
          type: 'button', text: p.etiqueta,
          onclick: () => { estado.metodoDevolucion = p.valor; alCambiar(); },
        }))),
      el('button', {
        class: 'enlace-toggle', type: 'button', text: 'Dividir en varios medios',
        onclick: () => { estado.modoDevolucion = 'mixto'; estado.montosDevolucion = {}; alCambiar(); },
      }),
    ]);
  }

  function devolucionDividida(venta, confirmar, sumaMixta) {
    const faltaSpan = el('span', { class: 'mixto-falta' });

    function refrescarFalta() {
      const falta = venta.total - sumaMixta();
      if (falta === 0) { faltaSpan.textContent = 'Listo'; faltaSpan.className = 'mixto-falta mixto-ok'; }
      else if (falta > 0) { faltaSpan.textContent = `Falta ${formatearCLP(falta)}`; faltaSpan.className = 'mixto-falta'; }
      else { faltaSpan.textContent = `Sobra ${formatearCLP(-falta)}`; faltaSpan.className = 'mixto-falta mixto-sobra'; }
      confirmar.disabled = Math.round(sumaMixta()) !== Math.round(venta.total);
    }

    const filas = ventas.DEVOLUCIONES.map((p) => {
      const input = inputPesos({
        value: estado.montosDevolucion[p.valor] ?? '',
        'aria-label': `Devolver en ${p.etiqueta}`,
      });
      input.addEventListener('input', () => { estado.montosDevolucion[p.valor] = input.value; refrescarFalta(); });
      return el('div', { class: 'fila-monto' }, [
        el('span', { text: p.etiqueta }),
        input,
      ]);
    });

    refrescarFalta();

    return el('div', { class: 'mixto' }, [
      ...filas,
      el('div', { class: 'mixto-estado' }, [
        el('span', { class: 'muted', text: `Total ${formatearCLP(venta.total)}` }),
        faltaSpan,
      ]),
      el('button', {
        class: 'enlace-toggle', type: 'button', text: 'Volver a un solo medio',
        onclick: () => { estado.modoDevolucion = 'simple'; estado.montosDevolucion = {}; alCambiar(); },
      }),
    ]);
  }

  return { nodo };
}

export async function cargarEvento(turno) {
  return {
    turno,
    resumen: await turnos.resumenTurno(turno),
    movimientos: await movimientos.listarDeTurno(turno.id),
    tonos: bandas.tonosPorNombre(await bandas.listarBandasDeEvento(turno.id)),
    pctComision: await turnos.comisionDeTurno(turno),
  };
}

export function bloquesDeEvento(datos, { listaVentas, revision = false, comision = null } = {}) {
  const { turno, resumen, movimientos: movs, tonos, pctComision } = datos;

  return [
    bloqueResumen(turno, resumen),
    revision ? bloquePorBanda(resumen, { pctComision, tonos }) : null,
    comision,
    bloqueEfectivo(turno, resumen),
    bloqueInventario(turno, { tonos }),
    listaVentas.nodo(resumen),
    bloqueMovimientos(movs, { tonos }),
  ].filter(Boolean);
}
