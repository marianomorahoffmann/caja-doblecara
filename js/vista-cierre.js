/* VISTA-CIERRE.JS — contar y cerrar.

   El conteo es a ciegas: se cuenta el efectivo y cada talla sin ver lo que
   la app espera, y recién al cerrar se muestran las diferencias. El stock
   no se toca: lo contado queda en el evento, para el informe. */


import { el, formatearCLP } from './ui.js';
import { conteoEfectivo, nuevoConteo, totalDe, hayAlgo, mensajeError } from './conteo-efectivo.js';
import * as turnos from './turnos.js';
import * as catalogo from './catalogo.js';
import * as informe from './informe.js';
import * as sincronizar from './sincronizar.js';
import { filaStock } from './piezas-evento.js';

// Lo que se cuenta: lo que tiene stock, lo que se llevó al abrir y lo que se
// vendió esta noche. Una talla en cero que no se llevó no es un renglón.
function soloEnJuego(arbolCatalogo, turno, resumen) {
  const traidas = new Set((turno?.openingStock ?? []).map((s) => s.variantId));
  const vendidas = new Set(
    (resumen?.todas ?? []).flatMap((v) => (v.items ?? []).map((i) => i.variantId)),
  );
  const enJuego = (v) => v.stock > 0 || traidas.has(v.id) || vendidas.has(v.id);

  return arbolCatalogo
    .map((banda) => ({
      ...banda,
      productos: banda.productos
        .map((producto) => ({ ...producto, variantes: producto.variantes.filter(enJuego) }))
        .filter((producto) => producto.variantes.length > 0),
    }))
    .filter((banda) => banda.productos.length > 0);
}

