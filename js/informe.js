/* ============================================================
   INFORME.JS — El evento en una hoja, para imprimir o mandar en PDF
   ------------------------------------------------------------
   El .zip de CSV (js/exportar.js) es para TRABAJAR: se abre en Excel y
   se procesa. Esto es lo contrario —para LEER y MANDAR—: un documento
   ya armado, bonito, que no requiere procesar nada.

   No generamos el PDF nosotros. Armamos las hojas en HTML, las mostramos
   como VISTA PREVIA a pantalla completa (para que se vean tal cual van a
   salir) y, con el botón "Guardar como PDF", disparamos window.print():
   el navegador abre su diálogo y la persona elige guardar en PDF. Es un
   PDF de verdad (texto seleccionable, pesa unos pocos KB) y no cuesta ni
   una dependencia: encaja con la regla de cero librerías en runtime,
   igual que el CSV se prefirió al .xlsx. Una librería PDF habría que
   empaquetarla local, pesa cientos de KB y hay que mantenerla; el motor
   de impresión ya viene en Chrome.

   El documento está pensado por DESTINATARIO, no como un bloque único:
     - Hoja 1: el arqueo de caja, con el desglose por medio de pago.
       Es la que se queda quien maneja la plata.
     - Una hoja por banda: cuánto vendió de su merch y el bruto que
       entró. Se le manda esa hoja a cada banda. (Bruto, no "lo que le
       corresponde": la caja no lleva comisiones a propósito —ver
       CLAUDE.md—, el reparto según el trato se hace aparte.)
     - Al final: el registro de todas las ventas en orden cronológico.

   Cada bloque de arriba arranca en una hoja nueva (break CSS), así el
   PDF sale con una página por destinatario y se puede mandar la que
   corresponde sin recortar nada.

   Ojo con el logo: el de la app (img/logo-apaisado.png) es arte BLANCO
   sobre transparente, pensado para el fondo negro. Sobre papel blanco
   sería invisible, así que acá la marca va como texto, no como imagen.
   ============================================================ */

import { el, formatearCLP, fechaLocal } from './ui.js';
import * as turnos from './turnos.js';
import * as ventas from './ventas.js';

/* La hoja se monta en un contenedor propio, fuera del flujo de la app.
   En pantalla nunca se ve (css/informe.css lo tiene en display:none); al
   imprimir, la hoja de estilos esconde la app y deja solo este nodo. */
function obtenerRaiz() {
  let raiz = document.getElementById('informe-print');
  if (!raiz) {
    raiz = document.createElement('div');
    raiz.id = 'informe-print';
    document.body.append(raiz);
  }
  return raiz;
}

/* Fecha larga y horario del evento, para el encabezado.
   "Sábado 12 de julio de 2026 · 20:14 – 01:38"

   Hora en 24h (hour12:false): el "08:14 p. m." de la caja funciona en
   pantalla, pero en un documento formal el reloj de 24h se lee más
   limpio y sin ambigüedad. Se capitaliza solo la primera letra —el
   locale devuelve "sábado" en minúscula— en vez de con CSS, que
   capitalizaría también "De" y "P. M.". */
function encabezadoFecha(turno) {
  const abierto = new Date(turno.openedAt);
  const fecha = abierto.toLocaleDateString('es-CL', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
  });
  const hora = (d) => d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });
  const texto = turno.closedAt
    ? `${fecha} · ${hora(abierto)} – ${hora(new Date(turno.closedAt))}`
    : `${fecha} · desde las ${hora(abierto)}`;
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/* Encabezado común a cada hoja: la marca chica arriba, y debajo el título
   de la hoja con el evento. Repetirlo en cada página es a propósito: una
   hoja suelta —la que le llega a una banda— tiene que decir de qué evento
   es sin depender de las otras. */
