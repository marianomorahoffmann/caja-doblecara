/* ============================================================
   VISTA-PRODUCTOS.JS — Pantalla "Productos"
   ------------------------------------------------------------
   El catalogo, con dos modos (una especie de "master-detail"):

     1. LISTA DE BANDAS  — todas las bandas; se gestionan aca.
     2. DETALLE DE BANDA — al abrir una banda, sus productos.

   Cual se muestra lo decide estado.bandaSeleccionadaId: si es null,
   estamos en la lista; si tiene un id, en el detalle de esa banda.

   No toca IndexedDB directo: le pide todo a bandas.js y productos.js
   (las reglas), que a su vez usan db.js (los datos). Esta pantalla
   solo sabe pintar y escuchar clicks.

   Estrategia de render: RE-RENDER COMPLETO desde el estado en cada
   cambio. Con un puñado de bandas y productos es lo mas simple, y a
   esta escala no se nota.
   ============================================================ */

import { el, formatearCLP, generarSlug } from './ui.js';
import * as bandas from './bandas.js';
import * as productos from './productos.js';

// Borradores vacios, en funciones para no compartir el mismo objeto
// entre reinicios (si fuera una constante, editar uno editaria todos).
const borradorBandaVacio    = () => ({ name: '', commissionPct: '' });
const borradorProductoVacio = () => ({ name: '', type: 'OTHER', basePrice: '' });

export function montarVistaProductos(contenedor) {
  /* Todo el estado mutable de la pantalla. Lo de cada modo va en su
     propio sub-objeto para no mezclar el form de bandas con el de
     productos. */
  const estado = {
    bandaSeleccionadaId: null,
    banda:    { editandoId: null, confirmandoId: null, error: null, borrador: borradorBandaVacio() },
    producto: { editandoId: null, confirmandoId: null, error: null, borrador: borradorProductoVacio() },
  };

  // Cache de lo ultimo leido de la base, para repintar sin reconsultar.
  let bandasConConteo = [];
  let bandaActual = null;
  let productosActuales = [];

  /* Lee de la base segun el modo y repinta. Es el punto de entrada
     que usa el router al entrar a la pantalla. */
  async function refrescar() {
    if (estado.bandaSeleccionadaId === null) {
      bandasConConteo = await bandas.listarBandasConConteo();
    } else {
      bandaActual = await bandas.obtenerBanda(estado.bandaSeleccionadaId);
      // Si la banda fue borrada desde otro lado, no hay detalle que
      // mostrar: volvemos a la lista en vez de romper.
      if (!bandaActual) {
        estado.bandaSeleccionadaId = null;
        return refrescar();
      }
      productosActuales = await productos.listarProductosDeBanda(estado.bandaSeleccionadaId);
    }
    pintar();
  }

  function pintar() {
    const piezas = estado.bandaSeleccionadaId === null
      ? modoBandas()
      : modoDetalle();
    contenedor.replaceChildren(...piezas.filter(Boolean));
  }

  /* ==========================================================
     MODO 1: LISTA DE BANDAS
     ========================================================== */

  function modoBandas() {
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
      // Toda la zona de datos es un boton que abre el detalle de la
      // banda. Es el gesto principal de la fila, asi que ocupa el
      // ancho; Editar/Eliminar quedan como acciones secundarias.
      el('button', { class: 'fila-abrir', onclick: () => abrirBanda(banda.id) }, [
        el('div', { class: 'fila-datos' }, [
          el('div', { class: 'fila-titulo', text: banda.name }),
          el('div', { class: 'fila-meta' }, [
            el('span', { class: 'chip', text: `Comisión ${banda.commissionPct}%` }),
            el('span', { class: 'fila-sub', text: `${banda.numProductos} producto${banda.numProductos === 1 ? '' : 's'}` }),
          ]),
        ]),
        el('span', { class: 'fila-chevron', 'aria-hidden': 'true', text: '›' }),
      ]),

      el('div', { class: 'fila-acciones' }, enConfirmacion
        ? [
            el('span', { class: 'confirmar-texto', text: '¿Eliminar?' }),
            el('button', { class: 'btn btn-sm btn-peligro', text: 'Sí', onclick: () => eliminarBanda(banda.id) }),
            el('button', { class: 'btn btn-sm', text: 'No', onclick: () => { sub.confirmandoId = null; pintar(); } }),
          ]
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
     MODO 2: DETALLE DE UNA BANDA (sus productos)
     ========================================================== */

  function modoDetalle() {
    return [encabezadoDetalle(), formularioProducto(), listaDeProductos()];
  }

  function encabezadoDetalle() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('button', { class: 'enlace-volver', onclick: volverABandas }, '‹ Volver a bandas'),
      el('div', { class: 'detalle-titulo' }, [
        el('h2', { text: bandaActual.name }),
        el('span', { class: 'chip', text: `Comisión ${bandaActual.commissionPct}%` }),
      ]),
      el('p', { class: 'muted', text: 'Los productos de esta banda. Las tallas de cada uno se definen en el paso siguiente.' }),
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

    // El <select> se arma a mano porque hay que fijar cual opcion queda
    // elegida (.value) despues de crear las opciones.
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
    if (productosActuales.length === 0) {
      return el('p', { class: 'vacio', text: 'Esta banda todavía no tiene productos. Agrega el primero acá arriba.' });
    }
    return el('ul', { class: 'lista' }, productosActuales.map(filaProducto));
  }

  function filaProducto(producto) {
    const sub = estado.producto;
    const enConfirmacion = sub.confirmandoId === producto.id;

    return el('li', { class: 'fila' }, [
      el('div', { class: 'fila-datos' }, [
        el('div', { class: 'fila-titulo', text: producto.name }),
        el('div', { class: 'fila-meta' }, [
          el('span', { class: 'chip', text: productos.etiquetaTipo(producto.type) }),
          // Precio en monoespaciada: los digitos se alinean y se leen
          // mejor de un vistazo, que es lo que importa en una caja.
          el('span', { class: 'precio', text: formatearCLP(producto.basePrice) }),
        ]),
      ]),

      el('div', { class: 'fila-acciones' }, enConfirmacion
        ? [
            el('span', { class: 'confirmar-texto', text: '¿Eliminar?' }),
            el('button', { class: 'btn btn-sm btn-peligro', text: 'Sí', onclick: () => eliminarProducto(producto.id) }),
            el('button', { class: 'btn btn-sm', text: 'No', onclick: () => { sub.confirmandoId = null; pintar(); } }),
          ]
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => iniciarEdicionProducto(producto) }),
            el('button', { class: 'btn btn-sm', text: 'Eliminar', onclick: () => { sub.confirmandoId = producto.id; pintar(); } }),
          ]),
    ]);
  }

  /* ==========================================================
     ACCIONES
     ========================================================== */

  // --- Navegacion entre modos ---
  function abrirBanda(id) {
    estado.bandaSeleccionadaId = id;
    // Entramos con el form de productos limpio.
    estado.producto = { editandoId: null, confirmandoId: null, error: null, borrador: borradorProductoVacio() };
    refrescar();
  }

  function volverABandas() {
    estado.bandaSeleccionadaId = null;
    estado.banda.confirmandoId = null;
    estado.banda.error = null;
    refrescar();
  }

  // --- Acciones de bandas ---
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

  // --- Acciones de productos ---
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

  // Deja la vista lista aunque todavia no se haya navegado a ella.
  refrescar();

  // El router usa esto para refrescar los datos al entrar a la pantalla.
  return { refrescar };
}
