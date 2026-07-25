/* ============================================================
   VISTA-CIERRE.JS — Fase 3: cerrar el evento
   ------------------------------------------------------------
   Se cuenta lo que hay —plata e inventario— y se compara con lo que
   debería haber.

   El conteo es A CIEGAS a propósito: mientras escribes, la app no
   muestra en ninguna parte lo que espera encontrar. Si lo mostrara,
   nadie contaría: se confirmaría el número sugerido y el control no
   serviría para nada. Las diferencias aparecen recién al confirmar.

   Que aparezcan diferencias no es un fracaso. En un evento se pierden
   cosas, se regalan, se anota mal. El punto es que quede registrado.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import * as catalogo from './catalogo.js';
import * as exportar from './exportar.js';
import * as informe from './informe.js';

export function montarVistaCierre(contenedor, { alCerrar, alCancelar } = {}) {
  const estado = {
    conteoMonto: '',
    conteoStock: {},   // variantId -> texto tecleado
    error: null,
    resultado: null,   // { turno, resumen } una vez cerrado
    /* Hay un cierre en curso. Igual que en la caja: cerrar es asincrónico
       y el botón seguía clickeable mientras tanto. Acá el segundo intento
       no llegaba a hacer daño (cerrarTurno revalida contra la base), pero
       terminaba en un "El evento ya está cerrado" que no explica nada. */
    cerrando: false,
  };

  let turno = null;
  let resumen = null;
  let arbol = [];
  let planas = [];

  async function refrescar() {
    if (estado.resultado) { pintar(); return; }
    turno = await turnos.turnoAbierto();
    resumen = turno ? await turnos.resumenTurno(turno) : null;
    arbol = await catalogo.arbol();
    planas = catalogo.aplanar(arbol);
    pintar();
  }

  function pintar() {
    if (estado.resultado) { contenedor.replaceChildren(...vistaResultado()); return; }
    if (!turno) {
      contenedor.replaceChildren(el('p', { class: 'vacio', text: 'No hay ningún evento abierto.' }));
      return;
    }
    contenedor.replaceChildren(...vistaConteo().filter(Boolean));
  }

  /* ---------- Cuántas variantes faltan por contar ---------- */

  function faltantes() {
    return planas.filter((v) => String(estado.conteoStock[v.variantId] ?? '').trim() === '').length;
  }

  /* ---------- Conteo ---------- */

  function vistaConteo() {
    const inputEfectivo = el('input', {
      id: 'conteo-monto', type: 'number', class: 'input input-num',
      min: 0, step: 1000, value: estado.conteoMonto, placeholder: '0',
    });
    inputEfectivo.addEventListener('input', () => {
      estado.conteoMonto = inputEfectivo.value;
      actualizarPie();
    });

    const pie = el('div', { class: 'apertura-pie' });
    const btnCerrar = el('button', { class: 'btn btn-primary btn-cerrar-turno', onclick: cerrar });
    const aviso = el('p', { class: 'ayuda' });

    /* El botón y el aviso se actualizan en vivo al tipear, sin repintar
       la pantalla: si repintáramos, se perdería el foco en cada tecla. */
    function actualizarPie() {
      const faltan = faltantes();
      const sinEfectivo = estado.conteoMonto.trim() === '';
      btnCerrar.disabled = faltan > 0 || sinEfectivo;
      btnCerrar.textContent = 'Cerrar el evento';
      aviso.textContent = sinEfectivo
        ? 'Falta anotar el efectivo contado.'
        : faltan > 0
          ? `Faltan ${faltan} ${faltan === 1 ? 'talla' : 'tallas'} por contar.`
          : 'Todo contado. Al confirmar aparecen las diferencias.';
      aviso.className = 'ayuda' + (faltan === 0 && !sinEfectivo ? ' ayuda-ok' : '');
    }

    pie.replaceChildren(aviso, btnCerrar);
    actualizarPie();

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a la caja', onclick: () => alCancelar?.() }),
        el('h2', { text: 'Cerrar el evento' }),
        el('p', { class: 'muted', text: 'Cuenta la plata y el inventario, y anótalos. Las diferencias aparecen al confirmar.' }),
      ]),

      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,

      el('div', { class: 'aviso-atencion' }, [
        el('strong', { text: 'Cuenta antes de escribir.' }),
        el('span', { text: ' A propósito no mostramos lo que esperamos encontrar: si lo vieras, no contarías. Que haya diferencias es normal y lo importante es que queden registradas.' }),
      ]),

      el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Efectivo contado' }),
        el('div', { class: 'linea-calculo' }, [
          el('label', { for: 'conteo-monto', text: 'Cuánto hay en la caja' }),
          inputEfectivo,
        ]),
      ]),

      bloqueConteoStock(actualizarPie),
      pie,
    ];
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
      .map((banda) => el('div', { class: 'conteo-banda' }, [
        el('h4', { class: 'conteo-banda-titulo', text: banda.name }),
        ...banda.productos
          .filter((p) => p.variantes.length > 0)
          .map((producto) => el('div', { class: 'conteo-producto' }, [
            el('div', { class: 'conteo-producto-nombre', text: producto.name }),
            el('div', { class: 'grilla-tallas' }, producto.variantes.map((variante) => {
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
                el('span', { class: 'grilla-talla-label', text: variante.size || 'Única' }),
                input,
              ]);
            })),
          ])),
      ]));

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Inventario contado' }),
      el('p', { class: 'ayuda', text: 'Escribe cuántas unidades hay de cada talla, incluidas las que estén en cero.' }),
      ...grupos,
    ]);
  }

  function cerrar(evento) {
    if (estado.cerrando) return;
    estado.cerrando = true;
    if (evento?.currentTarget) evento.currentTarget.disabled = true;

    const conteoFinal = planas.map((v) => ({
      variantId: v.variantId,
      contado: Number(estado.conteoStock[v.variantId]),
    }));

    turnos.cerrarTurno(turno.id, { countedCash: estado.conteoMonto, conteoFinal })
      .then((cierre) => { estado.error = null; estado.resultado = cierre; })
      .catch((err) => { estado.error = err.message; })
      // pintar() en los dos casos: si falló, el repintado vuelve a dejar
      // el botón habilitado para poder reintentar.
      .finally(() => { estado.cerrando = false; pintar(); });
  }

  /* ---------- Resultado ---------- */

  function vistaResultado() {
    const { turno: t, resumen: r } = estado.resultado;
    const dif = t.difference ?? 0;
    const cajaCuadra = dif === 0;

    const stock = t.closingStock ?? [];
    const descuadres = stock.filter((s) => s.diferencia !== 0);
    const cuadran = stock.length - descuadres.length;

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('h2', { text: 'Evento cerrado' }),
        el('p', { class: 'muted', text: 'Queda todo registrado y se puede consultar desde la lista de eventos.' }),
      ]),

      // --- Caja ---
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

      // --- Inventario ---
      stock.length ? el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Inventario' }),
        descuadres.length === 0
          // "tallas" y no "productos": lo que se cuenta es una fila por
          // talla, que es también lo que dice la otra rama de acá abajo.
          ? el('p', { class: 'ayuda ayuda-ok', text: `Las ${stock.length} tallas contadas cuadran con lo esperado.` })
          : el('div', {}, [
              el('p', { class: 'ayuda', text: `${cuadran} de ${stock.length} tallas cuadran. Estas no:` }),
              el('ul', { class: 'lista-descuadres' }, descuadres.map(filaDescuadre)),
            ]),
      ]) : null,

      /* El momento natural para llevarse el reporte es justo acá: se acaba
         de cerrar y es lo que uno se lleva a la casa a hacer las cuentas.
         También queda disponible después, desde la lista de eventos. */
      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary', text: 'Informe (PDF)',
          title: 'Abrir el informe para imprimir o guardar como PDF',
          onclick: () => imprimirInforme(t),
        }),
        el('button', {
          class: 'btn', text: 'Datos (.zip)',
          onclick: () => descargarReporte(t),
        }),
        el('button', {
          class: 'btn', text: 'Volver a eventos',
          onclick: () => { estado.resultado = null; estado.conteoMonto = ''; estado.conteoStock = {}; alCerrar?.(); },
        }),
      ]),
    ];
  }

  function descargarReporte(turnoCerrado) {
    exportar.descargarReporteDeEvento(turnoCerrado)
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  function imprimirInforme(turnoCerrado) {
    informe.abrirInformeDeEvento(turnoCerrado)
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  function filaDescuadre(s) {
    const falta = s.diferencia < 0;
    return el('li', { class: 'descuadre' }, [
      el('div', { class: 'descuadre-datos' }, [
        el('span', { class: 'descuadre-nombre', text: `${s.productName} · ${s.talla}` }),
        el('span', { class: 'fila-sub', text: s.bandName ?? '' }),
      ]),
      el('span', { class: 'descuadre-num', text: `esperado ${s.esperado}` }),
      el('span', { class: 'descuadre-num', text: `contado ${s.contado}` }),
      el('span', {
        class: 'descuadre-dif ' + (falta ? 'dif-alerta' : 'dif-sobra'),
        text: (s.diferencia > 0 ? '+' : '') + s.diferencia,
      }),
    ]);
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