function cabeceraHoja(turno, rotulo, subtitulo) {
  const titulo = turno.title || encabezadoFecha(turno);
  return el('header', { class: 'informe-cabecera' }, [
    el('div', { class: 'informe-marca' }, [
      el('span', { class: 'informe-marca-colectivo', text: 'Colectivo Doblecara' }),
      el('span', { class: 'informe-marca-rotulo', text: rotulo }),
    ]),
    el('h1', { class: 'informe-titulo', text: titulo }),
    el('p', { class: 'informe-subtitulo', text: subtitulo ?? encabezadoFecha(turno) }),
  ]);
}

/* Una fila de "etiqueta ......... monto", el renglón con el que se arman
   el arqueo y los subtotales. 'clase' permite marcar el total o una
   alerta sin repetir la estructura. */
function renglon(etiqueta, monto, { clase = '', signo = false } = {}) {
  const texto = signo && monto > 0 ? '+' + formatearCLP(monto) : formatearCLP(monto);
  return el('div', { class: 'informe-renglon' + (clase ? ' ' + clase : '') }, [
    el('span', { class: 'informe-renglon-etiqueta', text: etiqueta }),
    el('span', { class: 'informe-renglon-monto', text: texto }),
  ]);
}

/* ------------------------------------------------------------
   HOJA 1 — Arqueo de caja
   ------------------------------------------------------------ */
