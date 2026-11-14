/* INFORME.JS — el informe del evento en PDF.

   Se arma en HTML como hojas A4 y se imprime con window.print(): sale un PDF
   de verdad sin sumar ninguna librería. Va por destinatario: arqueo,
   inventario, una hoja por banda (su bruto menos la comisión de tarjeta
   prorrateada) y el registro de ventas. La paleta se invierte (negro sobre
   blanco), y la marca va como texto porque el logo es blanco. */

import { el, formatearCLP, fechaLocal, iconoTipo } from './ui.js';
import * as turnos from './turnos.js';
import * as ventas from './ventas.js';
import * as ajustes from './ajustes.js';

function obtenerRaiz() {
  let raiz = document.getElementById('informe-print');
  if (!raiz) {
    raiz = document.createElement('div');
    raiz.id = 'informe-print';
    document.body.append(raiz);
  }
  return raiz;
}

function encabezadoFecha(turno) {
  const abierto = new Date(turno.openedAt);
  const fecha = turnos.fechaDe(turno).toLocaleDateString('es-CL', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
  });
  const hora = (d) => d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });
  const texto = turno.closedAt
    ? `${fecha} · ${hora(abierto)} – ${hora(new Date(turno.closedAt))}`
    : `${fecha} · desde las ${hora(abierto)}`;
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function cabeceraHoja(turno, rotulo, subtitulo) {
  const titulo = turnos.tituloDe(turno);
  return el('header', { class: 'informe-cabecera' }, [
    el('div', { class: 'informe-marca' }, [
      el('span', { class: 'informe-marca-colectivo', text: 'Colectivo Doblecara' }),
      el('span', { class: 'informe-marca-rotulo', text: rotulo }),
    ]),
    el('h1', { class: 'informe-titulo', text: titulo }),
    el('p', { class: 'informe-subtitulo', text: subtitulo ?? encabezadoFecha(turno) }),
  ]);
}

function renglon(etiqueta, monto, { clase = '', signo = false } = {}) {
  const texto = signo && monto > 0 ? '+' + formatearCLP(monto) : formatearCLP(monto);
  return el('div', { class: 'informe-renglon' + (clase ? ' ' + clase : '') }, [
    el('span', { class: 'informe-renglon-etiqueta', text: etiqueta }),
    el('span', { class: 'informe-renglon-monto', text: texto }),
  ]);
}

