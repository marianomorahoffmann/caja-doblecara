/* ============================================================
   VISTA-CAJA.JS — Pantalla "Caja"
   ------------------------------------------------------------
   La pantalla de venta, la razón de ser del proyecto. Dos zonas:

     CATÁLOGO (izquierda) — productos agrupados por banda; cada talla
       es un botón con su stock. Tocarlo agrega una unidad a la venta.
     CARRITO (derecha)    — la venta que se está armando: líneas con
       cantidad, total, medio de pago, vuelto, y el botón Cobrar.

   Al cobrar se llama a ventas.registrarVenta, que descuenta el stock
   y guarda todo atómicamente. Después el catálogo se recarga con el
   stock ya actualizado.

   Toca IndexedDB solo a través de los dominios (bandas, productos,
   variantes, ventas, turnos). Render por re-render completo.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';
import * as ventas from './ventas.js';
import * as turnos from './turnos.js';

export function montarVistaCaja(contenedor) {
  const estado = {
    carrito: new Map(),        // variantId -> cantidad
    paymentMethod: 'EFECTIVO',
    efectivoRecibido: '',
    mensaje: null,             // { tipo: 'ok'|'error', texto }
  };

  let catalogo = [];           // bandas -> productos -> variantes
  let porVariante = new Map(); // variantId -> { variante, producto, banda }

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

    // Índice plano para buscar los datos de una variante al vuelo (carrito).
    porVariante = new Map();
    for (const banda of catalogo) {
      for (const producto of banda.productos) {
        for (const variante of producto.variantes) {
          porVariante.set(variante.id, { variante, producto, banda });
        }
      }
    }

    // Si algo del carrito ya no existe o quedó sin stock, lo depuramos.
    for (const variantId of [...estado.carrito.keys()]) {
      const info = porVariante.get(variantId);
      if (!info) { estado.carrito.delete(variantId); continue; }
      const tope = info.variante.stock;
      if (tope <= 0) estado.carrito.delete(variantId);
      else if (estado.carrito.get(variantId) > tope) estado.carrito.set(variantId, tope);
    }

    pintar();
  }

  function pintar() {
    // filter(Boolean): sin esto, un null se colaría como el texto "null"
    // (replaceChildren convierte los no-nodos en texto).
    contenedor.replaceChildren(...[
      encabezado(),
      estado.mensaje ? banner(estado.mensaje) : null,
      el('div', { class: 'caja-layout' }, [catalogoNodo(), carritoNodo()]),
    ].filter(Boolean));
  }

  function encabezado() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('h2', { text: 'Caja' }),
      el('p', { class: 'muted', text: 'Toca una talla para sumarla a la venta. Revisa el total a la derecha y cobra.' }),
    ]);
  }

  function banner({ tipo, texto }) {
    return el('div', { class: `banner-caja banner-${tipo}`, role: 'status' }, [
      el('span', { text: texto }),
      el('button', { class: 'banner-cerrar', 'aria-label': 'Cerrar', text: '×', onclick: () => { estado.mensaje = null; pintar(); } }),
    ]);
  }

  /* ---------- Catálogo ---------- */

  function catalogoNodo() {
    // Solo mostramos bandas que tengan algún producto con variantes.
    const conProductos = catalogo.filter((b) => b.productos.some((p) => p.variantes.length > 0));
    if (conProductos.length === 0) {
      return el('div', { class: 'caja-catalogo' }, [
        el('p', { class: 'vacio', text: 'No hay productos cargados. Ve a Inventario y carga el stock primero.' }),
      ]);
    }
    return el('div', { class: 'caja-catalogo' }, conProductos.map(grupoBanda));
  }

  function grupoBanda(banda) {
    const conVariantes = banda.productos.filter((p) => p.variantes.length > 0);
    return el('section', { class: 'grupo-banda' }, [
      el('div', { class: 'grupo-cabecera' }, [el('div', { class: 'grupo-titulo' }, [el('h3', { text: banda.name })])]),
      el('ul', { class: 'lista-productos' }, conVariantes.map((p) => el('li', {}, productoNodo(p)))),
    ]);
  }

  function productoNodo(producto) {
    return el('div', { class: 'producto-venta' }, [
      el('div', { class: 'producto-cabeza' }, [
        el('span', { class: 'producto-nombre', text: producto.name }),
        el('span', { class: 'precio', text: formatearCLP(producto.basePrice) }),
      ]),
      el('div', { class: 'tallas-venta' }, producto.variantes.map((v) => chipVenta(v))),
    ]);
  }

  function chipVenta(variante) {
    const enCarrito = estado.carrito.get(variante.id) ?? 0;
    const disponible = variante.stock - enCarrito;   // lo que aún se puede agregar
    const agotado = variante.stock <= 0;
    const sinDisponible = disponible <= 0;

    return el('button', {
      class: `chip-venta${agotado ? ' agotado' : ''}${enCarrito > 0 ? ' en-carrito' : ''}`,
      disabled: sinDisponible ? true : null,
      title: agotado ? 'Sin stock' : `Quedan ${variante.stock}`,
      onclick: () => agregar(variante.id),
    }, [
      el('span', { class: 'chip-talla', text: variantes.etiquetaTalla(variante.size) }),
      el('span', { class: 'chip-stock', text: agotado ? 'agotado' : `${variante.stock}` }),
    ]);
  }

  /* ---------- Carrito ---------- */

  function carritoNodo() {
    const lineas = [...estado.carrito.entries()];
    const total = calcularTotal();

    return el('aside', { class: 'caja-carrito' }, [
      el('h3', { class: 'carrito-titulo', text: 'Venta' }),

      lineas.length === 0
        ? el('p', { class: 'carrito-vacio', text: 'Toca un producto para agregarlo.' })
        : el('ul', { class: 'carrito-lineas' }, lineas.map(([variantId, cantidad]) => lineaCarrito(variantId, cantidad))),

      el('div', { class: 'carrito-total' }, [
        el('span', { text: 'Total' }),
        el('span', { class: 'carrito-total-monto', text: formatearCLP(total) }),
      ]),

      // Medio de pago
      el('div', { class: 'pagos' }, ventas.PAGOS.map((p) =>
        el('button', {
          class: `btn btn-sm pago${estado.paymentMethod === p.valor ? ' pago-activo' : ''}`,
          text: p.etiqueta,
          onclick: () => { estado.paymentMethod = p.valor; pintar(); },
        }))),

      // Vuelto (solo efectivo)
      estado.paymentMethod === 'EFECTIVO' ? bloqueVuelto(total) : null,

      el('button', {
        class: 'btn btn-primary btn-cobrar',
        disabled: lineas.length === 0 ? true : null,
        text: lineas.length === 0 ? 'Cobrar' : `Cobrar ${formatearCLP(total)}`,
        onclick: cobrar,
      }),
    ]);
  }

  function lineaCarrito(variantId, cantidad) {
    const info = porVariante.get(variantId);
    if (!info) return null;
    const { variante, producto } = info;
    const unit = ventas.precioDeVariante(variante, producto);
    const talla = variante.size ? ` · ${variantes.etiquetaTalla(variante.size)}` : '';
    const topeAlcanzado = cantidad >= variante.stock;

    return el('li', { class: 'carrito-linea' }, [
      el('div', { class: 'carrito-linea-datos' }, [
        el('span', { class: 'carrito-linea-nombre', text: producto.name + talla }),
        el('span', { class: 'carrito-linea-sub', text: `${formatearCLP(unit)} c/u` }),
      ]),
      el('div', { class: 'stepper' }, [
        el('button', { class: 'btn btn-sm', text: '−', 'aria-label': 'Quitar uno', onclick: () => cambiar(variantId, -1) }),
        el('span', { class: 'stepper-num', text: String(cantidad) }),
        el('button', { class: 'btn btn-sm', text: '+', 'aria-label': 'Agregar uno', disabled: topeAlcanzado ? true : null, onclick: () => cambiar(variantId, +1) }),
      ]),
      el('span', { class: 'carrito-linea-sub carrito-linea-monto', text: formatearCLP(unit * cantidad) }),
      el('button', { class: 'carrito-quitar', 'aria-label': 'Quitar', text: '×', onclick: () => quitar(variantId) }),
    ]);
  }

  function bloqueVuelto(total) {
    const recibido = Number(estado.efectivoRecibido);
    const valido = estado.efectivoRecibido !== '' && Number.isFinite(recibido);
    const vuelto = recibido - total;

    const input = el('input', {
      type: 'number', class: 'input input-num', min: 0, step: 100,
      value: estado.efectivoRecibido, placeholder: '0',
      'aria-label': 'Efectivo recibido',
    });
    // No re-renderizamos en cada tecla: leemos el valor al vuelo y solo
    // actualizamos el texto del vuelto, para no perder el foco del input.
    input.addEventListener('input', () => {
      estado.efectivoRecibido = input.value;
      const r = Number(input.value);
      etiquetaVuelto.textContent = (input.value !== '' && Number.isFinite(r))
        ? formatearCLP(r - total)
        : '—';
      etiquetaVuelto.classList.toggle('vuelto-negativo', input.value !== '' && r < total);
    });

    const etiquetaVuelto = el('span', {
      class: `vuelto-monto${valido && vuelto < 0 ? ' vuelto-negativo' : ''}`,
      text: valido ? formatearCLP(vuelto) : '—',
    });

    return el('div', { class: 'vuelto' }, [
      el('label', { class: 'campo' }, [el('span', { class: 'vuelto-label', text: 'Recibí' }), input]),
      el('div', { class: 'vuelto-resultado' }, [el('span', { text: 'Vuelto' }), etiquetaVuelto]),
    ]);
  }

  /* ---------- Acciones ---------- */

  function calcularTotal() {
    let total = 0;
    for (const [variantId, cantidad] of estado.carrito) {
      const info = porVariante.get(variantId);
      if (info) total += ventas.precioDeVariante(info.variante, info.producto) * cantidad;
    }
    return total;
  }

  function agregar(variantId) {
    const info = porVariante.get(variantId);
    if (!info) return;
    const actual = estado.carrito.get(variantId) ?? 0;
    if (actual >= info.variante.stock) return;   // no vender más de lo que hay
    estado.carrito.set(variantId, actual + 1);
    estado.mensaje = null;
    pintar();
  }

  function cambiar(variantId, delta) {
    const info = porVariante.get(variantId);
    const actual = estado.carrito.get(variantId) ?? 0;
    const nuevo = actual + delta;
    if (nuevo <= 0) { estado.carrito.delete(variantId); }
    else if (info && nuevo > info.variante.stock) { return; }
    else { estado.carrito.set(variantId, nuevo); }
    pintar();
  }

  function quitar(variantId) {
    estado.carrito.delete(variantId);
    pintar();
  }

  async function cobrar() {
    const total = calcularTotal();
    const lineas = [...estado.carrito.entries()].map(([variantId, cantidad]) => ({ variantId, cantidad }));

    try {
      const turno = await turnos.turnoActual();
      await ventas.registrarVenta({ lineas, paymentMethod: estado.paymentMethod, shiftId: turno.id });

      // Mensaje de confirmación, con vuelto si fue efectivo.
      let texto = `Venta registrada — ${formatearCLP(total)}`;
      if (estado.paymentMethod === 'EFECTIVO' && estado.efectivoRecibido !== '') {
        const vuelto = Number(estado.efectivoRecibido) - total;
        if (Number.isFinite(vuelto) && vuelto >= 0) texto += ` · Vuelto ${formatearCLP(vuelto)}`;
      }

      estado.carrito.clear();
      estado.efectivoRecibido = '';
      estado.mensaje = { tipo: 'ok', texto };
      await refrescar();   // recarga el stock ya descontado
    } catch (err) {
      estado.mensaje = { tipo: 'error', texto: err.message };
      await refrescar();   // por si el stock cambió, reflejarlo
    }
  }

  // Deja la vista lista aunque todavía no se haya navegado a ella.
  refrescar();

  return { refrescar };
}
