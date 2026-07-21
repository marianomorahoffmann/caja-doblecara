/* ============================================================
   VISTA-PRODUCTOS.JS — Pantalla "Productos"
   ------------------------------------------------------------
   El catalogo, con tres niveles de profundidad ("master-detail"
   encadenado):

     1. BANDAS            — todas las bandas; se gestionan aca.
     2. PRODUCTOS         — al abrir una banda, sus productos.
     3. VARIANTES         — al abrir un producto, sus tallas.

   Que nivel se muestra lo deciden dos ids en el estado:
     bandaSeleccionadaId === null                 -> nivel 1 (bandas)
     bandaSeleccionadaId set, productoSel. null   -> nivel 2 (productos)
     ambos set                                    -> nivel 3 (variantes)

   No toca IndexedDB directo: le pide todo a bandas.js, productos.js y
   variantes.js (las reglas), que usan db.js (los datos). Esta pantalla
   solo sabe pintar y escuchar clicks.

   Estrategia de render: RE-RENDER COMPLETO desde el estado en cada
   cambio. Con un puñado de registros es lo mas simple, y a esta escala
   no se nota.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';

// Borradores vacios, en funciones para no compartir el mismo objeto
// entre reinicios (si fuera una constante, editar uno editaria todos).
const borradorBandaVacio    = () => ({ name: '', commissionPct: '' });
const borradorProductoVacio = () => ({ name: '', type: 'OTHER', basePrice: '' });
const borradorVarianteVacio = () => ({ size: '', stock: '', priceOverride: '' });

export function montarVistaProductos(contenedor) {
  /* Todo el estado mutable de la pantalla. Cada nivel guarda su
     sub-estado de formulario aparte, para no mezclarlos. */
  const estado = {
    bandaSeleccionadaId: null,
    productoSeleccionadoId: null,
    banda:    { editandoId: null, confirmandoId: null, error: null, borrador: borradorBandaVacio() },
    producto: { editandoId: null, confirmandoId: null, error: null, borrador: borradorProductoVacio() },
    variante: { editandoId: null, confirmandoId: null, error: null, borrador: borradorVarianteVacio() },
  };

  // Cache de lo ultimo leido de la base, para repintar sin reconsultar.
  let bandasConConteo = [];
  let bandaActual = null;
  let productosConStock = [];
  let productoActual = null;
  let variantesActuales = [];

  /* Lee de la base segun el nivel y repinta. Punto de entrada que usa
     el router al entrar a la pantalla. Si un registro fue borrado desde
     otro lado, sube un nivel en vez de romper. */
  async function refrescar() {
    if (estado.bandaSeleccionadaId === null) {
      bandasConConteo = await bandas.listarBandasConConteo();
    } else if (estado.productoSeleccionadoId === null) {
      bandaActual = await bandas.obtenerBanda(estado.bandaSeleccionadaId);
      if (!bandaActual) { estado.bandaSeleccionadaId = null; return refrescar(); }
      productosConStock = await productos.listarProductosDeBandaConStock(estado.bandaSeleccionadaId);
    } else {
      productoActual = await productos.obtenerProducto(estado.productoSeleccionadoId);
      if (!productoActual) { estado.productoSeleccionadoId = null; return refrescar(); }
      variantesActuales = await variantes.listarVariantesDeProducto(estado.productoSeleccionadoId);
    }
    pintar();
  }

  function pintar() {
    let piezas;
    if (estado.bandaSeleccionadaId === null) piezas = nivelBandas();
    else if (estado.productoSeleccionadoId === null) piezas = nivelProductos();
    else piezas = nivelVariantes();
    contenedor.replaceChildren(...piezas.filter(Boolean));
  }

  /* ==========================================================
     NIVEL 1: BANDAS
     ========================================================== */

  function nivelBandas() {
    return [encabezadoBandas(), formularioBanda(), listaDeBandas()];
  }

  function encabezadoBandas() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('h2', { text: 'Bandas' }),
      el('p', {
        class: 'muted',
        text: 'Cada banda tiene su comisión: el porcentaje que el colectivo retiene al liquidar el turno. Abre una banda para ver y cargar sus productos.',
      }),
    ]);
  }

  function formularioBanda() {
    const sub = estado.banda;
    const enEdicion = sub.editandoId !== null;

    const inputNombre = el('input', {
      id: 'banda-nombre', type: 'text', class: 'input',
      value: sub.borrador.name, placeholder: 'Ej: Los Prisioneros',
      maxlength: 60, autocomplete: 'off',
    });
    const inputPct = el('input', {
      id: 'banda-pct', type: 'number', class: 'input input-num',
      value: sub.borrador.commissionPct, min: 0, max: 100, step: 1, placeholder: '0',
    });

    function enviar(evento) {
      evento.preventDefault();
      const datos = { name: inputNombre.value, commissionPct: inputPct.value };
      sub.borrador = datos;

      const op = enEdicion
        ? bandas.actualizarBanda(sub.editandoId, datos)
        : bandas.crearBanda(datos);

      op.then(() => {
        sub.error = null;
        sub.editandoId = null;
        sub.borrador = borradorBandaVacio();
        return refrescar();
      }).catch((err) => {
        sub.error = err.message;
        pintar();
        contenedor.querySelector('#banda-nombre')?.focus();
      });
    }

    return el('form', { class: 'tarjeta form', onsubmit: enviar }, [
      el('h3', { class: 'form-titulo', text: enEdicion ? 'Editar banda' : 'Agregar banda' }),
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'banda-nombre', text: 'Nombre' }),
          inputNombre,
        ]),
        el('div', { class: 'campo' }, [
          el('label', { for: 'banda-pct', text: 'Comisión (%)' }),
          inputPct,
        ]),
      ]),
      sub.error ? el('p', { class: 'aviso-error', role: 'alert', text: sub.error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary', text: enEdicion ? 'Guardar cambios' : 'Agregar' }),
        enEdicion ? el('button', { type: 'button', class: 'btn', text: 'Cancelar', onclick: cancelarEdicionBanda }) : null,
      ]),
    ]);
  }

  function listaDeBandas() {
    if (bandasConConteo.length === 0) {
      return el('p', { class: 'vacio', text: 'Todavía no hay bandas. Agrega la primera acá arriba.' });
    }
    return el('ul', { class: 'lista' }, bandasConConteo.map(filaBanda));
  }

  function filaBanda(banda) {
    const sub = estado.banda;
    const tieneProductos = banda.numProductos > 0;
    const enConfirmacion = sub.confirmandoId === banda.id;

    return el('li', { class: 'fila' }, [
      filaAbrible(
        () => abrirBanda(banda.id),
        banda.name,
        [
          el('span', { class: 'chip', text: `Comisión ${banda.commissionPct}%` }),
          el('span', { class: 'fila-sub', text: `${banda.numProductos} producto${banda.numProductos === 1 ? '' : 's'}` }),
        ],
      ),
      el('div', { class: 'fila-acciones' }, enConfirmacion
        ? confirmacionInline(() => eliminarBanda(banda.id), () => { sub.confirmandoId = null; pintar(); })
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => iniciarEdicionBanda(banda) }),
            el('button', {
              class: 'btn btn-sm', text: 'Eliminar',
              disabled: tieneProductos ? true : null,
              title: tieneProductos ? 'Quita los productos de la banda antes de eliminarla' : null,
              onclick: () => { sub.confirmandoId = banda.id; pintar(); },
            }),
          ]),
    ]);
  }

  /* ==========================================================
     NIVEL 2: PRODUCTOS DE UNA BANDA
     ========================================================== */

  function nivelProductos() {
    return [encabezadoProductos(), formularioProducto(), listaDeProductos()];
  }

  function encabezadoProductos() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('button', { class: 'enlace-volver', onclick: volverABandas }, '‹ Volver a bandas'),
      el('div', { class: 'detalle-titulo' }, [
        el('h2', { text: bandaActual.name }),
        el('span', { class: 'chip', text: `Comisión ${bandaActual.commissionPct}%` }),
      ]),
      el('p', { class: 'muted', text: 'Los productos de esta banda. Abre uno para definir sus tallas y stock.' }),
    ]);
  }

  function formularioProducto() {
    const sub = estado.producto;
    const enEdicion = sub.editandoId !== null;

    const inputNombre = el('input', {
      id: 'prod-nombre', type: 'text', class: 'input',
      value: sub.borrador.name, placeholder: 'Ej: Polera gira 2026',
      maxlength: 80, autocomplete: 'off',
    });

    const selectTipo = el('select', { id: 'prod-tipo', class: 'input' },
      productos.TIPOS.map((t) => el('option', { value: t.valor }, t.etiqueta)));
    selectTipo.value = sub.borrador.type;

    const inputPrecio = el('input', {
      id: 'prod-precio', type: 'number', class: 'input input-num',
      value: sub.borrador.basePrice, min: 0, step: 1, placeholder: '0',
    });

    function enviar(evento) {
      evento.preventDefault();
      const datos = { name: inputNombre.value, type: selectTipo.value, basePrice: inputPrecio.value };
      sub.borrador = datos;

      const op = enEdicion
        ? productos.actualizarProducto(sub.editandoId, datos)
        : productos.crearProducto({ bandId: estado.bandaSeleccionadaId, ...datos });

      op.then(() => {
        sub.error = null;
        sub.editandoId = null;
        sub.borrador = borradorProductoVacio();
        return refrescar();
      }).catch((err) => {
        sub.error = err.message;
        pintar();
        contenedor.querySelector('#prod-nombre')?.focus();
      });
    }

    return el('form', { class: 'tarjeta form', onsubmit: enviar }, [
      el('h3', { class: 'form-titulo', text: enEdicion ? 'Editar producto' : 'Agregar producto' }),
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'prod-nombre', text: 'Nombre' }),
          inputNombre,
        ]),
        el('div', { class: 'campo' }, [
          el('label', { for: 'prod-tipo', text: 'Tipo' }),
          selectTipo,
        ]),
        el('div', { class: 'campo' }, [
          el('label', { for: 'prod-precio', text: 'Precio base' }),
          inputPrecio,
        ]),
      ]),
      sub.error ? el('p', { class: 'aviso-error', role: 'alert', text: sub.error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary', text: enEdicion ? 'Guardar cambios' : 'Agregar' }),
        enEdicion ? el('button', { type: 'button', class: 'btn', text: 'Cancelar', onclick: cancelarEdicionProducto }) : null,
      ]),
    ]);
  }

  function listaDeProductos() {
    if (productosConStock.length === 0) {
      return el('p', { class: 'vacio', text: 'Esta banda todavía no tiene productos. Agrega el primero acá arriba.' });
    }
    return el('ul', { class: 'lista' }, productosConStock.map(filaProducto));
  }

  function filaProducto(producto) {
    const sub = estado.producto;
    const enConfirmacion = sub.confirmandoId === producto.id;

    // Resumen de variantes: cuántas tallas y cuánto stock. Si no tiene
    // ninguna, lo decimos claro: el producto todavía no es vendible.
    const resumen = producto.numVariantes === 0
      ? 'sin variantes'
      : `${producto.numVariantes} ${producto.numVariantes === 1 ? 'variante' : 'variantes'} · ${producto.stockTotal} en stock`;

    return el('li', { class: 'fila' }, [
      filaAbrible(
        () => abrirProducto(producto.id),
        producto.name,
        [
          el('span', { class: 'chip', text: productos.etiquetaTipo(producto.type) }),
          el('span', { class: 'precio', text: formatearCLP(producto.basePrice) }),
          el('span', { class: 'fila-sub', text: resumen }),
        ],
      ),
      el('div', { class: 'fila-acciones' }, enConfirmacion
        ? confirmacionInline(() => eliminarProducto(producto.id), () => { sub.confirmandoId = null; pintar(); })
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => iniciarEdicionProducto(producto) }),
            el('button', { class: 'btn btn-sm', text: 'Eliminar', onclick: () => { sub.confirmandoId = producto.id; pintar(); } }),
          ]),
    ]);
  }

  /* ==========================================================
     NIVEL 3: VARIANTES DE UN PRODUCTO
     ========================================================== */

  function nivelVariantes() {
    return [encabezadoVariantes(), formularioVariante(), listaDeVariantes()];
  }

  function encabezadoVariantes() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('button', { class: 'enlace-volver', onclick: volverAProductos },
        `‹ Volver a ${bandaActual?.name ?? 'productos'}`),
      el('div', { class: 'detalle-titulo' }, [
        el('h2', { text: productoActual.name }),
        el('span', { class: 'chip', text: productos.etiquetaTipo(productoActual.type) }),
        el('span', { class: 'precio', text: `Base ${formatearCLP(productoActual.basePrice)}` }),
      ]),
      el('p', { class: 'muted', text: 'Si es ropa, agrega una talla por cada una; si no, una variante única. El stock de cada una se descontará al vender.' }),
    ]);
  }

  function formularioVariante() {
    const sub = estado.variante;
    const enEdicion = sub.editandoId !== null;

    const selectTalla = el('select', { id: 'var-talla', class: 'input' },
      variantes.TALLAS.map((t) => el('option', { value: t.valor }, t.etiqueta)));
    selectTalla.value = sub.borrador.size;

    const inputStock = el('input', {
      id: 'var-stock', type: 'number', class: 'input input-num',
      value: sub.borrador.stock, min: 0, step: 1, placeholder: '0',
    });

    // El placeholder del precio muestra el precio base, para que quede
    // claro que dejarlo vacío = usar ese precio.
    const inputPrecio = el('input', {
      id: 'var-precio', type: 'number', class: 'input input-num',
      value: sub.borrador.priceOverride, min: 0, step: 1,
      placeholder: formatearCLP(productoActual.basePrice),
    });

    function enviar(evento) {
      evento.preventDefault();
      const datos = { size: selectTalla.value, stock: inputStock.value, priceOverride: inputPrecio.value };
      sub.borrador = datos;

      const op = enEdicion
        ? variantes.actualizarVariante(sub.editandoId, datos)
        : variantes.crearVariante({ productId: estado.productoSeleccionadoId, ...datos });

      op.then(() => {
        sub.error = null;
        sub.editandoId = null;
        sub.borrador = borradorVarianteVacio();
        return refrescar();
      }).catch((err) => {
        sub.error = err.message;
        pintar();
        contenedor.querySelector('#var-talla')?.focus();
      });
    }

    return el('form', { class: 'tarjeta form', onsubmit: enviar }, [
      el('h3', { class: 'form-titulo', text: enEdicion ? 'Editar variante' : 'Agregar variante' }),
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo' }, [
          el('label', { for: 'var-talla', text: 'Talla' }),
          selectTalla,
        ]),
        el('div', { class: 'campo' }, [
          el('label', { for: 'var-stock', text: 'Stock' }),
          inputStock,
        ]),
        el('div', { class: 'campo' }, [
          el('label', { for: 'var-precio', text: 'Precio propio (opcional)' }),
          inputPrecio,
        ]),
      ]),
      sub.error ? el('p', { class: 'aviso-error', role: 'alert', text: sub.error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary', text: enEdicion ? 'Guardar cambios' : 'Agregar' }),
        enEdicion ? el('button', { type: 'button', class: 'btn', text: 'Cancelar', onclick: cancelarEdicionVariante }) : null,
      ]),
    ]);
  }

  function listaDeVariantes() {
    if (variantesActuales.length === 0) {
      return el('p', { class: 'vacio', text: 'Este producto todavía no tiene variantes, así que no se puede vender. Agrega al menos una acá arriba.' });
    }
    return el('ul', { class: 'lista' }, variantesActuales.map(filaVariante));
  }

  function filaVariante(variante) {
    const sub = estado.variante;
    const enConfirmacion = sub.confirmandoId === variante.id;

    // Precio efectivo: el propio de la variante, o el base del producto.
    const precio = variante.priceOverride ?? productoActual.basePrice;
    const sinStock = variante.stock <= 0;

    return el('li', { class: 'fila' }, [
      el('div', { class: 'fila-datos' }, [
        el('div', { class: 'fila-titulo', text: variantes.etiquetaTalla(variante.size) }),
        el('div', { class: 'fila-meta' }, [
          // Stock en ámbar cuando es 0: "mírame", hay que reponer.
          el('span', { class: sinStock ? 'chip chip-alerta' : 'chip', text: `${variante.stock} en stock` }),
          el('span', { class: 'precio', text: formatearCLP(precio) }),
          variante.priceOverride != null ? el('span', { class: 'fila-sub', text: 'precio propio' }) : null,
        ]),
      ]),
      el('div', { class: 'fila-acciones' }, enConfirmacion
        ? confirmacionInline(() => eliminarVariante(variante.id), () => { sub.confirmandoId = null; pintar(); })
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => iniciarEdicionVariante(variante) }),
            el('button', { class: 'btn btn-sm', text: 'Eliminar', onclick: () => { sub.confirmandoId = variante.id; pintar(); } }),
          ]),
    ]);
  }

  /* ==========================================================
     PIEZAS COMPARTIDAS
     ========================================================== */

  // Zona de datos clickeable (abre el detalle) + chevron. La usan las
  // filas de bandas y de productos por igual.
  function filaAbrible(alAbrir, titulo, meta) {
    return el('button', { class: 'fila-abrir', onclick: alAbrir }, [
      el('div', { class: 'fila-datos' }, [
        el('div', { class: 'fila-titulo', text: titulo }),
        el('div', { class: 'fila-meta' }, meta),
      ]),
      el('span', { class: 'fila-chevron', 'aria-hidden': 'true', text: '›' }),
    ]);
  }

  // Par de botones Sí/No para confirmar un borrado en la misma fila.
  function confirmacionInline(alConfirmar, alCancelar) {
    return [
      el('span', { class: 'confirmar-texto', text: '¿Eliminar?' }),
      el('button', { class: 'btn btn-sm btn-peligro', text: 'Sí', onclick: alConfirmar }),
      el('button', { class: 'btn btn-sm', text: 'No', onclick: alCancelar }),
    ];
  }

  /* ==========================================================
     ACCIONES
     ========================================================== */

  // --- Navegacion entre niveles ---
  function abrirBanda(id) {
    estado.bandaSeleccionadaId = id;
    estado.productoSeleccionadoId = null;
    estado.producto = { editandoId: null, confirmandoId: null, error: null, borrador: borradorProductoVacio() };
    refrescar();
  }

  function abrirProducto(id) {
    estado.productoSeleccionadoId = id;
    estado.variante = { editandoId: null, confirmandoId: null, error: null, borrador: borradorVarianteVacio() };
    refrescar();
  }

  function volverABandas() {
    estado.bandaSeleccionadaId = null;
    estado.productoSeleccionadoId = null;
    estado.banda.confirmandoId = null;
    estado.banda.error = null;
    refrescar();
  }

  function volverAProductos() {
    estado.productoSeleccionadoId = null;
    estado.producto.confirmandoId = null;
    estado.producto.error = null;
    refrescar();
  }

  // --- Bandas ---
  function iniciarEdicionBanda(banda) {
    const sub = estado.banda;
    sub.editandoId = banda.id;
    sub.borrador = { name: banda.name, commissionPct: banda.commissionPct };
    sub.error = null;
    sub.confirmandoId = null;
    pintar();
    contenedor.querySelector('#banda-nombre')?.focus();
  }

  function cancelarEdicionBanda() {
    const sub = estado.banda;
    sub.editandoId = null;
    sub.borrador = borradorBandaVacio();
    sub.error = null;
    pintar();
  }

  function eliminarBanda(id) {
    bandas.eliminarBanda(id)
      .then(() => { estado.banda.confirmandoId = null; return refrescar(); })
      .catch((err) => { estado.banda.error = err.message; estado.banda.confirmandoId = null; pintar(); });
  }

  // --- Productos ---
  function iniciarEdicionProducto(producto) {
    const sub = estado.producto;
    sub.editandoId = producto.id;
    sub.borrador = { name: producto.name, type: producto.type, basePrice: producto.basePrice };
    sub.error = null;
    sub.confirmandoId = null;
    pintar();
    contenedor.querySelector('#prod-nombre')?.focus();
  }

  function cancelarEdicionProducto() {
    const sub = estado.producto;
    sub.editandoId = null;
    sub.borrador = borradorProductoVacio();
    sub.error = null;
    pintar();
  }

  function eliminarProducto(id) {
    productos.eliminarProducto(id)
      .then(() => { estado.producto.confirmandoId = null; return refrescar(); })
      .catch((err) => { estado.producto.error = err.message; estado.producto.confirmandoId = null; pintar(); });
  }

  // --- Variantes ---
  function iniciarEdicionVariante(variante) {
    const sub = estado.variante;
    sub.editandoId = variante.id;
    sub.borrador = {
      size: variante.size ?? '',
      stock: variante.stock,
      priceOverride: variante.priceOverride ?? '',
    };
    sub.error = null;
    sub.confirmandoId = null;
    pintar();
    contenedor.querySelector('#var-talla')?.focus();
  }

  function cancelarEdicionVariante() {
    const sub = estado.variante;
    sub.editandoId = null;
    sub.borrador = borradorVarianteVacio();
    sub.error = null;
    pintar();
  }

  function eliminarVariante(id) {
    variantes.eliminarVariante(id)
      .then(() => { estado.variante.confirmandoId = null; return refrescar(); })
      .catch((err) => { estado.variante.error = err.message; estado.variante.confirmandoId = null; pintar(); });
  }

  // Deja la vista lista aunque todavia no se haya navegado a ella.
  refrescar();

  // El router usa esto para refrescar los datos al entrar a la pantalla.
  return { refrescar };
}
