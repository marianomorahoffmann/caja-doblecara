/* ============================================================
   INFORME.JS — El evento en una hoja, para imprimir o mandar en PDF
   ------------------------------------------------------------
   Es la única salida del evento pensada para LEER y MANDAR: un
   documento ya armado, que no requiere procesar nada. La otra salida,
   el respaldo .json (js/exportar.js), no se lee: se guarda por si hay
   que restaurar.

   No generamos el PDF nosotros. Armamos las hojas en HTML, las mostramos
   como VISTA PREVIA a pantalla completa (para que se vean tal cual van a
   salir) y, con el botón "Guardar como PDF", disparamos window.print():
   el navegador abre su diálogo y la persona elige guardar en PDF. Es un
   PDF de verdad (texto seleccionable, pesa unos pocos KB) y no cuesta ni
   una dependencia: encaja con la regla de cero librerías en runtime.
   Una librería PDF habría que empaquetarla local, pesa cientos de KB y
   hay que mantenerla; el motor de impresión ya viene en Chrome.

   El documento está pensado por DESTINATARIO, no como un bloque único:
     - Hoja 1: el arqueo de caja, con el desglose por medio de pago.
       Es la que se queda quien maneja el dinero.
     - Hoja 2: el inventario completo, talla por talla. Es la contracara
       de la anterior —una cuenta el dinero y la otra la mercadería— y
       se usa cargando la camioneta de vuelta.
     - Una hoja por banda: cuánto vendió de su merch y cuánto entró por
       eso. Se le manda esa hoja a cada banda. No es "lo que le
       corresponde": la caja no lleva comisiones de banda a propósito
       —ver CLAUDE.md—, el reparto según el trato se hace aparte. Lo
       único que sí se descuenta acá es la comisión de la tarjeta
       (ajustes.js), porque no es un reparto sino dinero que nunca llegó
       a la caja: repartir sobre el bruto sería pagar con dinero ajeno.
     - Al final: el registro de todas las ventas en orden cronológico.

   Cada bloque de arriba arranca en una hoja nueva (break CSS), así el
   PDF sale con una página por destinatario y se puede mandar la que
   corresponde sin recortar nada.

   Ojo con el logo: el de la app (img/logo-apaisado.png) es arte BLANCO
   sobre transparente, pensado para el fondo negro. Sobre papel blanco
   sería invisible, así que acá la marca va como texto, no como imagen.
   ============================================================ */