function hojaArqueo(turno, resumen, pctComision) {
  const cerrado = !!turno.closedAt;
  const dif = turno.difference ?? 0;

  const metricas = el('div', { class: 'informe-metricas' }, [
    metrica('Vendido', formatearCLP(resumen.totalVendido)),
    metrica('Ventas', String(resumen.ventas.length)),
    cerrado
      ? metrica('Diferencia de caja', (dif > 0 ? '+' : '') + formatearCLP(dif), dif !== 0 ? 'informe-alerta' : '')
      : metrica('Estado', 'Abierto'),
  ]);

  const arqueo = el('section', { class: 'informe-seccion' }, [
    tituloSeccion('Arqueo de caja'),
    renglon('Efectivo inicial', turno.openingFloat),
    renglon('+ Cobrado en efectivo', resumen.efectivoCobrado),
    renglon('− Devuelto en efectivo', resumen.efectivoDevuelto),
    renglon(cerrado ? 'Debía haber' : 'Debería haber', resumen.efectivoEsperado, { clase: 'informe-renglon-total' }),
    cerrado ? renglon('Se contó', turno.countedCash ?? 0) : null,
    cerrado ? renglon('Diferencia', dif, { clase: 'informe-renglon-total' + (dif !== 0 ? ' informe-alerta' : ''), signo: true }) : null,
  ].filter(Boolean));

  const filasMedios = ventas.PAGOS
    .map((p) => ({ p, m: resumen.porMedio[p.valor] }))
    .filter(({ m }) => m && (m.cobrado > 0 || m.devuelto > 0))
    .map(({ p, m }) => el('tr', {}, [
      el('td', { text: p.etiqueta }),
      el('td', { class: 'num', text: formatearCLP(m.cobrado) }),
      el('td', { class: 'num', text: m.devuelto > 0 ? '−' + formatearCLP(m.devuelto) : '—' }),
      el('td', { class: 'num fuerte', text: formatearCLP(m.neto) }),
    ]));

  const medios = el('section', { class: 'informe-seccion' }, [
    tituloSeccion('Medios de pago'),
    filasMedios.length
      ? el('table', { class: 'informe-tabla' }, [
          el('thead', {}, el('tr', {}, [
            el('th', { text: 'Medio' }),
            el('th', { class: 'num', text: 'Cobrado' }),
            el('th', { class: 'num', text: 'Devuelto' }),
            el('th', { class: 'num', text: 'Neto' }),
          ])),
          el('tbody', {}, filasMedios),
        ])
      : el('p', { class: 'informe-vacio', text: 'No hubo ventas en este evento.' }),
  ]);

  const cobradoTarjeta = resumen.porMedio[ventas.TARJETA]?.cobrado ?? 0;
  const comisionTotal = ajustes.comisionSobre(cobradoTarjeta, pctComision);

  const comision = comisionTotal > 0
    ? el('section', { class: 'informe-seccion' }, [
        tituloSeccion('Comisión de tarjeta'),
        renglon('Cobrado con tarjeta', cobradoTarjeta),
        renglon(`− Comisión (${ajustes.formatearPorcentaje(pctComision)})`, comisionTotal),
        renglon('Se acredita', cobradoTarjeta - comisionTotal, { clase: 'informe-renglon-total' }),
        el('p', { class: 'informe-nota', text: 'No afecta el arqueo de efectivo: se descuenta de lo que acredita el proveedor de la tarjeta, no del cajón. En la hoja de cada banda ya viene descontada la parte que le toca.' }),
      ])
    : null;

  const promociones = resumen.promociones.length
    ? el('section', { class: 'informe-seccion' }, [
        tituloSeccion('Promociones'),
        ...resumen.promociones.map((p) => el('div', { class: 'informe-renglon' }, [
          el('span', { class: 'informe-renglon-etiqueta', text: p.nombre }),
          el('span', { text: p.ventas === 1 ? 'en 1 venta' : `en ${p.ventas} ventas` }),
        ])),
      ])
    : null;

  const stock = turno.closingStock ?? [];
  const descuadres = stock.filter((s) => s.diferencia !== 0);
  const inventario = stock.length
    ? el('section', { class: 'informe-seccion' }, [
        tituloSeccion('Inventario al cerrar'),
        el('p', {
          class: 'informe-nota' + (descuadres.length ? ' informe-alerta' : ''),
          text: descuadres.length === 0
            ? `Las ${stock.length} tallas contadas cuadraron con lo esperado.`
            : `${stock.length - descuadres.length} de ${stock.length} tallas cuadraron. El detalle de ${descuadres.length === 1 ? 'la que no' : `las ${descuadres.length} que no`}, en la hoja de inventario.`,
        }),
      ])
    : null;

  const anuladas = resumen.anuladas.length
    ? el('div', {}, [
        resumen.devueltas.length
          ? el('p', { class: 'informe-nota', text: `${resumen.devueltas.length} devolución(es) por ${formatearCLP(resumen.totalDevuelto)}. El dinero entró igual y por eso suma al arqueo; lo devuelto se descuenta aparte.` })
          : null,
        resumen.correcciones.length
          ? el('p', { class: 'informe-nota', text: `${resumen.correcciones.length} venta(s) registrada(s) por error, por ${formatearCLP(resumen.totalCorregido)}. Nunca ocurrieron: no suman al arqueo ni a ninguna banda.` })
          : null,
      ].filter(Boolean))
    : null;

  return el('div', { class: 'informe-hoja' }, [
    cabeceraHoja(turno, 'Arqueo de caja'),
    metricas,
    arqueo,
    medios,
    comision,
    promociones,
    inventario,
    anuladas,
  ].filter(Boolean));
}

function metrica(etiqueta, valor, clase = '') {
  return el('div', { class: 'informe-metrica' }, [
    el('span', { class: 'informe-metrica-label', text: etiqueta }),
    el('span', { class: 'informe-metrica-valor' + (clase ? ' ' + clase : ''), text: valor }),
  ]);
}

