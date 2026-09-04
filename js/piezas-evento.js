/* ============================================================
   PIEZAS-EVENTO.JS — Bloques compartidos de un evento
   ------------------------------------------------------------
   El resumen de un evento, su desglose de efectivo y su lista de
   ventas se muestran en dos lugares:

     - Durante la venta, sobre el evento abierto (editable: se puede
       anular una venta, corregir el efectivo inicial).
     - Al revisar un evento pasado, en solo lectura.

   Son los mismos bloques con distintos permisos, así que viven acá
   una sola vez y cada pantalla decide qué habilita. Duplicarlos
   habría significado que un arreglo en uno se olvidara en el otro.

   Acá vive también **cómo se arma la pantalla entera** (cargarEvento y
   bloquesDeEvento, al final). Cuando cada vista elegía sus bloques y
   pedía sus datos por su cuenta, lo compartido eran las piezas pero no
   el orden ni la carga: agregar un bloque al evento en curso y olvidarlo
   en el detalle —o al revés— era cuestión de tiempo. Ahora las dos
   pantallas llaman a la misma función y se diferencian en un flag.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as ventas from './ventas.js';
import * as movimientos from './movimientos.js';
import * as ajustes from './ajustes.js';
import * as turnos from './turnos.js';
import * as bandas from './bandas.js';
import * as dispositivo from './dispositivo.js';

/* Clase con el tono de una banda, para pintarla del mismo color que en
   la caja. Estos bloques trabajan sobre snapshots —una venta o un
   movimiento guardan el NOMBRE de la banda—, así que el tono se busca
   por nombre. Una banda borrada del catálogo ya no tiene tono y se
   queda sin clase: el nombre se ve como antes. */
export function claseTono(tonos, nombre) {
  const tono = tonos.get(nombre);
  return tono ? ` tono-${tono}` : '';
}

/* ------------------------------------------------------------
   Movimientos: qué se tocó del catálogo durante el evento
   ------------------------------------------------------------
   Es la contracara del conteo final. Si al cerrar faltan tres poleras,
   acá se ve si alguien "las arregló" bajando el stock a mitad del
   evento, y con qué explicación.

   Se muestra igual en el evento en curso y en uno pasado: es un
   registro, no un formulario. Nunca se edita ni se borra.

   Y desde el §11.3.d lo mira una tercera pantalla: la pestaña Catálogo,
   con lo que se tocó FUERA de un evento. Por eso los textos llegan de
   afuera. La lista es la misma cosa —las mismas líneas, con el mismo
   antes y después— y lo único que cambia es de qué está contando la
   historia: de una noche o del catálogo del sello entre dos noches.
   ------------------------------------------------------------ */