import { el, formatearCLP, fechaLocal, iconoTipo } from './ui.js';
import * as turnos from './turnos.js';
import * as ventas from './ventas.js';
import * as ajustes from './ajustes.js';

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
function hojaArqueo(turno, resumen, pctComision) {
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

  /* Comisión de la tarjeta: lo que se queda el proveedor del posnet.
     Va en su propia sección, DESPUÉS del arqueo y separada de él, porque
     no toca el efectivo del cajón: ese dinero no sale de la caja, sino de
     lo que se acredita después. Mezclarla con el arqueo haría que el
     conteo no cuadre por un motivo que no tiene nada que ver.

     La base es lo COBRADO con tarjeta, no el neto: una venta con tarjeta
     que se devolvió se devolvió en efectivo o por transferencia (no se
     puede devolver a la tarjeta, ver ventas.DEVOLUCIONES), así que el
     cargo se hizo igual y la comisión se paga igual. Las registradas por
     error no están en este número: ahí no se pasó ninguna tarjeta. */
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

  /* Cierre de inventario, en una línea: qué cuadró y qué no.

     Acá va solo el titular, que es lo que le interesa a quien cuadra la
     caja; el detalle vive entero en la hoja siguiente (hojaInventario).
     La misma tabla en dos páginas del mismo documento es la forma más
     segura de que algún día digan cosas distintas. */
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

  /* Las dos clases de anulación se cuentan aparte porque significan cosas
     distintas para el arqueo: en una devolución el dinero entró y por eso
     suma al cobrado, y lo que salió se descuenta; una venta registrada por
     error no entra en ningún total, y se nombra igual para que el registro
     explique por qué hay un número de venta que no suma. */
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
   HOJA 2 — El inventario, talla por talla
   ------------------------------------------------------------
   La contracara de la hoja de arqueo: una cuenta el dinero y esta la
   mercadería. Se usa dos veces —cargando la camioneta de vuelta, y
   semanas después, cuando hay que acordarse de si esas poleras estaban
   o no estaban.

   Muestra el inventario COMPLETO y no solo lo que no cuadró, que es lo
   único que el informe decía hasta ahora. Las dos fotos existían desde
   el primer día (turnos.abrirTurno fotografía el catálogo entero), pero
   la de la apertura no se imprimía en ninguna parte: para saber cuántas
   poleras habían salido de la casa había que abrir el respaldo .json.

   Va agrupada por banda y no con una columna "Banda" repetida en cada
   fila, porque así es como está puesta la mesa: se recorre banda por
   banda, y el nombre repetido cuarenta veces es ruido.

   La sección es 'larga' a propósito: con veinte productos la tabla mide
   más que una página, y ahí "no partir" es imposible de cumplir (ver
   css/informe.css).
   ------------------------------------------------------------ */
function hojaInventario(turno) {
  const filas = turnos.inventarioDeTurno(turno);
  if (filas.length === 0) return null;

  const cerrado = !!turno.closedAt;
  const descuadres = filas.filter((f) => f.diferencia);
  const suma = (campo) => filas.reduce((total, f) => total + (f[campo] ?? 0), 0);
  // Una talla que no existía en uno de los dos extremos: se creó o se
  // borró con el evento abierto, y su lado vacío se dibuja con un guión.
  const hayHuecos = filas.some((f) => f.inicial == null || (cerrado && f.contado == null));

  const metricas = el('div', { class: 'informe-metricas' }, [
    metrica('Tallas', String(filas.length)),
    metrica('Unidades al abrir', String(suma('inicial'))),
    cerrado ? metrica('Unidades al cerrar', String(suma('contado'))) : metrica('Estado', 'Abierto'),
    cerrado ? metrica('Descuadres', String(descuadres.length), descuadres.length ? 'informe-alerta' : '') : null,
  ].filter(Boolean));

  // Se agrupa por nombre y en orden de aparición: las filas ya vienen en
  // el orden del catálogo, así que esto solo junta las que quedaron
  // sueltas al final (las que se borraron durante el evento).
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
      // Sin diferencia no se dibuja nada: acá casi todas cuadran, y una
      // columna de "+0" escondería justamente las que no.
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
        ? el('p', { class: 'informe-nota', text: 'Un guión significa que esa talla no existía en ese momento: el producto se creó o se borró con el evento abierto. La bitácora del evento dice cuándo y por qué.' })
        : null,
    ].filter(Boolean)),
  ]);
}

/* ------------------------------------------------------------
   HOJAS POR BANDA — lo que se le manda a cada banda
   ------------------------------------------------------------
   Se arma solo con las ventas ACTIVAS: las anuladas no vendieron nada.
   Cada línea del snapshot ya trae el nombre de la banda, el producto, la
   talla y el precio unitario de cuando se vendió, así que no hace falta
   consultar el catálogo —que además pudo cambiar después. */
