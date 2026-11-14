/* VISTA-PROMOS.JS — crear, editar, apagar y borrar las promociones de un
   evento. Es una pestaña con la caja abierta y una sección del armado.

   El formulario parte eligiendo el tipo (por cantidad, combo o rebaja) y
   los productos se marcan a toque, agrupados por banda. Arriba del botón
   Guardar va la frase de la promo, que es como se va a leer en la caja. */

import { el, formatearCLP, iconoTipo, inputPesos, leerPesos } from './ui.js';
import * as catalogo from './catalogo.js';
import * as packs from './packs.js';

const ORDINALES = ['Primer', 'Segundo', 'Tercer', 'Cuarto', 'Quinto', 'Sexto'];

const DEFINICIONES = {
  [packs.POR_CANTIDAD]: ['Lleva una cantidad, de los productos que tú marques, mezclados como quiera.', 'Ej.: 2 poleras cualquiera por $22.000 · 3×2 en stickers'],
  [packs.COMBO]: ['Productos exactos que se venden juntos, uno de cada uno.', 'Ej.: polera + vinilo por $30.000'],
  [packs.REBAJA]: ['Un producto pasa a costar menos.', 'Ej.: parche a $2.000 antes de cerrar'],
};

export function montarVistaPromos(contenedor, { eventoActual, conEncabezado = true } = {}) {
  const estado = { ed: null, error: null, ocupado: false };
  let turno = null;
  let arbol = [];
  let productos = [];
  let promos = [];

  async function refrescar() {
    turno = await eventoActual?.();
    arbol = turno ? await catalogo.arbol(turno.id) : [];
    productos = arbol.flatMap((b) => b.productos
      .filter((p) => p.variantes.length > 0)
      .map((p) => ({ ...p, bandName: b.name })));
    promos = turno ? await packs.listarPromosDeEvento(turno.id) : [];
    pintar();
  }

  function pintar() {
    if (!turno) { contenedor.replaceChildren(); return; }
    contenedor.replaceChildren(...(estado.ed
      ? (estado.ed.tipo ? vistaFormulario() : vistaElegirTipo())
      : vistaLista()));
  }

  // Toda acción que escribe apaga los botones mientras corre.
  async function escribir(accion) {
    if (estado.ocupado) return;
    estado.ocupado = true;
    pintar();
    try {
      await accion();
      estado.error = null;
    } catch (err) {
      estado.error = err.message;
    } finally {
      estado.ocupado = false;
      await refrescar();
    }
  }

  function encabezado(texto) {
    return conEncabezado
      ? el('div', { class: 'seccion-encabezado' }, [el('h2', { text: texto })])
      : el('h3', { class: 'form-titulo', text: texto });
  }

  /* ---------- La lista ---------- */

  function vistaLista() {
    const rebajas = promos.filter((p) => p.tipo === packs.REBAJA);
    const otras = promos.filter((p) => p.tipo !== packs.REBAJA);
    const rebajados = new Set(rebajas.flatMap((p) => p.items[0]?.productos ?? []));

    if (productos.length === 0) {
      return [
        encabezado('Promociones'),
        el('p', { class: 'vacio', text: 'Todavía no hay productos en el inventario.' }),
      ];
    }

    return [
      encabezado('Promociones'),
      el('button', {
        class: 'btn btn-primary btn-nueva-promo', text: '+ Nueva promoción', disabled: estado.ocupado || null,
        onclick: () => { estado.ed = {}; estado.error = null; pintar(); },
      }),
      estado.error ? el('p', { class: 'aviso-error', text: estado.error }) : null,
      el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Promos' }),
        otras.length
          ? el('ul', { class: 'lista-promos' }, otras.map(filaPromo))
          : el('p', { class: 'vacio', text: 'Sin promos.' }),
      ]),
      el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Rebajas' }),
        rebajas.length ? el('ul', { class: 'lista-promos' }, rebajas.map(filaPromo)) : null,
        el('ul', { class: 'lista-promos' }, productos.filter((p) => !rebajados.has(p.id)).map((p) =>
          el('li', { class: 'fila-promo' }, [
            iconoTipo(p.type),
            el('span', { class: 'fila-promo-frase' }, [
              el('span', { text: `${p.name} ` }),
              el('span', { class: 'muted', text: p.bandName }),
            ]),
            el('span', { class: 'precio', text: formatearCLP(p.basePrice) }),
            el('button', {
              class: 'btn btn-sm', text: 'Rebajar', disabled: estado.ocupado || null,
              onclick: () => { nueva(packs.REBAJA, [p.id]); contenedor.querySelector('#promo-valor')?.focus(); },
            }),
          ]))),
      ].filter(Boolean)),
    ].filter(Boolean);
  }

  function filaPromo(promo) {
    return el('li', { class: `fila-promo${promo.activa ? '' : ' apagada'}` }, [
      el('label', { class: 'toggle-visible', title: promo.activa ? 'Apagar' : 'Activar' }, [
        el('input', {
          type: 'checkbox', checked: promo.activa, disabled: estado.ocupado || null,
          'aria-label': promo.activa ? 'Apagar la promo' : 'Activar la promo',
          onchange: (e) => escribir(() => packs.activar(promo.id, e.target.checked)),
        }),
      ]),
      el('span', { class: 'fila-promo-frase', text: packs.frase(promo, productos) }),
      el('details', { class: 'menu-evento' }, [
        el('summary', { class: 'btn btn-sm menu-boton', 'aria-label': 'Opciones', title: 'Opciones' }, [flechaAbajo()]),
        el('div', { class: 'menu-lista' }, [
          el('button', {
            class: 'menu-opcion', text: 'Editar',
            onclick: () => { estado.ed = structuredClone(promo); estado.error = null; pintar(); },
          }),
          el('button', {
            class: 'menu-opcion', text: 'Eliminar', disabled: estado.ocupado || null,
            onclick: () => escribir(() => packs.eliminarPromo(promo.id)),
          }),
        ]),
      ]),
    ]);
  }

  /* ---------- El formulario ---------- */

  function nueva(tipo, marcados = []) {
    estado.error = null;
    const base = { shiftId: turno.id, tipo, premio: packs.PRECIO, price: 0, activa: true };
    if (tipo === packs.REBAJA) estado.ed = { ...base, items: [{ cantidad: 1, productos: marcados }] };
    if (tipo === packs.POR_CANTIDAD) estado.ed = { ...base, items: [{ cantidad: 2, productos: marcados }] };
    if (tipo === packs.COMBO) estado.ed = { ...base, items: [{ cantidad: 1, productos: [] }, { cantidad: 1, productos: [] }] };
    pintar();
  }

  function vistaElegirTipo() {
    const opcion = (tipo) => el('button', { class: 'tipo-promo', onclick: () => nueva(tipo) }, [
      el('strong', { text: packs.TITULOS[tipo] }),
      el('span', { class: 'tipo-promo-def', text: DEFINICIONES[tipo][0] }),
      el('span', { class: 'tipo-promo-ej', text: DEFINICIONES[tipo][1] }),
    ]);
    return [
      encabezado('Nueva promoción'),
      el('div', { class: 'tipos-promo' }, [packs.POR_CANTIDAD, packs.COMBO, packs.REBAJA].map(opcion)),
      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn', text: 'Cancelar', onclick: () => { estado.ed = null; pintar(); } }),
      ]),
    ];
  }

  // Cada producto a toque, agrupado por banda. 'unico' es para la rebaja y
  // cada lugar del combo.
  function elegirProductos(grupo, { unico = false } = {}) {
    return el('div', {}, arbol.filter((b) => b.productos.some((p) => p.variantes.length > 0)).map((b) =>
      el('div', { class: `elegir-banda tono-${b.tono}` }, [
        el('h4', { text: b.name }),
        el('div', { class: 'elegir-productos' }, b.productos.filter((p) => p.variantes.length > 0).map((p) => {
          const marcado = grupo.productos.includes(p.id);
          return el('button', {
            class: `elegible${marcado ? ' elegido' : ''}`, 'aria-pressed': String(marcado),
            onclick: () => {
              if (unico) grupo.productos = [p.id];
              else grupo.productos = marcado ? grupo.productos.filter((x) => x !== p.id) : [...grupo.productos, p.id];
              estado.error = null;
              pintar();
            },
          }, [
            iconoTipo(p.type),
            el('span', { text: p.name }),
            el('span', { class: 'elegible-precio', text: formatearCLP(p.basePrice) }),
          ]);
        })),
      ])));
  }

  function vistaFormulario() {
    const ed = estado.ed;
    const previa = el('div', { class: 'vista-previa' });
    const error = el('p', { class: 'aviso-error', text: estado.error ?? '', hidden: !estado.error });

    const pintarPrevia = () => {
      const hijos = [el('span', { text: packs.frase(ed, productos) })];
      const listo = ed.items.every((g) => g.productos.length) && (ed.premio === packs.GRATIS || ed.price > 0);
      const ahorro = listo ? packs.ahorroMaximo(ed, productos, (p) => p.basePrice) : null;
      if (ahorro !== null) {
        hijos.push(ahorro > 0
          ? el('span', {}, [el('span', { text: ' · ahorra hasta ' }), el('span', { class: 'vista-previa-ahorro', text: formatearCLP(ahorro) })])
          : el('p', { class: 'vista-previa-aviso', text: 'No sale más barato que suelto: no se va a aplicar.' }));
      }
      previa.replaceChildren(...hijos);
    };

    const paso = (titulo, ...hijos) => el('div', { class: 'paso-promo' }, [
      el('p', { class: 'paso-promo-titulo', text: titulo }), ...hijos.filter(Boolean),
    ]);

    const campoValor = (texto) => {
      const input = ed.premio === packs.PORCENTAJE
        ? el('input', { class: 'input input-num', type: 'text', inputmode: 'numeric', placeholder: '20', autocomplete: 'off' })
        : inputPesos({ placeholder: '25.000' });
      input.id = 'promo-valor';
      input.value = ed.price ? (ed.premio === packs.PORCENTAJE ? String(ed.price) : formatearCLP(ed.price).replace('$', '')) : '';
      input.addEventListener('input', () => {
        ed.price = ed.premio === packs.PORCENTAJE
          ? (/^\d+$/.test(input.value.trim()) ? Number(input.value.trim()) : 0)
          : (leerPesos(input.value) ?? 0);
        error.hidden = true;
        pintarPrevia();
      });
      return el('label', { class: 'fila-monto' }, [el('span', { text: texto }), input]);
    };

    let cuerpo;
    if (ed.tipo === packs.REBAJA) {
      cuerpo = [
        paso('Qué producto', elegirProductos(ed.items[0], { unico: true })),
        paso('Nuevo precio', campoValor('Precio')),
      ];
    } else if (ed.tipo === packs.POR_CANTIDAD) {
      const g = ed.items[0];
      cuerpo = [
        paso('Cuántos lleva', el('div', { class: 'stepper' }, [
          el('button', { class: 'btn btn-sm', text: '−', 'aria-label': 'Uno menos', onclick: () => { g.cantidad = Math.max(1, g.cantidad - 1); pintar(); } }),
          el('span', { class: 'stepper-num', text: String(g.cantidad) }),
          el('button', { class: 'btn btn-sm', text: '+', 'aria-label': 'Uno más', onclick: () => { g.cantidad += 1; pintar(); } }),
        ])),
        paso('De cuáles', elegirProductos(g)),
        paso('Paga',
          el('div', { class: 'pagos' }, [
            [packs.PRECIO, 'Un precio por todo'], [packs.PORCENTAJE, 'Un % menos'], [packs.GRATIS, 'Gratis el más barato'],
          ].map(([valor, texto]) => el('button', {
            class: `btn btn-sm pago${ed.premio === valor ? ' pago-activo' : ''}`, text: texto,
            onclick: () => { ed.premio = valor; ed.price = 0; estado.error = null; pintar(); },
          }))),
          ed.premio === packs.GRATIS ? null : campoValor(ed.premio === packs.PORCENTAJE ? 'Porcentaje' : 'Precio'),
        ),
      ];
    } else {
      cuerpo = [
        ...ed.items.map((g, i) => el('div', { class: 'parte-combo' }, [
          el('div', { class: 'parte-combo-cabeza' }, [
            el('h4', { class: 'form-titulo', text: `${ORDINALES[i] ?? `${i + 1}.º`} producto` }),
            ed.items.length > 2
              ? el('button', { class: 'btn btn-sm', text: 'Quitar', onclick: () => { ed.items.splice(i, 1); pintar(); } })
              : null,
          ].filter(Boolean)),
          elegirProductos(g, { unico: true }),
        ])),
        el('button', {
          class: 'btn btn-agregar', text: '+ Otro producto al combo',
          onclick: () => { ed.items.push({ cantidad: 1, productos: [] }); pintar(); },
        }),
        paso('Precio del combo', campoValor('Precio')),
      ];
    }

    pintarPrevia();
    return [
      encabezado(`${ed.id ? 'Editar' : 'Nueva'} promoción · ${packs.TITULOS[ed.tipo]}`),
      el('div', { class: 'tarjeta' }, [
        ...cuerpo,
        previa,
        error,
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn', text: 'Cancelar', onclick: () => { estado.ed = null; estado.error = null; pintar(); } }),
          el('button', {
            class: 'btn btn-primary', text: 'Guardar', disabled: estado.ocupado || null,
            onclick: () => guardar(),
          }),
        ]),
      ]),
    ];
  }

  async function guardar() {
    if (estado.ocupado) return;
    estado.ocupado = true;
    try {
      await packs.guardarPromo(estado.ed, productos);
      estado.ed = null;
      estado.error = null;
    } catch (err) {
      estado.error = err.message;
    } finally {
      estado.ocupado = false;
      await refrescar();
    }
  }

  // Un menú abierto se cierra al tocar fuera de él.
  document.addEventListener('click', (ev) => {
    for (const menu of contenedor.querySelectorAll('.menu-evento[open]')) {
      if (!menu.contains(ev.target)) menu.open = false;
    }
  });

  return { refrescar };
}

function flechaAbajo() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icono-tipo');
  svg.setAttribute('aria-hidden', 'true');
  const trazo = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  trazo.setAttribute('d', 'M6 9l6 6 6-6');
  svg.append(trazo);
  return svg;
}
