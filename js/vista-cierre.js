/* ============================================================
   VISTA-CIERRE.JS — Fase 3: cerrar el evento
   ------------------------------------------------------------
   Se cuenta lo que hay —dinero e inventario— y se compara con lo que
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
import * as informe from './informe.js';
import { filaStock } from './piezas-evento.js';

/* El árbol del conteo: lo que se trajo, sin las tallas que están FUERA
   DE JUEGO.
   ------------------------------------------------------------
   Desde la Fase 4a vaciar una talla ya no la borra: la fila sobrevive
   con stock 0 para que los dos equipos converjan sin resucitarse la
   talla el uno al otro (§11.3.c, ver variantes.sincronizarTallas). El
   precio de eso, si nadie lo filtrara, sería una pantalla de cierre con
   un renglón muerto por cada talla que cada producto tuvo alguna vez,
   pidiendo que alguien las cuente todas las noches.

   Una talla está en juego si pasa cualquiera de estas tres:

     - tiene unidades ahora;
     - se trajo a esta tocata (está en el openingStock), aunque se haya
       agotado vendiendo — confirmar ese cero es justamente para lo que
       se cuenta;
     - se vendió esta noche, que es el caso de lo que se creó o se sumó
       con el evento ya abierto: no está en la foto de la apertura y
       puede haber quedado en cero, y aun así estuvo en la mesa.

   Sin la tercera, un producto que llegó a mitad de evento y se vendió
   entero no se contaría, y un faltante suyo sería invisible: el agujero
   exacto que la bitácora existe para tapar (ver movimientos.js). */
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
    /* Se cuenta lo que se trajo, no el catálogo entero: pedir el conteo
       de unas poleras que quedaron en casa sería inventar un descuadre.
       Es la contracara del openingStock, que se fotografía con los mismos
       dos filtros (ver turnos.abrirTurno y soloEnJuego, acá arriba). */
    arbol = soloEnJuego(catalogo.soloVisibles(await catalogo.arbol(), turno), turno, resumen);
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
      id: 'conteo-monto', type: 'number', class: 'input input-num input-destacado',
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
      ]),

      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,

      el('div', { class: 'aviso-atencion' }, [
        el('strong', { text: 'Cuenta antes de escribir.' }),
        el('span', { text: ' Que haya diferencias es normal.' }),
      ]),

      /* La casilla va grande, y el título se va: es EL número de esta
         pantalla y la etiqueta ya lo nombra. Con el h3 arriba y una
         casilla de 7rem en un rincón, el bloque era un recuadro de ancho
         completo casi vacío que no se parecía a lo importante que es. */
      el('div', { class: 'tarjeta bloque' }, [
        el('div', { class: 'campo' }, [
          el('label', { for: 'conteo-monto', text: 'Efectivo contado en la caja' }),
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
      .map((banda) => el('div', { class: `conteo-banda tono-${banda.tono}` }, [
        el('h4', { class: 'conteo-banda-titulo', text: banda.name }),
        ...banda.productos
          .filter((p) => p.variantes.length > 0)
          .map((producto) => el('div', { class: 'conteo-producto' }, [
            el('div', { class: 'conteo-producto-nombre', text: producto.name }),
            /* La etiqueta de talla solo si hay más de una que distinguir:
               un producto sin tallas mostraba "Única" encima de su casilla,
               que no desambigua nada y agrega un renglón por producto. */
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
    // Los tonos ya vienen repartidos en el árbol; acá solo se indexan por
    // nombre, que es lo que guarda el conteo del cierre.
    const tonos = new Map(arbol.map((b) => [b.name, b.tono]));

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('h2', { text: 'Evento cerrado' }),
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
              el('ul', { class: 'lista-stock' }, descuadres.map((s) =>
                filaStock(s, tonos, [['esperado', s.esperado], ['contado', s.contado]]))),
            ]),
      ]) : null,

      /* El momento natural para llevarse el informe es justo acá: se acaba
         de cerrar y es lo que uno se lleva a la casa a hacer las cuentas.
         También queda disponible después, desde la lista de eventos. */
      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary', text: 'Informe (PDF)',
          title: 'Abrir el informe para imprimir o guardar como PDF',
          onclick: () => imprimirInforme(t),
        }),
        el('button', {
          class: 'btn', text: 'Volver a eventos',
          onclick: () => { estado.resultado = null; estado.conteoMonto = ''; estado.conteoStock = {}; alCerrar?.(); },
        }),
      ]),
    ];
  }

  function imprimirInforme(turnoCerrado) {
    informe.abrirInformeDeEvento(turnoCerrado)
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