export function bloqueMovimientos(lista, {
  tonos = new Map(),
  titulo = 'Movimientos del evento',
  ayuda = 'Cambios de stock y de precio hechos con el evento abierto.',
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

  /* Qué clase de número es el que cambió. PRECIO es plata, obvio; el
     ALTA también, porque su 'hasta' es el precio con el que entró el
     producto (movimientos.registrarAlta). Lo demás son unidades. */
  const esMonto = m.tipo === 'PRECIO' || m.tipo === 'ALTA';
  const comoValor = (x) => (esMonto ? formatearCLP(x) : String(x));

  /* El "de X a Y" es lo que hace auditable la línea: sin el valor
     anterior, un movimiento solo dice que algo pasó, no qué cambió.

     Pero un ALTA no tiene valor anterior —el producto no existía— y
     escribir la flecha igual mostraba "null → 15000", que no es un lado
     vacío sino una palabra de programador en una pantalla que lee
     cualquiera. Cuando falta un extremo se muestra el otro y nada más.
     Se veía poco mientras la bitácora vivía solo adentro de un evento;
     desde que el registro se escribe siempre (§11.3.d), un alta de
     catálogo es de lo primero que aparece. */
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

/* ------------------------------------------------------------
   Resumen: lo vendido y el desglose por medio de pago
   ------------------------------------------------------------ */
export function bloqueResumen(turno, resumen, { titulo } = {}) {
  const abierto = !turno.closedAt;
  const hora = new Date(turno.openedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });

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
      el('h3', { class: 'form-titulo', text: titulo ?? (abierto ? `Evento abierto desde las ${hora}` : 'Resumen del evento') }),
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

    /* Las dos clases de anulación van en líneas separadas: una movió
       dinero y la otra no, y juntarlas en un solo número era exactamente
       lo que hacía ilegible el registro. */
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

/* ------------------------------------------------------------
   Ventas por banda: cuánto vendió (bruto) la merch de cada una
   ------------------------------------------------------------
   Es lo primero que se pregunta después de un evento —cuánto le toca a
   cada banda— y antes no aparecía en ninguna pantalla: había que sacar
   la salida del evento para verlo. No es "lo que le corresponde": el
   reparto según el trato se hace aparte, la caja no lleva comisiones de
   banda (ver CLAUDE.md). Lo único que sí se descuenta es la comisión de
   la tarjeta, que no es un reparto sino dinero que nunca entró a la caja.

   Las columnas de comisión aparecen solo si hay comisión. Con 0% —o sin
   ninguna venta con tarjeta— la tabla queda igual que antes: banda,
   unidades y total, sin dos columnas de ceros.
   ------------------------------------------------------------ */
export function bloquePorBanda(resumen, { pctComision = 0, tonos = new Map() } = {}) {
  // 'deBandas' y no 'bandas': el módulo de bandas se importa arriba.
  const deBandas = resumen.porBanda ?? [];
  // Sin ventas activas no hay nada que liquidar: el bloque no se dibuja.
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
        // El porcentaje va en el encabezado: es la explicación entera de
        // la columna, y ahí se lee sin un párrafo aparte.
        conComision ? el('th', { class: 'num', text: `Comisión (${ajustes.formatearPorcentaje(pctComision)})` }) : null,
        conComision ? el('th', { class: 'num', text: 'A repartir' }) : null,
      ].filter(Boolean))),
      el('tbody', {}, filas.map((b) => el('tr', {}, [
        // Mismo tono que en la caja: la fila se encuentra sin leerla.
        el('td', { class: 'banda-nombre' + claseTono(tonos, b.bandName), text: b.bandName }),
        el('td', { class: 'num', text: String(b.unidades) }),
        el('td', { class: 'num' + (conComision ? '' : ' fuerte'), text: formatearCLP(b.total) }),
        conComision ? el('td', { class: 'num', text: b.comision > 0 ? '−' + formatearCLP(b.comision) : '—' }) : null,
        conComision ? el('td', { class: 'num fuerte', text: formatearCLP(b.total - b.comision) }) : null,
      ].filter(Boolean)))),
    ]),
  ]);
}

/* ------------------------------------------------------------
   Una fila del inventario: la talla a la izquierda, sus números
   ------------------------------------------------------------
   La comparten las tres pantallas que muestran stock talla por talla:
   el resultado del cierre, el detalle de un evento y el inventario
   completo de acá abajo. Las etiquetas de los números cambian según
   qué se está mirando —"esperado/contado" cuando se audita un conteo,
   "al abrir/al cerrar" cuando se mira el evento entero—, así que
   llegan armadas de afuera: la fila solo sabe dibujarlas.

   Sin diferencia no se dibuja el número de la derecha. En una lista de
   descuadres nunca es cero; en el inventario completo lo es casi
   siempre, y cuarenta "+0" seguidos esconderían justamente los tres
   que no lo son.
   ------------------------------------------------------------ */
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