function hojaArqueo(turno, resumen) {
  const cerrado = !!turno.closedAt;
  const dif = turno.difference ?? 0;

  // Tres números de un vistazo, arriba de todo.
  const metricas = el('div', { class: 'informe-metricas' }, [
    metrica('Vendido', formatearCLP(resumen.totalVendido)),
    metrica('Ventas', String(resumen.ventas.length)),
    cerrado
      ? metrica('Diferencia de caja', (dif > 0 ? '+' : '') + formatearCLP(dif), dif !== 0 ? 'informe-alerta' : '')
      : metrica('Estado', 'Abierto'),
  ]);

  // El arqueo: de dónde sale el efectivo esperado, sin número mágico.
  const arqueo = el('section', { class: 'informe-seccion' }, [
    tituloSeccion('Arqueo de caja'),
    renglon('Efectivo inicial', turno.openingFloat),
    renglon('+ Cobrado en efectivo', resumen.efectivoCobrado),
    // El signo va en la etiqueta, no en el monto: así se evita el "$-0"
    // cuando no hubo ninguna devolución en efectivo.
    renglon('− Devuelto en efectivo', resumen.efectivoDevuelto),
    renglon(cerrado ? 'Debía haber' : 'Debería haber', resumen.efectivoEsperado, { clase: 'informe-renglon-total' }),
    cerrado ? renglon('Se contó', turno.countedCash ?? 0) : null,
    cerrado ? renglon('Diferencia', dif, { clase: 'informe-renglon-total' + (dif !== 0 ? ' informe-alerta' : ''), signo: true }) : null,
  ].filter(Boolean));

  // Desglose por medio de pago: cobrado, devuelto y neto de cada uno.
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

  // Cierre de inventario, en una línea: qué cuadró y qué no.
  const stock = turno.closingStock ?? [];
  const descuadres = stock.filter((s) => s.diferencia !== 0);
  const inventario = stock.length
    ? el('section', { class: 'informe-seccion' }, [
        tituloSeccion('Inventario al cerrar'),
        descuadres.length === 0
          ? el('p', { class: 'informe-nota', text: `Las ${stock.length} tallas contadas cuadraron con lo esperado.` })
          : el('div', {}, [
              el('p', { class: 'informe-nota', text: `${stock.length - descuadres.length} de ${stock.length} tallas cuadraron. Estas no:` }),
              el('table', { class: 'informe-tabla' }, [
                el('thead', {}, el('tr', {}, [
                  el('th', { text: 'Producto' }),
                  el('th', { text: 'Talla' }),
                  el('th', { class: 'num', text: 'Esperado' }),
                  el('th', { class: 'num', text: 'Contado' }),
                  el('th', { class: 'num', text: 'Dif.' }),
                ])),
                el('tbody', {}, descuadres.map((s) => el('tr', {}, [
                  el('td', { text: s.productName }),
                  el('td', { text: s.talla }),
                  el('td', { class: 'num', text: String(s.esperado) }),
                  el('td', { class: 'num', text: String(s.contado) }),
                  el('td', { class: 'num informe-alerta', text: (s.diferencia > 0 ? '+' : '') + s.diferencia }),
                ]))),
              ]),
            ]),
      ])
    : null;

  const anuladas = resumen.anuladas.length
    ? el('p', { class: 'informe-nota', text: `${resumen.anuladas.length} venta(s) anulada(s) por ${formatearCLP(resumen.totalAnulado)}. La plata entró igual y por eso suma al arqueo; lo devuelto se descuenta aparte.` })
    : null;

  return el('div', { class: 'informe-hoja' }, [
    cabeceraHoja(turno, 'Arqueo de caja'),
    metricas,
    arqueo,
    medios,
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

/* ------------------------------------------------------------
   HOJAS POR BANDA — lo que se le manda a cada banda
   ------------------------------------------------------------
   Se arma solo con las ventas ACTIVAS (las anuladas no vendieron nada),
   igual que el por-banda.csv. Cada línea del snapshot ya trae el nombre
   de la banda, el producto, la talla y el precio unitario de cuando se
   vendió, así que no hace falta consultar el catálogo —que además pudo
   cambiar después. */
function agruparPorBanda(resumen) {
  const bandas = new Map();   // bandName -> { total, unidades, lineas: Map }

  for (const venta of resumen.ventas) {
    for (const item of venta.items ?? []) {
      const banda = item.bandName ?? 'Sin banda';
      const b = bandas.get(banda) ?? { total: 0, unidades: 0, lineas: new Map() };

      const talla = (item.variantDescription ?? 'Única').replace(/^Talla\s+/, '');
      // Se separa por precio además de producto+talla: si el precio cambió
      // a mitad de evento, cada precio es una línea distinta y clara, en vez
      // de un "precio unitario" ambiguo que no cuadra con el subtotal.
      const clave = `${item.productName}|${talla}|${item.unitPrice}`;
      const linea = b.lineas.get(clave) ?? {
        producto: item.productName, talla, precio: item.unitPrice, unidades: 0, subtotal: 0,
      };
      linea.unidades += item.quantity;
      linea.subtotal += item.unitPrice * item.quantity;
      b.lineas.set(clave, linea);

      b.unidades += item.quantity;
      b.total += item.unitPrice * item.quantity;
      bandas.set(banda, b);
    }
  }
  return bandas;
}

function hojaBanda(turno, nombreBanda, datos) {
  // Orden estable: por producto y después por talla.
  const lineas = [...datos.lineas.values()]
    .sort((a, b) => a.producto.localeCompare(b.producto, 'es') || a.talla.localeCompare(b.talla, 'es'));

  return el('div', { class: 'informe-hoja' }, [
    cabeceraHoja(turno, 'Ventas por banda'),
    el('div', { class: 'informe-metricas' }, [
      metrica('Banda', nombreBanda),
      metrica('Unidades', String(datos.unidades)),
      metrica('Total bruto', formatearCLP(datos.total)),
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
          el('td', { text: l.producto }),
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
    el('p', { class: 'informe-nota', text: 'Total bruto de la merch de esta banda vendida en el evento. El reparto según el acuerdo se calcula aparte.' }),
  ]);
}

/* ------------------------------------------------------------
   HOJAS FINALES — todas las ventas, en orden cronológico
   ------------------------------------------------------------
   Incluye las anuladas, marcadas: el registro tiene que mostrar que la
   venta existió y se anuló, no borrarla. El N° sale del orden cronológico,
   igual que en el ventas.csv, así una y otra salida se pueden cruzar. */
function hojaVentas(turno, resumen) {
  const lista = [...resumen.todas].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const cuerpo = lista.length
    ? el('div', { class: 'informe-ventas' }, lista.map((venta, i) => filaVenta(venta, i + 1)))
    : el('p', { class: 'informe-vacio', text: 'No hubo ventas en este evento.' });

  return el('div', { class: 'informe-hoja' }, [
    cabeceraHoja(turno, 'Registro de ventas'),
    // 'larga' porque esta sección puede medir varias páginas: se deja
    // partir a propósito (ver css/informe.css).
    el('section', { class: 'informe-seccion informe-seccion-larga' }, [
      tituloSeccion(`Todas las ventas (${lista.length})`),
      cuerpo,
    ]),
  ]);
}

function filaVenta(venta, numero) {
  // 24h, igual que el encabezado: un documento con dos formatos de hora
  // se lee peor. (La caja en pantalla usa 12h, pero eso es otra cosa.)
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
      venta.voidedAt ? el('span', { class: 'informe-venta-chip', text: 'ANULADA' }) : null,
      el('span', { class: 'informe-venta-total num', text: formatearCLP(venta.total) }),
    ].filter(Boolean)),
    ...items,
    venta.voidedAt
      ? el('div', { class: 'informe-venta-devuelto', text: 'Devuelto: ' + (venta.refunds ?? []).map((r) => `${ventas.etiquetaPago(r.method)} ${formatearCLP(r.amount)}`).join(' · ') })
      : null,
  ].filter(Boolean));
}

/* ------------------------------------------------------------
   Armado y disparo
   ------------------------------------------------------------ */
function construirInforme(turno, resumen) {
  const bandas = agruparPorBanda(resumen);
  const hojasBanda = [...bandas.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'es'))
    .map(([nombre, datos]) => hojaBanda(turno, nombre, datos));

  // El pie va DENTRO de la última hoja, no suelto después: suelto quedaría
  // sobre el telón oscuro (invisible) y, al imprimir, podría empujar una
  // página en blanco. Adentro cierra la hoja del registro de ventas.
  const ultima = hojaVentas(turno, resumen);
  ultima.append(el('footer', { class: 'informe-pie' }, [
    el('span', { text: 'Caja Doblecara' }),
    el('span', { text: `Informe generado el ${fechaLocal()}` }),
  ]));

  return el('div', { class: 'informe' }, [
    hojaArqueo(turno, resumen),
    ...hojasBanda,
    ultima,
  ]);
}