function agruparPorBanda(resumen) {
  /* Acá se arma SOLO el detalle línea por línea, que es lo único que
     necesita el informe y nadie más. Los totales de cada banda —bruto,
     unidades y cuánto de eso se pagó con tarjeta— salen tal cual de
     resumen.porBanda, que es de donde los toma también la pantalla de
     detalle del evento. Cuando cada uno los sumaba por su cuenta, la
     misma banda podía terminar con dos números distintos según dónde se
     la mirara, y el prorrateo de la tarjeta estaba escrito dos veces. */
  const lineasPorBanda = new Map();   // bandName -> Map(clave -> linea)

  for (const venta of resumen.ventas) {
    for (const item of venta.items ?? []) {
      const banda = item.bandName ?? 'Sin banda';
      const lineas = lineasPorBanda.get(banda) ?? new Map();

      const talla = (item.variantDescription ?? 'Única').replace(/^Talla\s+/, '');
      // Se separa por precio además de producto+talla: si el precio cambió
      // a mitad de evento, cada precio es una línea distinta y clara, en vez
      // de un "precio unitario" ambiguo que no cuadra con el subtotal.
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

  /* Alfabético, no por monto: estas hojas se reparten, y encontrar la de
     una banda en una pila ordenada por lo que vendió es incómodo. */
  return (resumen.porBanda ?? [])
    .map((banda) => ({
      ...banda,
      lineas: [...(lineasPorBanda.get(banda.bandName) ?? new Map()).values()],
    }))
    .sort((a, b) => a.bandName.localeCompare(b.bandName, 'es'));
}

function hojaBanda(turno, datos, pctComision) {
  const nombreBanda = datos.bandName;
  // Orden estable: por producto y después por talla.
  const lineas = [...datos.lineas]
    .sort((a, b) => a.producto.localeCompare(b.producto, 'es') || a.talla.localeCompare(b.talla, 'es'));

  const comision = ajustes.comisionSobre(datos.baseTarjeta, pctComision);
  const neto = datos.total - comision;

  /* De dónde sale lo que se reparte, paso a paso. Solo aparece si hubo
     comisión: sin tarjeta configurada —o sin ventas con tarjeta— el bruto
     ES lo que se reparte y una sección que dice "menos $0" sobra.

     La base con tarjeta se muestra redondeada; el prorrateo puede dejar
     decimales y en un documento en pesos eso solo distrae. */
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
      // El número grande es el que la banda va a mirar: si hubo comisión,
      // el bruto no es la cifra que importa y ponerlo arriba confunde.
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
          /* El icono va en la hoja que se le manda a la banda, donde
             ordena una lista de nombres parecidos ("Polera negra",
             "Polera logo"). Las ventas de antes no guardaron el tipo:
             sin él no se dibuja nada, en vez de mentir con una caja. */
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

/* ------------------------------------------------------------
   HOJAS FINALES — todas las ventas, en orden cronológico
   ------------------------------------------------------------
   Incluye las anuladas, marcadas: el registro tiene que mostrar que la
   venta existió y se anuló, no borrarla. El N° sale del orden
   cronológico, así se puede citar una venta puntual. */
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
      // Qué clase de anulación fue: una devolvió dinero y la otra dice que
      // la venta nunca ocurrió. En el registro no pueden verse igual.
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

/* ------------------------------------------------------------
   Armado y disparo
   ------------------------------------------------------------ */
function construirInforme(turno, resumen, pctComision) {
  const hojasBanda = agruparPorBanda(resumen)
    .map((datos) => hojaBanda(turno, datos, pctComision));

  // El pie va DENTRO de la última hoja, no suelto después: suelto quedaría
  // sobre el telón oscuro (invisible) y, al imprimir, podría empujar una
  // página en blanco. Adentro cierra la hoja del registro de ventas.
  const ultima = hojaVentas(turno, resumen);
  ultima.append(el('footer', { class: 'informe-pie' }, [
    el('span', { text: 'Caja Doblecara' }),
    el('span', { text: `Informe generado el ${fechaLocal()}` }),
  ]));

  return el('div', { class: 'informe' }, [
    hojaArqueo(turno, resumen, pctComision),
    // Puede no haber ninguna: un evento sin catálogo cargado.
    hojaInventario(turno),
    ...hojasBanda,
    ultima,
  ].filter(Boolean));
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

  /* Qué porcentaje de comisión rige para ESTE informe. Un evento con el
     suyo decidido —fotografiado al cerrar, o fijado a mano después— manda:
     si la tasa cambió, el informe del evento pasado no se reescribe solo.
     Uno abierto todavía no lo tiene y usa la última comisión usada. */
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
  document.documentElement.classList.add('informe-abierto');
  raiz.scrollTop = 0;
}