function tituloSeccion(texto) {
  return el('h2', { class: 'informe-seccion-titulo', text: texto });
}

function hojaInventario(turno) {
  const filas = turnos.inventarioDeTurno(turno);
  if (filas.length === 0) return null;

  const cerrado = !!turno.closedAt;
  const descuadres = filas.filter((f) => f.diferencia);
  const suma = (campo) => filas.reduce((total, f) => total + (f[campo] ?? 0), 0);
  const hayHuecos = filas.some((f) => f.inicial == null || (cerrado && f.contado == null));

  const metricas = el('div', { class: 'informe-metricas' }, [
    metrica('Tallas', String(filas.length)),
    metrica('Unidades al abrir', String(suma('inicial'))),
    cerrado ? metrica('Unidades al cerrar', String(suma('contado'))) : metrica('Estado', 'Abierto'),
    cerrado ? metrica('Descuadres', String(descuadres.length), descuadres.length ? 'informe-alerta' : '') : null,
  ].filter(Boolean));

  const porBanda = new Map();
  for (const f of filas) {
    const banda = f.bandName ?? 'Sin banda';
    if (!porBanda.has(banda)) porBanda.set(banda, []);
    porBanda.get(banda).push(f);
  }

  const num = (valor) => (valor == null ? '—' : String(valor));

  const cuerpo = [...porBanda].flatMap(([banda, suyas]) => [
    el('tr', { class: 'informe-grupo' }, el('td', { colspan: cerrado ? '5' : '3', text: banda })),
    ...suyas.map((f) => el('tr', {}, [
      el('td', { text: f.productName }),
      el('td', { text: f.talla }),
      el('td', { class: 'num', text: num(f.inicial) }),
      cerrado ? el('td', { class: 'num', text: num(f.contado) }) : null,
      cerrado ? el('td', {
        class: 'num' + (f.diferencia ? ' informe-alerta' : ''),
        text: f.diferencia ? (f.diferencia > 0 ? '+' : '') + f.diferencia : '',
      }) : null,
    ].filter(Boolean))),
  ]);

  return el('div', { class: 'informe-hoja' }, [
    cabeceraHoja(turno, 'Inventario'),
    metricas,
    el('section', { class: 'informe-seccion informe-seccion-larga' }, [
      tituloSeccion(cerrado ? 'Lo que se llevó y lo que volvió' : 'Lo que se montó al abrir'),
      el('table', { class: 'informe-tabla' }, [
        el('thead', {}, el('tr', {}, [
          el('th', { text: 'Producto' }),
          el('th', { text: 'Talla' }),
          el('th', { class: 'num', text: 'Al abrir' }),
          cerrado ? el('th', { class: 'num', text: 'Al cerrar' }) : null,
          cerrado ? el('th', { class: 'num', text: 'Dif.' }) : null,
        ].filter(Boolean))),
        el('tbody', {}, cuerpo),
        el('tfoot', {}, el('tr', {}, [
          el('td', { text: 'Unidades' }),
          el('td', { text: '' }),
          el('td', { class: 'num fuerte', text: String(suma('inicial')) }),
          cerrado ? el('td', { class: 'num fuerte', text: String(suma('contado')) }) : null,
          cerrado ? el('td', { text: '' }) : null,
        ].filter(Boolean))),
      ]),
      hayHuecos
        ? el('p', { class: 'informe-nota', text: 'Un guión significa que esa talla no existía en ese momento: el producto se creó o se borró con la caja abierta. Los movimientos del evento dicen cuándo.' })
        : null,
    ].filter(Boolean)),
  ]);
}