export function montarVistaCierre(contenedor, { alCerrar, alCancelar } = {}) {
  const estado = {
    efectivo: nuevoConteo(),
    conteoStock: {},
    error: null,
    resultado: null,
    cerrando: false,
    revision: 'mirando',   // 'mirando' | 'al-dia' | 'sin-senal'
  };

  let zonaRevision = null;

  let turno = null;
  let resumen = null;
  let arbol = [];
  let planas = [];

  async function refrescar() {
    if (estado.resultado) { pintar(); return; }
    turno = await turnos.turnoAbierto();
    resumen = turno ? await turnos.resumenTurno(turno) : null;
    arbol = soloEnJuego(await catalogo.arbol(turno?.id), turno, resumen);
    planas = catalogo.aplanar(arbol);
    pintar();

    if (turno) revisar().catch(() => {});
  }

  // El arqueo se calcula con la copia local: antes de contar se sincroniza,
  // para que incluya lo que vendió la otra caja.
  async function revisar() {
    estado.revision = 'mirando';
    pintarRevision();
    await sincronizar.sincronizar().catch(() => {});
    estado.revision = sincronizar.verEstado().alDia ? 'al-dia' : 'sin-senal';
    pintarRevision();
  }

  function pintarRevision() {
    if (!zonaRevision) return;
    zonaRevision.replaceChildren(bloqueRevision());
  }

  function pintar() {
    if (estado.resultado) { contenedor.replaceChildren(...vistaResultado()); return; }
    if (!turno) {
      contenedor.replaceChildren(el('p', { class: 'vacio', text: 'No hay ninguna caja abierta.' }));
      return;
    }
    contenedor.replaceChildren(...vistaConteo().filter(Boolean));
  }

  function faltantes() {
    return planas.filter((v) => String(estado.conteoStock[v.variantId] ?? '').trim() === '').length;
  }

  function vistaConteo() {
    zonaRevision = el('div');
    pintarRevision();

    const pie = el('div', { class: 'apertura-pie' });
    const btnCerrar = el('button', { class: 'btn btn-primary btn-cerrar-turno', onclick: cerrar });
    const aviso = el('p', { class: 'ayuda' });

    function actualizarPie() {
      const faltan = faltantes();
      const sinEfectivo = !hayAlgo(estado.efectivo);
      const efectivoMal = !sinEfectivo && totalDe(estado.efectivo) === null;
      btnCerrar.disabled = faltan > 0 || sinEfectivo || efectivoMal;
      btnCerrar.textContent = 'Cerrar la caja';
      aviso.textContent = sinEfectivo
        ? 'Falta anotar el efectivo contado.'
        : efectivoMal
          ? mensajeError(estado.efectivo)
          : faltan > 0
          ? (faltan === 1 ? 'Falta 1 talla por contar.' : `Faltan ${faltan} tallas por contar.`)
          : 'Todo contado. Al confirmar aparecen las diferencias.';
      aviso.className = 'ayuda' + (faltan === 0 && !sinEfectivo && !efectivoMal ? ' ayuda-ok' : '');
    }

    pie.replaceChildren(aviso, btnCerrar);
    actualizarPie();

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a la caja', onclick: () => alCancelar?.() }),
        el('h2', { text: 'Cerrar caja' }),
      ]),
      el('p', { class: 'ayuda ayuda-pantalla', text: 'Cuenta el efectivo y la merch sin mirar cuánto debería haber. Así las diferencias salen de verdad.' }),

      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,

      zonaRevision,

      el('div', { class: 'aviso-atencion' }, [
        el('strong', { text: 'Cuenta antes de escribir.' }),
        el('span', { text: ' Que haya diferencias es normal.' }),
      ]),

      conteoEfectivo(estado.efectivo, { titulo: 'Efectivo contado en la caja', alCambiar: () => actualizarPie() }),

      bloqueConteoStock(actualizarPie),
      pie,
    ];
  }

  function bloqueRevision() {
    if (estado.revision === 'mirando') {
      return el('p', { class: 'ayuda', text: 'Trayendo lo último de la cuenta…' });
    }
    if (estado.revision === 'al-dia') {
      return el('p', { class: 'ayuda ayuda-ok', text: 'Al día con la cuenta.' });
    }
    return el('p', { class: 'aviso-atencion', role: 'status',
      text: 'Sin señal: si hubo otra caja, lo que vendió puede no estar en este arqueo. Se puede cerrar igual.' });
  }

  function bloqueConteoStock(alTipear) {
    if (planas.length === 0) {
      return el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Inventario' }),
        el('p', { class: 'ayuda', text: 'No hay productos cargados: no hay nada que contar.' }),
      ]);
    }

    const grupos = arbol
      .filter((banda) => banda.productos.some((p) => p.variantes.length > 0))
      .map((banda) => el('div', { class: `conteo-banda tono-${banda.tono}` }, [
        el('h4', { class: 'conteo-banda-titulo', text: banda.name }),
        ...banda.productos
          .filter((p) => p.variantes.length > 0)
          .map((producto) => el('div', { class: 'conteo-producto' }, [
            el('div', { class: 'conteo-producto-nombre', text: producto.name }),
            el('div', { class: 'grilla-tallas' }, producto.variantes.map((variante, _i, todas) => {
              const input = el('input', {
                type: 'number', class: 'qty', min: 0, step: 1,
                value: estado.conteoStock[variante.id] ?? '',
                'aria-label': `Contado de ${producto.name}, talla ${variante.size || 'Única'}`,
              });
              input.addEventListener('input', () => {
                estado.conteoStock[variante.id] = input.value;
                alTipear();
              });
              return el('label', { class: 'grilla-talla' }, [
                todas.length > 1
                  ? el('span', { class: 'grilla-talla-label', text: variante.size || 'Única' })
                  : null,
                input,
              ].filter(Boolean));
            })),
          ])),
      ]));

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Inventario contado' }),
      el('p', { class: 'ayuda', text: 'Incluidas las que estén en cero.' }),
      ...grupos,
    ]);
  }

  async function cerrar(evento) {
    if (estado.cerrando) return;
    estado.cerrando = true;
    if (evento?.currentTarget) evento.currentTarget.disabled = true;

    const conteoFinal = planas.map((v) => ({
      variantId: v.variantId,
      contado: Number(estado.conteoStock[v.variantId]),
    }));

    try {
      await revisar();
      if (!(await confirmarSiFaltaAlgo())) return;

      const cierre = await turnos.cerrarTurno(turno.id, {
        countedCash: totalDe(estado.efectivo), conteoFinal,
      });
      estado.error = null;
      estado.resultado = cierre;
    } catch (err) {
      estado.error = err.message;
    } finally {
      estado.cerrando = false;
      pintar();
    }
  }

  async function confirmarSiFaltaAlgo() {
    if (estado.revision !== 'sin-senal') return true;
    return window.confirm('Sin señal: el arqueo se calcula con lo que hay en este equipo, y lo que haya vendido otra caja puede no estar.\n\n¿Cerrar el evento igual?');
  }

  function vistaResultado() {
    const { turno: t, resumen: r } = estado.resultado;
    const dif = t.difference ?? 0;
    const cajaCuadra = dif === 0;

    const stock = t.closingStock ?? [];
    const descuadres = stock.filter((s) => s.diferencia !== 0);
    const cuadran = stock.length - descuadres.length;
    const tonos = new Map(arbol.map((b) => [b.name, b.tono]));

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('h2', { text: 'Caja cerrada' }),
      ]),

      el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Caja' }),
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Vendido' }), el('span', { class: 'precio', text: formatearCLP(r.totalVendido) })]),
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Debía haber' }), el('span', { class: 'precio', text: formatearCLP(r.efectivoEsperado) })]),
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Se contó' }), el('span', { class: 'precio', text: formatearCLP(t.countedCash) })]),
        el('div', { class: 'linea-calculo linea-total' }, [
          el('span', { text: 'Diferencia' }),
          el('span', { class: 'precio ' + (cajaCuadra ? 'dif-ok' : 'dif-alerta'), text: (dif > 0 ? '+' : '') + formatearCLP(dif) }),
        ]),
      ]),

      r.promociones.length ? el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Promociones' }),
        ...r.promociones.map((p) => el('div', { class: 'linea-calculo' }, [
          el('span', { text: p.nombre }),
          el('span', { class: 'muted', text: p.ventas === 1 ? 'en 1 venta' : `en ${p.ventas} ventas` }),
        ])),
      ]) : null,

      stock.length ? el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Inventario' }),
        descuadres.length === 0
          ? el('p', { class: 'ayuda ayuda-ok', text: stock.length === 1 ? 'La talla contada cuadra con lo esperado.' : `Las ${stock.length} tallas contadas cuadran con lo esperado.` })
          : el('div', {}, [
              el('p', { class: 'ayuda', text: `${cuadran} de ${stock.length} tallas cuadran. Estas no:` }),
              el('ul', { class: 'lista-stock' }, descuadres.map((s) =>
                filaStock(s, tonos, [['esperado', s.esperado], ['contado', s.contado]]))),
            ]),
      ]) : null,

      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary', text: 'Informe (PDF)',
          title: 'Abrir el informe para imprimir o guardar como PDF',
          onclick: () => imprimirInforme(t),
        }),
        el('button', {
          class: 'btn', text: 'Volver a eventos',
          onclick: () => { estado.resultado = null; estado.efectivo = nuevoConteo(); estado.conteoStock = {}; alCerrar?.(); },
        }),
      ]),
    ];
  }

  function imprimirInforme(turnoCerrado) {
    informe.abrirInformeDeEvento(turnoCerrado)
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  // Mientras se muestra el resultado del cierre, nadie tiene que sacarla de ahí.
  return { refrescar, mostrandoResultado: () => Boolean(estado.resultado) };
}