/* ------------------------------------------------------------
   Vista previa: mostrar, imprimir, cerrar
   ------------------------------------------------------------ */

function cerrarInforme() {
  document.documentElement.classList.remove('informe-abierto');
  document.getElementById('informe-print')?.replaceChildren();
  document.removeEventListener('keydown', alTeclado);
}

// Escape cierra la preview, como en cualquier diálogo a pantalla completa.
function alTeclado(evento) {
  if (evento.key === 'Escape') cerrarInforme();
}

/* Arma las hojas y abre la vista previa a pantalla completa. La clase en
   <html> es la que enciende el telón (css/informe.css) y, al imprimir,
   esconde la app para que solo salgan las hojas. Guardar el PDF es el
   window.print() del botón; cerrar la saca. No se cierra sola tras
   imprimir: uno puede querer volver a guardar o revisar. */
export async function abrirInformeDeEvento(turno) {
  const resumen = await turnos.resumenTurno(turno);
  const raiz = obtenerRaiz();

  const barra = el('div', { class: 'informe-barra' }, [
    el('span', { class: 'informe-barra-titulo', text: 'Vista previa del informe' }),
    el('div', { class: 'informe-barra-acciones' }, [
      el('button', { class: 'btn btn-primary', text: 'Guardar como PDF', onclick: () => window.print() }),
      el('button', { class: 'btn', text: 'Cerrar', onclick: cerrarInforme }),
    ]),
  ]);

  raiz.replaceChildren(barra, construirInforme(turno, resumen));
  document.addEventListener('keydown', alTeclado);
  document.documentElement.classList.add('informe-abierto');
  raiz.scrollTop = 0;
}