function agruparPorBanda(resumen) {
  const lineasPorBanda = new Map();

  for (const venta of resumen.ventas) {
    for (const item of venta.items ?? []) {
      const banda = item.bandName ?? 'Sin banda';
      const lineas = lineasPorBanda.get(banda) ?? new Map();

      const talla = (item.variantDescription ?? 'Única').replace(/^Talla\s+/, '');
      const clave = `${item.productName}|${talla}|${item.unitPrice}`;
      const linea = lineas.get(clave) ?? {
        producto: item.productName, tipo: item.productType,
        talla, precio: item.unitPrice, unidades: 0, subtotal: 0,
      };
      linea.unidades += item.quantity;
      linea.subtotal += item.unitPrice * item.quantity;
      lineas.set(clave, linea);

      lineasPorBanda.set(banda, lineas);
    }
  }

  return (resumen.porBanda ?? [])
    .map((banda) => ({
      ...banda,
      lineas: [...(lineasPorBanda.get(banda.bandName) ?? new Map()).values()],
    }))
    .sort((a, b) => a.bandName.localeCompare(b.bandName, 'es'));
}

function hojaBanda(turno, datos, pctComision) {
  const nombreBanda = datos.bandName;
  const lineas = [...datos.lineas]
    .sort((a, b) => a.producto.localeCompare(b.producto, 'es') || a.talla.localeCompare(b.talla, 'es'));

  const comision = ajustes.comisionSobre(datos.baseTarjeta, pctComision);
  const neto = datos.total - comision;

  const liquidacion = comision > 0
    ? el('section', { class: 'informe-seccion' }, [
        tituloSeccion('Liquidación'),
        renglon('Total bruto', datos.total),
        renglon('Vendido con tarjeta', Math.round(datos.baseTarjeta)),
        renglon(`− Comisión de tarjeta (${ajustes.formatearPorcentaje(pctComision)})`, comision),
        renglon('Total a repartir', neto, { clase: 'informe-renglon-total' }),
      ])
    : null;

  return el('div', { class: 'informe-hoja' }, [
    cabeceraHoja(turno, 'Ventas por banda'),
    el('div', { class: 'informe-metricas' }, [
      metrica('Banda', nombreBanda),
      metrica('Unidades', String(datos.unidades)),
      comision > 0
        ? metrica('A repartir', formatearCLP(neto))
        : metrica('Total bruto', formatearCLP(datos.total)),
    ]),
    el('section', { class: 'informe-seccion' }, [
      tituloSeccion('Detalle de lo vendido'),
      el('table', { class: 'informe-tabla' }, [
        el('thead', {}, el('tr', {}, [
          el('th', { text: 'Producto' }),
          el('th', { text: 'Talla' }),
          el('th', { class: 'num', text: 'Unid.' }),
          el('th', { class: 'num', text: 'Precio' }),
          el('th', { class: 'num', text: 'Subtotal' }),
        ])),
        el('tbody', {}, lineas.map((l) => el('tr', {}, [
          el('td', {}, [
            l.tipo ? iconoTipo(l.tipo) : null,
            el('span', { text: l.producto }),
          ].filter(Boolean)),
          el('td', { text: l.talla }),
          el('td', { class: 'num', text: String(l.unidades) }),
          el('td', { class: 'num', text: formatearCLP(l.precio) }),
          el('td', { class: 'num', text: formatearCLP(l.subtotal) }),
        ]))),
        el('tfoot', {}, el('tr', {}, [
          el('td', { text: 'Total bruto' }),
          el('td', { text: '' }),
          el('td', { class: 'num', text: String(datos.unidades) }),
          el('td', { text: '' }),
          el('td', { class: 'num fuerte', text: formatearCLP(datos.total) }),
        ])),
      ]),
    ]),
    liquidacion,
    el('p', {
      class: 'informe-nota',
      text: comision > 0
        ? 'Lo vendido de la merch de esta banda en el evento, ya descontada la comisión que cobra la tarjeta sobre la parte que se pagó con ella. El reparto según el acuerdo se calcula sobre el total a repartir.'
        : 'Total bruto de la merch de esta banda vendida en el evento. El reparto según el acuerdo se calcula aparte.',
    }),
  ].filter(Boolean));
}

function hojaVentas(turno, resumen) {
  const lista = [...resumen.todas].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const cuerpo = lista.length
    ? el('div', { class: 'informe-ventas' }, lista.map((venta, i) => filaVenta(venta, i + 1)))
    : el('p', { class: 'informe-vacio', text: 'No hubo ventas en este evento.' });

  return el('div', { class: 'informe-hoja' }, [
    cabeceraHoja(turno, 'Registro de ventas'),
    el('section', { class: 'informe-seccion informe-seccion-larga' }, [
      tituloSeccion(`Todas las ventas (${lista.length})`),
      cuerpo,
    ]),
  ]);
}

