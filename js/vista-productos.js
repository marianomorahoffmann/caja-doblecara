/* ============================================================
   VISTA-PRODUCTOS.JS — Pantalla "Inventario"
   ------------------------------------------------------------
   TODO el catálogo en una sola pantalla, agrupado por banda. No
   hay niveles ni sub-pantallas: se ve la banda, sus productos, y el
   stock por talla de cada producto, todo a la vez.

   La prioridad es cargar el inventario inicial rápido:
   - Agregar banda: un formulario compacto arriba.
   - Agregar producto: se abre en línea, dentro de la banda, y en el
     mismo formulario se cargan las cantidades por talla en una grilla
     (Única, XS…XXL). Un solo "Agregar" deja el producto con todas sus
     tallas. Sin entrar a ningún menú aparte.
   - Editar: el producto (o la banda) se convierte en su formulario en
     el mismo lugar, sin sacarte de la pantalla.

   No toca IndexedDB directo: le pide todo a bandas.js, productos.js y
   variantes.js. Render por RE-RENDER COMPLETO desde el estado, que a
   esta escala es lo más simple.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';

export function montarVistaProductos(contenedor) {
  /* Estado de la pantalla.
       addBanda   — el formulario de arriba para agregar bandas.
       activo     — la ÚNICA edición/alta abierta a la vez (abrir una
                    cierra las demás). Su .modo dice de qué se trata.
       confirmando — el borrado esperando confirmación (banda o producto). */
  const estado = {
    addBanda: { borrador: { name: '', commissionPct: '' }, error: null },
    activo: null,
    confirmando: null,
  };

  // Catálogo completo en memoria: bandas con sus productos y variantes.
  let catalogo = [];

  async function refrescar() {
    const lista = await bandas.listarBandas();
    catalogo = await Promise.all(lista.map(async (banda) => ({
      ...banda,
      productos: await Promise.all(
        (await productos.listarProductosDeBanda(banda.id)).map(async (producto) => ({
          ...producto,
          variantes: await variantes.listarVariantesDeProducto(producto.id),
        }))
      ),
    })));
    pintar();
  }

  function pintar() {
    contenedor.replaceChildren(...[
      encabezado(),
      formAgregarBanda(),
      catalogo.length
        ? el('div', { class: 'lista-grupos' }, catalogo.map(grupoBanda))
        : el('p', { class: 'vacio', text: 'Todavía no hay bandas. Agrega la primera acá arriba.' }),
    ].filter(Boolean));
  }

  function encabezado() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('h2', { text: 'Inventario' }),
      el('p', {
        class: 'muted',
        text: 'Todo el catálogo en una pantalla, agrupado por banda. Carga el stock inicial rápido: la banda con su comisión, el producto con su precio, y las cantidades por talla.',
      }),
    ]);
  }

  /* ---------- Agregar banda (arriba) ---------- */

  function formAgregarBanda() {
    const b = estado.addBanda;

    const inputNombre = el('input', {
      id: 'add-banda-nombre', type: 'text', class: 'input',
      value: b.borrador.name, placeholder: 'Nombre de la banda', maxlength: 60, autocomplete: 'off',
    });
    const inputPct = el('input', {
      type: 'number', class: 'input input-num',
      value: b.borrador.commissionPct, min: 0, max: 100, step: 1, placeholder: '0',
    });

    function enviar(evento) {
      evento.preventDefault();
      const datos = { name: inputNombre.value, commissionPct: inputPct.value };
      b.borrador = datos;
      bandas.crearBanda(datos)
        .then(() => { b.error = null; b.borrador = { name: '', commissionPct: '' }; return refrescar(); })
        .then(() => contenedor.querySelector('#add-banda-nombre')?.focus())
        .catch((err) => { b.error = err.message; pintar(); contenedor.querySelector('#add-banda-nombre')?.focus(); });
    }

    return el('form', { class: 'tarjeta form', onsubmit: enviar }, [
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'add-banda-nombre', text: 'Agregar banda' }),
          inputNombre,
        ]),
        el('div', { class: 'campo' }, [
          el('label', { text: 'Comisión (%)' }),
          inputPct,
        ]),
        el('div', { class: 'campo campo-boton' }, [
          el('button', { type: 'submit', class: 'btn btn-primary', text: 'Agregar' }),
        ]),
      ]),
      b.error ? el('p', { class: 'aviso-error', role: 'alert', text: b.error }) : null,
    ]);
  }

  /* ---------- Grupo de una banda ---------- */

  function grupoBanda(banda) {
    const editandoBanda = estado.activo?.modo === 'editar-banda' && estado.activo.id === banda.id;

    const cabecera = editandoBanda ? formEditarBanda(banda) : cabeceraBanda(banda);

    const cuerpoProductos = banda.productos.length
      ? el('ul', { class: 'lista-productos' }, banda.productos.map((p) => el('li', {}, nodoProducto(banda, p))))
      : el('p', { class: 'vacio vacio-productos', text: 'Sin productos todavía.' });

    const pieAgregar = (estado.activo?.modo === 'nuevo-producto' && estado.activo.id === banda.id)
      ? formProducto({ modo: 'nuevo', banda })
      : el('button', { class: 'btn btn-sm btn-agregar', onclick: () => abrirNuevoProducto(banda.id), text: '+ Agregar producto' });

    return el('section', { class: 'grupo-banda' }, [cabecera, cuerpoProductos, pieAgregar]);
  }

  function cabeceraBanda(banda) {
    const confirmando = estado.confirmando?.tipo === 'banda' && estado.confirmando.id === banda.id;
    const tieneProductos = banda.productos.length > 0;

    return el('div', { class: 'grupo-cabecera' }, [
      el('div', { class: 'grupo-titulo' }, [
        el('h3', { text: banda.name }),
        el('span', { class: 'chip', text: `Comisión ${banda.commissionPct}%` }),
      ]),
      el('div', { class: 'fila-acciones' }, confirmando
        ? confirmacionInline(() => eliminarBanda(banda.id))
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => abrirEditarBanda(banda) }),
            el('button', {
              class: 'btn btn-sm', text: 'Eliminar',
              disabled: tieneProductos ? true : null,
              title: tieneProductos ? 'Quita los productos de la banda antes de eliminarla' : null,
              onclick: () => pedirConfirmar('banda', banda.id),
            }),
          ]),
    ]);
  }

  function formEditarBanda(banda) {
    const a = estado.activo;
    const inputNombre = el('input', { type: 'text', class: 'input', value: a.borrador.name, maxlength: 60, autocomplete: 'off' });
    const inputPct = el('input', { type: 'number', class: 'input input-num', value: a.borrador.commissionPct, min: 0, max: 100, step: 1 });

    function enviar(evento) {
      evento.preventDefault();
      const datos = { name: inputNombre.value, commissionPct: inputPct.value };
      a.borrador = datos;
      bandas.actualizarBanda(banda.id, datos)
        .then(() => { estado.activo = null; return refrescar(); })
        .catch((err) => { a.error = err.message; pintar(); });
    }

    return el('form', { class: 'grupo-cabecera form-inline', onsubmit: enviar }, [
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [el('label', { text: 'Nombre' }), inputNombre]),
        el('div', { class: 'campo' }, [el('label', { text: 'Comisión (%)' }), inputPct]),
      ]),
      a.error ? el('p', { class: 'aviso-error', role: 'alert', text: a.error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: 'Guardar' }),
        el('button', { type: 'button', class: 'btn btn-sm', text: 'Cancelar', onclick: cerrarActivo }),
      ]),
    ]);
  }

  /* ---------- Producto (fila o formulario) ---------- */

  function nodoProducto(banda, producto) {
    if (estado.activo?.modo === 'editar-producto' && estado.activo.id === producto.id) {
      return formProducto({ modo: 'editar', banda, producto });
    }

    const confirmando = estado.confirmando?.tipo === 'producto' && estado.confirmando.id === producto.id;

    const tallas = producto.variantes.length
      ? el('div', { class: 'tallas-chips' }, producto.variantes.map((v) =>
          el('span', {
            class: v.stock <= 0 ? 'talla-chip agotado' : 'talla-chip',
            text: `${variantes.etiquetaTalla(v.size)} ${v.stock}`,
          })))
      : el('span', { class: 'fila-sub', text: 'sin stock cargado' });

    return el('div', { class: 'producto-fila' }, [
      el('div', { class: 'producto-datos' }, [
        el('div', { class: 'producto-cabeza' }, [
          el('span', { class: 'producto-nombre', text: producto.name }),
          el('span', { class: 'precio', text: formatearCLP(producto.basePrice) }),
        ]),
        tallas,
      ]),
      el('div', { class: 'fila-acciones' }, confirmando
        ? confirmacionInline(() => eliminarProducto(producto.id))
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => abrirEditarProducto(producto) }),
            el('button', { class: 'btn btn-sm', text: 'Eliminar', onclick: () => pedirConfirmar('producto', producto.id) }),
          ]),
    ]);
  }

  /* Formulario de producto, para alta y edición. Incluye la grilla de
     tallas: una casilla por talla, y con eso se carga todo el stock de
     una sola vez. */
  function formProducto({ modo, banda, producto }) {
    const editando = modo === 'editar';
    const a = estado.activo;

    const inputNombre = el('input', {
      id: 'prod-nombre-activo', type: 'text', class: 'input',
      value: a.borrador.name, placeholder: 'Nombre del producto', maxlength: 80, autocomplete: 'off',
    });
    const inputPrecio = el('input', {
      type: 'number', class: 'input input-num',
      value: a.borrador.basePrice, min: 0, step: 1, placeholder: 'Precio',
    });
    const grilla = grillaTallas(a.borrador.tallas || {});

    function enviar(evento) {
      evento.preventDefault();
      a.borrador = { name: inputNombre.value, basePrice: inputPrecio.value, tallas: grilla.leer() };
      guardarProducto({ modo, banda, producto, datos: a.borrador })
        .catch((err) => { a.error = err.message; pintar(); contenedor.querySelector('#prod-nombre-activo')?.focus(); });
    }

    return el('form', { class: 'tarjeta form form-inline form-producto', onsubmit: enviar }, [
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'prod-nombre-activo', text: 'Producto' }),
          inputNombre,
        ]),
        el('div', { class: 'campo' }, [el('label', { text: 'Precio' }), inputPrecio]),
      ]),
      el('div', { class: 'campo' }, [
        el('label', { text: 'Stock por talla' }),
        el('p', { class: 'ayuda', text: 'Escribe la cantidad en las tallas que tengas; deja en blanco las que no. Para algo sin talla (CD, sticker), usa “Única”.' }),
        grilla.nodo,
      ]),
      a.error ? el('p', { class: 'aviso-error', role: 'alert', text: a.error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: editando ? 'Guardar' : 'Agregar producto' }),
        el('button', { type: 'button', class: 'btn btn-sm', text: 'Cancelar', onclick: cerrarActivo }),
      ]),
    ]);
  }

  /* Construye la grilla de tallas y devuelve { nodo, leer }. leer()
     junta lo tipeado en cada casilla en un mapa { valorTalla: texto }. */
  function grillaTallas(valores) {
    const casillas = variantes.TALLAS.map((t) => {
      const input = el('input', {
        type: 'number', class: 'qty', min: 0, step: 1,
        value: valores[t.valor] ?? '',
        'aria-label': `Stock talla ${t.valor || 'Única'}`,
      });
      input.dataset.size = t.valor;
      return { valor: t.valor, input };
    });

    const nodo = el('div', { class: 'grilla-tallas' }, casillas.map(({ valor, input }) =>
      el('label', { class: 'grilla-talla' }, [
        el('span', { class: 'grilla-talla-label', text: valor || 'Única' }),
        input,
      ])));

    const leer = () => Object.fromEntries(casillas.map(({ valor, input }) => [valor, input.value]));
    return { nodo, leer };
  }

  /* ---------- Pieza compartida: confirmación de borrado ---------- */

  function confirmacionInline(alConfirmar) {
    return [
      el('span', { class: 'confirmar-texto', text: '¿Eliminar?' }),
      el('button', { class: 'btn btn-sm btn-peligro', text: 'Sí', onclick: alConfirmar }),
      el('button', { class: 'btn btn-sm', text: 'No', onclick: cerrarConfirmacion }),
    ];
  }

  /* ==========================================================
     ACCIONES
     ========================================================== */

  async function guardarProducto({ modo, banda, producto, datos }) {
    let productId;
    let cantidades = datos.tallas;

    if (modo === 'editar') {
      // Validamos las cantidades antes de tocar nada.
      variantes.validarCantidades(cantidades);
      await productos.actualizarProducto(producto.id, { name: datos.name, basePrice: datos.basePrice });
      productId = producto.id;
    } else {
      // Validamos las cantidades ANTES de crear, para no crear el
      // producto si algún número está mal.
      variantes.validarCantidades(cantidades);
      const nuevo = await productos.crearProducto({ bandId: banda.id, name: datos.name, basePrice: datos.basePrice });
      productId = nuevo.id;
      // Si no cargó ninguna talla, dejamos una "Única" en 0 para que el
      // producto nazca vendible-ready (se le ajusta el stock después).
      if (Object.values(cantidades).every((v) => String(v).trim() === '')) {
        cantidades = { '': '0' };
      }
    }

    await variantes.sincronizarTallas(productId, cantidades);
    estado.activo = null;
    await refrescar();
  }

  // --- Abrir / cerrar formularios (solo uno activo a la vez) ---
  function abrirNuevoProducto(bandId) {
    estado.activo = { modo: 'nuevo-producto', id: bandId, error: null, borrador: { name: '', basePrice: '', tallas: {} } };
    estado.confirmando = null;
    pintar();
    contenedor.querySelector('#prod-nombre-activo')?.focus();
  }

  function abrirEditarProducto(producto) {
    // Prefill de la grilla con el stock actual de cada talla.
    const tallas = {};
    for (const v of producto.variantes) tallas[v.size ?? ''] = String(v.stock);
    estado.activo = {
      modo: 'editar-producto', id: producto.id, error: null,
      borrador: { name: producto.name, basePrice: producto.basePrice, tallas },
    };
    estado.confirmando = null;
    pintar();
    contenedor.querySelector('#prod-nombre-activo')?.focus();
  }

  function abrirEditarBanda(banda) {
    estado.activo = { modo: 'editar-banda', id: banda.id, error: null, borrador: { name: banda.name, commissionPct: banda.commissionPct } };
    estado.confirmando = null;
    pintar();
  }

  function cerrarActivo() {
    estado.activo = null;
    pintar();
  }

  // --- Confirmación de borrado ---
  function pedirConfirmar(tipo, id) {
    estado.confirmando = { tipo, id };
    estado.activo = null;
    pintar();
  }

  function cerrarConfirmacion() {
    estado.confirmando = null;
    pintar();
  }

  function eliminarBanda(id) {
    bandas.eliminarBanda(id)
      .then(() => { estado.confirmando = null; return refrescar(); })
      .catch((err) => { estado.confirmando = null; console.error(err); return refrescar(); });
  }

  function eliminarProducto(id) {
    productos.eliminarProducto(id)
      .then(() => { estado.confirmando = null; return refrescar(); })
      .catch((err) => { estado.confirmando = null; console.error(err); return refrescar(); });
  }

  // Deja la vista lista aunque todavía no se haya navegado a ella.
  refrescar();

  // El router usa esto para refrescar los datos al entrar a la pantalla.
  return { refrescar };
}