/* ------------------------------------------------------------
   Inventario del evento: qué había al abrir y qué quedó al cerrar
   ------------------------------------------------------------
   La tarjeta contesta dos preguntas distintas, y por eso tiene dos
   partes:

   - Qué talla NO cuadró. Es la que pide una acción —hay que averiguar
     qué pasó con esas tres poleras—, así que va arriba y a la vista.
     Era lo único que este bloque mostraba.
   - Qué se llevó y qué quedó, sin comparar nada. El dato estaba
     guardado desde el primer día —abrirTurno fotografía el catálogo
     entero, ver turnos.js— y no se mostraba en ninguna pantalla: para
     saber cuántas poleras habían salido de la casa había que abrir el
     respaldo .json a mano.

   La lista completa arranca plegada y se despliega en el lugar, sin
   repintar (por eso el hidden se toca a mano y no hay estado que
   guardar en ninguna parte). Son cuarenta o cincuenta tallas: abiertas
   por defecto empujarían el arqueo fuera de la pantalla, y el arqueo
   se mira siempre mientras que esto solo a veces.

   Con el evento todavía abierto no hay conteo, así que queda la
   segunda mitad sola: lo que se montó esta noche. Antes ahí el bloque
   directamente no se dibujaba.
   ------------------------------------------------------------ */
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

  const plegado = `Ver las ${completo.length} tallas del evento`;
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

/* ------------------------------------------------------------
   Efectivo en la caja: de dónde sale el número esperado
   ------------------------------------------------------------
   Se muestra el desglose completo para que no sea un número mágico:
   inicial + lo cobrado en efectivo − lo devuelto en efectivo.

   El inicial es siempre de solo lectura, incluso con el evento abierto:
   se declara una vez al abrir y de ahí en más es un hecho consumado,
   igual que el resto de la apertura. Si se pudiera tocar durante la
   venta, el arqueo del cierre dejaría de comparar contra lo que
   realmente entró a la caja. */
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

    // Si el evento ya cerró, mostramos cómo terminó.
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

/* ------------------------------------------------------------
   Lista de ventas
   ------------------------------------------------------------
   Componente con estado propio: qué filas están desplegadas y cuál
   se está anulando. Si no recibe 'alAnular', se comporta en solo
   lectura — que es como se ve un evento ya cerrado.

   'alCambiar' es el aviso a la pantalla de que hay que repintar.

   ------------------------------------------------------------
   TODOS VEN TODAS; ANULA EL EQUIPO QUE COBRÓ (§4.17)
   ------------------------------------------------------------
   Con dos cajas en el mismo evento, la lista muestra el historial
   completo y cada línea lleva la marca de quién la registró. Las dos
   cosas van juntas y ninguna sirve sola: ver todo es lo que hace que el
   evento sea uno solo —cualquiera puede contestar "sí, eso se cobró a
   las 23:40"—, y anular solo lo propio es lo que evita que alguien
   devuelva plata de un cobro que no hizo, con un cajón que no está
   mirando.

   La marca va como TEXTO y nunca como color. En esta app una sola
   familia recibe tono propio, las bandas; si los equipos también
   tuvieran color, "color = banda" dejaría de significar algo.

   Y solo aparece cuando hay más de un equipo en la lista. Con una caja
   sola, repetir cuarenta veces el nombre del único notebook que hay es
   ruido — la marca contesta una pregunta que nadie se está haciendo.

   El bloqueo es absoluto y deja un caso sin salida: si el equipo que
   cobró se quedó sin batería y el cliente vuelve a devolver, esa venta
   no se puede anular desde acá. Se acepta a sabiendas; la plata se
   devuelve a mano (§4.17).
   ------------------------------------------------------------ */