function filaVenta(venta, numero) {
  const hora = new Date(venta.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });
  const medios = (venta.payments ?? [])
    .map((p) => `${ventas.etiquetaPago(p.method)} ${formatearCLP(p.amount)}`)
    .join(' · ');

  const items = (venta.items ?? []).map((item) => {
    const nombre = item.variantDescription ? `${item.productName} · ${item.variantDescription}` : item.productName;
    return el('div', { class: 'informe-venta-item' }, [
      el('span', { class: 'informe-venta-cant', text: `${item.quantity}×` }),
      el('span', { class: 'informe-venta-nombre', text: nombre + (item.bandName ? ` — ${item.bandName}` : '') }),
      el('span', { class: 'informe-venta-sub num', text: formatearCLP(item.unitPrice * item.quantity) }),
    ]);
  });

  return el('div', { class: 'informe-venta' + (venta.voidedAt ? ' informe-venta-anulada' : '') }, [
    el('div', { class: 'informe-venta-cabeza' }, [
      el('span', { class: 'informe-venta-n', text: `#${numero}` }),
      el('span', { class: 'informe-venta-hora', text: hora }),
      el('span', { class: 'informe-venta-medios', text: medios }),
      venta.voidedAt
        ? el('span', { class: 'informe-venta-chip', text: ventas.esErrorDeRegistro(venta) ? 'POR ERROR' : 'DEVUELTA' })
        : null,
      el('span', { class: 'informe-venta-total num', text: formatearCLP(venta.total) }),
    ].filter(Boolean)),
    ...items,
    (venta.refunds ?? []).length
      ? el('div', { class: 'informe-venta-devuelto', text: 'Devuelto: ' + venta.refunds.map((r) => `${ventas.etiquetaPago(r.method)} ${formatearCLP(r.amount)}`).join(' · ') })
      : null,
  ].filter(Boolean));
}

function construirInforme(turno, resumen, pctComision) {
  const hojasBanda = agruparPorBanda(resumen)
    .map((datos) => hojaBanda(turno, datos, pctComision));

  const ultima = hojaVentas(turno, resumen);
  ultima.append(el('footer', { class: 'informe-pie' }, [
    el('span', { text: 'Caja Doblecara' }),
    el('span', { text: `Informe generado el ${fechaLocal()}` }),
  ]));

  return el('div', { class: 'informe' }, [
    hojaArqueo(turno, resumen, pctComision),
    hojaInventario(turno),
    ...hojasBanda,
    ultima,
  ].filter(Boolean));
}

// El navegador nombra el PDF con el título de la página.
const tituloDeLaApp = document.title;

function cerrarInforme() {
  document.title = tituloDeLaApp;
  document.documentElement.classList.remove('informe-abierto');
  document.getElementById('informe-print')?.replaceChildren();
  document.removeEventListener('keydown', alTeclado);
}

function alTeclado(evento) {
  if (evento.key === 'Escape') cerrarInforme();
}

export async function abrirInformeDeEvento(turno) {
  const resumen = await turnos.resumenTurno(turno);

  const pctComision = await turnos.comisionDeTurno(turno);

  const raiz = obtenerRaiz();

  const barra = el('div', { class: 'informe-barra' }, [
    el('span', { class: 'informe-barra-titulo', text: 'Vista previa del informe' }),
    el('div', { class: 'informe-barra-acciones' }, [
      el('button', { class: 'btn btn-primary', text: 'Guardar como PDF', onclick: () => window.print() }),
      el('button', { class: 'btn', text: 'Cerrar', onclick: cerrarInforme }),
    ]),
  ]);

  raiz.replaceChildren(barra, construirInforme(turno, resumen, pctComision));
  document.addEventListener('keydown', alTeclado);
  document.title = turnos.tituloDe(turno);
  document.documentElement.classList.add('informe-abierto');
  raiz.scrollTop = 0;
}