export function crearListaVentas({ alAnular = null, alCambiar } = {}) {
  const estado = {
    expandidas: new Set(),
    anulandoId: null,
    // Qué pasó con la venta que se está anulando. null = todavía no se
    // eligió, que es la primera pantalla del formulario.
    motivo: null,
    // Cómo se devuelve: entero en un medio (lo habitual) o dividido.
    modoDevolucion: 'simple',
    metodoDevolucion: ventas.DEVOLUCIONES[0].valor,
    montosDevolucion: {},
  };

  const soloLectura = alAnular === null;

  /* Quién es este equipo, y si hace falta decirlo. Se guardan al pintar
     porque fila() los mira una vez por venta y no tiene sentido
     recalcular lo mismo cuarenta veces. */
  let esteEquipo = null;
  let variosEquipos = false;

  function nodo(resumen, opciones = {}) {
    esteEquipo = opciones.esteEquipo ?? null;
    /* Un evento tiene más de un equipo si alguna venta vino marcada con
       otro. Las ventas viejas no tienen marca —son de antes del §4.17—
       y no cuentan como un equipo distinto: son de éste. */
    variosEquipos = resumen.todas.some((v) => v.deviceId && v.deviceId !== esteEquipo);

    if (resumen.todas.length === 0) {
      return el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Ventas' }),
        el('p', { class: 'ayuda', text: 'Todavía no hay ventas en este evento.' }),
      ]);
    }
    /* "Registro de ventas" y no "Ventas del evento": en la pantalla de
       Ventas ese es el título de la página entera, y la tarjeta repetía
       palabra por palabra el encabezado que tenía tres centímetros arriba. */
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

    /* Anulando: el formulario va DEBAJO de su venta, no en lugar de ella.
       Cuando la reemplazaba, la fila desaparecía de la lista justo cuando
       hay que mirarla —la hora y los medios son lo que confirma que es
       esa y no la de al lado—, y solo quedaba el monto repetido en el
       título del formulario. */
    const anulando = estado.anulandoId === venta.id;

    const abierta = estado.expandidas.has(venta.id);

    const esError = ventas.esErrorDeRegistro(venta);

    /* Una venta sin marca es de este equipo: son las anteriores al
       §4.17 y las de un sello con una sola caja. Leerlas como ajenas
       dejaría sin botón de anular a todo lo que se vendió hasta hoy. */
    const propia = !venta.deviceId || venta.deviceId === esteEquipo;

    return el('li', { class: `venta-item${venta.voidedAt ? ' anulada' : ''}${anulando ? ' anulando' : ''}` }, [
      el('div', { class: 'venta-fila' }, [
        el('button', {
          class: 'venta-toggle', 'aria-expanded': String(abierta),
          onclick: () => { abierta ? estado.expandidas.delete(venta.id) : estado.expandidas.add(venta.id); alCambiar(); },
        }, [
          el('span', { class: 'venta-chevron', 'aria-hidden': 'true', text: abierta ? '⌄' : '›' }),
          /* span y no div: un <button> solo puede contener contenido de
             tipo texto. El div funcionaba igual en la práctica, pero es
             HTML inválido — el CSS ya los pone en flex, así que no cambia
             nada visualmente. */
          el('span', { class: 'venta-datos' }, [
            el('span', { class: 'venta-cabeza' }, [
              el('span', { class: 'venta-hora', text: hora }),
              el('span', { class: 'precio venta-monto', text: formatearCLP(venta.total) }),
            ]),
            el('span', { class: 'fila-sub', text: medios }),
            /* La marca del equipo, cuando hay más de uno. Va en el
               renglón chico, con los medios de pago: es un dato de
               contexto y no el protagonista de la fila. */
            variosEquipos
              ? el('span', { class: 'fila-sub venta-equipo', text: propia ? 'Este equipo' : (venta.deviceName || 'Otro equipo') })
              : null,
            (venta.refunds ?? []).length
              ? el('span', { class: 'fila-sub', text: 'Devuelto: ' + venta.refunds.map((r) => `${ventas.etiquetaPago(r.method)} ${formatearCLP(r.amount)}`).join(' · ') })
              : null,
          ]),
        ]),
        /* A la derecha de cada fila va una sola cosa: el estado si la venta
           está anulada, o el botón para anularla si no. Antes el chip vivía
           adentro, pegado al monto, y en una lista de anuladas —el detalle
           de un evento, que no tiene botón— la columna derecha quedaba
           entera vacía con los chips flotando por la mitad. El chip dice
           cuál de las dos anulaciones fue: una movió dinero y la otra dice
           que la venta nunca ocurrió. */
        venta.voidedAt
          ? el('span', { class: 'chip chip-anulada', text: esError ? 'Por error' : 'Devuelta' })
          /* Sin botón en las ajenas, y sin nada en su lugar: un botón
             apagado invitaría a apretarlo y a buscar por qué no anda.
             Lo que explica el hueco es la marca del renglón de arriba —
             esta venta la cobró otra caja, así que se anula allá. */
          : (soloLectura || anulando || !propia ? null : el('button', {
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

  /* Anular arranca con una pregunta, no con un formulario.
     ------------------------------------------------------------
     "¿Qué pasó?" es la decisión que se está tomando en la cabeza antes
     de apretar el botón, y de la respuesta depende si hay dinero que
     mover. Antes se asumía siempre que el cliente había devuelto, así
     que un doble click obligaba a declarar una devolución que nunca
     salió del cajón (ver ventas.MOTIVOS_ANULACION).

     Un error de registro se resuelve acá mismo, en un click: no hay
     nada más que preguntar. Solo la devolución sigue al formulario. */
  // Deja el formulario como recién abierto. Sin repintar: quien la llama
  // decide si sigue mostrando algo o si cierra.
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
          // Guarda de re-entrada: la corrección se ejecuta en este click,
          // sin pantalla intermedia donde el botón se recree.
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

    /* El título ya no repite el monto: la venta quedó justo arriba, con su
       hora y sus medios, que es más de lo que el monto solo decía. */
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

  /* Cómo se le devuelve el dinero al cliente.
     ------------------------------------------------------------
     Mismo gesto que el cobro en la caja: los medios como toggle, todo
     el total en el que se elija, y dividir es un enlace aparte. Casi
     todas las devoluciones son enteras en un solo medio; cuando los dos
     montos estaban siempre a la vista, la operación normal obligaba a
     tipear un número que la app ya sabía. La tarjeta no está porque esa
     devolución no se hace desde la caja. */
  function formDevolucion(venta) {
    const mixto = estado.modoDevolucion === 'mixto';

    const sumaMixta = () => ventas.DEVOLUCIONES.reduce((s, p) => s + (Number(estado.montosDevolucion[p.valor]) || 0), 0);

    /* El botón va antes que el resto porque el modo dividido lo habilita
       y lo deshabilita en vivo mientras se tipea, sin repintar (repintar
       le sacaría el foco al input). */
    /* Sin btn-sm, a diferencia de Cancelar: son la acción y la salida, no
       dos botones iguales. La jerarquía la da el tamaño, porque el color
       ya está tomado —el rojo dice "esto es destructivo", no "esto es lo
       principal"— y dos rojos del mismo porte se leen como una elección
       entre dos cosas parecidas. */
    const confirmar = el('button', {
      class: 'btn btn-peligro', type: 'button', text: 'Confirmar anulación',
      onclick: () => {
        /* Se apaga en el acto y no se vuelve a encender: la anulación
           reemplaza este formulario por la lista repintada, así que este
           botón ya no existe después. Sin esto, un doble click mandaba
           dos anulaciones de la misma venta. */
        confirmar.disabled = true;

        const refunds = mixto
          ? ventas.DEVOLUCIONES
              .map((p) => ({ method: p.valor, amount: Number(estado.montosDevolucion[p.valor]) || 0 }))
              .filter((r) => r.amount > 0)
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

  /* Un solo medio: el total entero va ahí, así que no hay nada que sumar
     ni que validar. */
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

  /* Dividida entre medios: un monto por cada uno, y cuánto falta para
     llegar al total. Igual que el pago mixto de la caja, el "Falta/Sobra"
     y el botón se actualizan al tipear sin repintar. */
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
      const input = el('input', {
        type: 'number', class: 'input input-num', min: 0, step: 100,
        value: estado.montosDevolucion[p.valor] ?? '', placeholder: '0',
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

/* ============================================================
   LA PANTALLA DE UN EVENTO, ARMADA UNA SOLA VEZ
   ------------------------------------------------------------
   Las dos pantallas que muestran un evento —la de Ventas, sobre el que
   está abierto, y el detalle de uno pasado— son la misma pantalla con
   distintos bloques. Compartían las piezas pero cada una elegía cuáles
   poner, en qué orden, y pedía sus datos por su cuenta; con eso, sumar
   un bloque en una y olvidarlo en la otra era cuestión de tiempo.
   ============================================================ */

/* Todo lo que necesita cualquiera de las dos pantallas, de una vez.
   Que la carga sea única importa tanto como que lo sea el armado: si
   cada vista pidiera lo suyo, un bloque nuevo funcionaría en una
   pantalla y aparecería vacío en la otra. */
export async function cargarEvento(turno) {
  return {
    turno,
    resumen: await turnos.resumenTurno(turno),
    movimientos: await movimientos.listarDeTurno(turno.id),
    /* Los tonos salen del catálogo de HOY, no del evento: una banda que
       sigue existiendo se ve del mismo color acá que en la caja, y una
       borrada se queda sin tono. */
    tonos: bandas.tonosPorNombre(await bandas.listarBandas()),
    // La que rige para este evento: la suya, o la última usada si
    // todavía no se decidió ninguna.
    pctComision: await turnos.comisionDeTurno(turno),
    /* Quién es este equipo (§4.17). Lo necesita la lista de ventas para
       dos cosas que van juntas: mostrar la marca de quién registró cada
       una, y ofrecer Anular solo en las propias.

       Llega por acá y no lo pregunta la lista porque saberlo es
       asincrónico y dibujar no lo es. Este es el lugar donde ya se
       espera todo lo que la pantalla va a necesitar. */
    esteEquipo: await dispositivo.idDeEsteEquipo(),
  };
}

/* Los bloques, en orden.

   'revision' es la diferencia entre las dos pantallas, y no es el estado
   del evento: se puede estar revisando uno abierto. Mientras se vende
   interesa lo que está pasando —cuánto entró, cuánto hay en el cajón,
   qué se vendió—; al revisar, además, cómo se reparte. Por eso el
   desglose por banda no aparece durante la venta: sería una tarjeta para
   mirar en un momento en el que no se mira nada.

   El inventario sí aparece en las dos, y hasta hace poco no: cuando el
   bloque mostraba únicamente los descuadres del cierre, durante el
   evento no tenía nada que decir —el conteo todavía no existe—, así que
   'revision' lo tapaba de puro trámite. Ahora muestra también lo que se
   montó al abrir, que es un dato que se busca justo mientras se vende
   ("¿cuántas M traje?"), y llega plegado: cuesta un renglón.

   'comision' llega armado desde afuera porque es el único bloque con
   estado propio (lo que se está tecleando) y con permiso de escritura.
   Acá entra ya hecho, o null. */
export function bloquesDeEvento(datos, { listaVentas, revision = false, comision = null } = {}) {
  const { turno, resumen, movimientos: movs, tonos, pctComision, esteEquipo } = datos;

  return [
    bloqueResumen(turno, resumen),
    revision ? bloquePorBanda(resumen, { pctComision, tonos }) : null,
    comision,
    bloqueEfectivo(turno, resumen),
    bloqueInventario(turno, { tonos }),
    listaVentas.nodo(resumen, { esteEquipo }),
    bloqueMovimientos(movs, { tonos }),
  ].filter(Boolean);
}
