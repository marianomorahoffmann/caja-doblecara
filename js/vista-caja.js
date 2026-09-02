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

import { el, formatearCLP, iconoTipo } from './ui.js';
import * as catalogo from './catalogo.js';
import * as variantes from './variantes.js';
import * as ventas from './ventas.js';
import * as turnos from './turnos.js';

export function montarVistaCaja(contenedor, { alFaltarEvento } = {}) {
  const estado = {
    carrito: new Map(),        // variantId -> cantidad
    modoPago: 'simple',        // 'simple' | 'mixto'
    paymentMethod: 'EFECTIVO', // medio elegido en modo simple
    efectivoRecibido: '',      // para el vuelto en efectivo (modo simple)
    montosMixtos: {},          // método -> monto (texto), en modo mixto
    // { tipo: 'ok'|'error', texto, accion? }. La acción es un botón dentro
    // del aviso, para cuando el mensaje tiene una salida concreta.
    mensaje: null,
    /* Hay un cobro en curso. Existe para que un segundo click no arranque
       una SEGUNDA venta mientras la primera todavía está guardando: ver
       la explicación completa en cobrar(). */
    cobrando: false,
  };

  let arbol = [];              // bandas -> productos -> variantes
  let porVariante = new Map(); // variantId -> { variante, producto, banda }

  async function refrescar() {
    // Solo lo que se trajo a esta tocata (catalogo.soloVisibles): en la
    // pantalla donde se cobra, un botón de más es uno que hay que
    // esquivar con gente esperando.
    const turno = await turnos.turnoAbierto();
    arbol = ordenarPorVolumen(
      catalogo.soloVisibles(await catalogo.arbol(), turno),
      turno?.bandOrder,
    );
    // Índice plano para buscar los datos de una variante al vuelo (carrito).
    porVariante = catalogo.indexarPorVariante(arbol);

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
    ]);
  }

  function banner({ tipo, texto, accion }) {
    return el('div', { class: `banner-caja banner-${tipo}`, role: 'status' }, [
      el('span', { text: texto }),
      accion ? el('button', { class: 'btn btn-sm', text: accion.texto, onclick: accion.onclick }) : null,
      el('button', { class: 'banner-cerrar', 'aria-label': 'Cerrar', text: '×', onclick: () => { estado.mensaje = null; pintar(); } }),
    ].filter(Boolean));
  }

  /* ---------- Catálogo ---------- */

  /* Las bandas que más vendieron, arriba. El orden viene congelado desde
     la apertura del evento (turnos.abrirTurno): acá solo se aplica.

     La caja es la única pantalla que ordena así. El inventario y el
     cierre siguen alfabéticos, que es como se busca algo puntual; en la
     caja lo que importa es tener a mano lo que más se toca.

     Sin lista —un evento viejo, o el primero de todos— queda el orden
     alfabético del catálogo, que es de donde viene el árbol. Las bandas
     que no están en la lista van al final, entre ellas por nombre: si
     una se creó durante el evento, todavía no vendió nada. */
  function ordenarPorVolumen(bandas, orden) {
    if (!orden?.length) return bandas;
    const puesto = new Map(orden.map((bandId, i) => [bandId, i]));
    const alFinal = puesto.size;
    return [...bandas].sort((a, b) =>
      (puesto.get(a.id) ?? alFinal) - (puesto.get(b.id) ?? alFinal));
  }

  function catalogoNodo() {
    // Solo mostramos bandas que tengan algún producto con variantes.
    const conProductos = arbol.filter((b) => b.productos.some((p) => p.variantes.length > 0));
    if (conProductos.length === 0) {
      return el('div', { class: 'caja-catalogo' }, [
        el('p', { class: 'vacio', text: 'No hay productos cargados. Ve a Inventario y carga el stock primero.' }),
      ]);
    }
    return el('div', { class: 'caja-catalogo' }, conProductos.map(grupoBanda));
  }

  function grupoBanda(banda) {
    const conVariantes = banda.productos.filter((p) => p.variantes.length > 0);
    return el('section', { class: `grupo-banda tono-${banda.tono}` }, [
      el('div', { class: 'grupo-cabecera' }, [el('div', { class: 'grupo-titulo' }, [el('h3', { text: banda.name })])]),
      el('ul', { class: 'lista-productos' }, conVariantes.map((p) => el('li', {}, productoNodo(p)))),
    ]);
  }

  function productoNodo(producto) {
    return el('div', { class: 'producto-venta' }, [
      el('div', { class: 'producto-cabeza' }, [
        iconoTipo(producto.type),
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
    // Hay stock, pero está todo en el carrito: no queda nada que agregar.
    const todoEnCarrito = !agotado && disponible <= 0;

    /* Los dos casos apagan el botón, pero por motivos distintos, así que
       lo dicen distinto. Antes los dos se veían igual y el tooltip seguía
       diciendo "Quedan 3" sobre un botón que no respondía. */
    const titulo = agotado
      ? 'Sin stock'
      : todoEnCarrito
        ? `Las ${variante.stock} están en la venta`
        : `Quedan ${variante.stock}`;

    return el('button', {
      class: `chip-venta${agotado ? ' agotado' : ''}${enCarrito > 0 ? ' en-carrito' : ''}`,
      disabled: agotado || todoEnCarrito ? true : null,
      title: titulo,
      onclick: () => agregar(variante.id),
    }, [
      el('span', { class: 'chip-talla', text: variantes.etiquetaTalla(variante.size) }),
      el('span', { class: 'chip-stock', text: agotado ? 'agotado' : `${enCarrito > 0 ? disponible + '/' : ''}${variante.stock}` }),
    ]);
  }

  /* ---------- Carrito ---------- */

  function carritoNodo() {
    const lineas = [...estado.carrito.entries()];
    const total = calcularTotal();
    const vacio = lineas.length === 0;

    // El botón Cobrar se crea antes que la sección de pago, porque el
    // modo mixto necesita habilitarlo/deshabilitarlo en vivo mientras se
    // tipean los montos (sin re-renderizar, para no perder el foco).
    const btnCobrar = el('button', { class: 'btn btn-primary btn-cobrar', onclick: cobrar });
    const actualizarCobrar = () => {
      btnCobrar.disabled = !cobroValido(total);
      btnCobrar.textContent = vacio ? 'Cobrar' : `Cobrar ${formatearCLP(total)}`;
    };

    const seccionPago = vacio
      ? null
      : (estado.modoPago === 'simple' ? pagoSimple(total) : pagoMixto(total, actualizarCobrar));

    actualizarCobrar();

    return el('aside', { class: 'caja-carrito' }, [
      el('h3', { class: 'carrito-titulo', text: 'Venta' }),

      vacio
        ? el('p', { class: 'carrito-vacio', text: 'Toca un producto para agregarlo.' })
        : el('ul', { class: 'carrito-lineas' }, lineas.map(([variantId, cantidad]) => lineaCarrito(variantId, cantidad))),

      el('div', { class: 'carrito-total' }, [
        el('span', { text: 'Total' }),
        el('span', { class: 'carrito-total-monto', text: formatearCLP(total) }),
      ]),

      seccionPago,
      btnCobrar,
    ]);
  }

  /* Sección de pago SIMPLE: los tres medios como toggle, y un enlace para
     pasar a dividir el pago. */
  function pagoSimple(total) {
    const botones = el('div', { class: 'pagos' }, ventas.PAGOS.map((p) =>
      el('button', {
        class: `btn btn-sm pago${estado.paymentMethod === p.valor ? ' pago-activo' : ''}`,
        text: p.etiqueta,
        onclick: () => { estado.paymentMethod = p.valor; pintar(); },
      })));

    const dividir = el('button', {
      class: 'enlace-toggle', type: 'button', text: 'Dividir en varios medios',
      onclick: () => { estado.modoPago = 'mixto'; estado.montosMixtos = {}; pintar(); },
    });

    // El vuelto solo aplica al efectivo.
    const vuelto = estado.paymentMethod === 'EFECTIVO' ? bloqueVuelto(total) : null;

    return el('div', {}, [botones, dividir, vuelto].filter(Boolean));
  }

  /* Sección de pago MIXTO: un monto por medio, y cuánto falta para llegar
     al total. La "Falta/Sobra/Listo" y el botón Cobrar se actualizan en
     vivo al tipear, sin re-renderizar (para no perder el foco del input). */
  function pagoMixto(total, actualizarCobrar) {
    const faltaSpan = el('span', { class: 'mixto-falta' });

    function refrescarFalta() {
      const falta = total - sumaMixtos();
      if (falta === 0) { faltaSpan.textContent = 'Listo'; faltaSpan.className = 'mixto-falta mixto-ok'; }
      else if (falta > 0) { faltaSpan.textContent = `Falta ${formatearCLP(falta)}`; faltaSpan.className = 'mixto-falta'; }
      else { faltaSpan.textContent = `Sobra ${formatearCLP(-falta)}`; faltaSpan.className = 'mixto-falta mixto-sobra'; }
    }

    const filas = ventas.PAGOS.map((p) => {
      const input = el('input', {
        type: 'number', class: 'input input-num', min: 0, step: 100,
        value: estado.montosMixtos[p.valor] ?? '', placeholder: '0',
        'aria-label': `Monto en ${p.etiqueta}`,
      });
      input.addEventListener('input', () => {
        estado.montosMixtos[p.valor] = input.value;
        refrescarFalta();
        actualizarCobrar();
      });
      return el('div', { class: 'fila-monto' }, [
        el('span', { text: p.etiqueta }),
        input,
      ]);
    });

    refrescarFalta();

    return el('div', { class: 'mixto' }, [
      ...filas,
      el('div', { class: 'mixto-estado' }, [
        el('span', { class: 'muted', text: `Total ${formatearCLP(total)}` }),
        faltaSpan,
      ]),
      el('button', {
        class: 'enlace-toggle', type: 'button', text: 'Volver a pago simple',
        onclick: () => { estado.modoPago = 'simple'; pintar(); },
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

    // La etiqueta se declara ANTES del input que la actualiza. Al revés
    // también funciona (el listener corre mucho después, cuando la
    // variable ya existe), pero se lee de atrás para adelante.
    const etiquetaVuelto = el('span', {
      class: `vuelto-monto${valido && vuelto < 0 ? ' vuelto-negativo' : ''}`,
      text: valido ? formatearCLP(vuelto) : '—',
    });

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

    /* "Recibí" va como fila de monto, igual que los medios del pago
       mixto: es la misma pregunta y así el campo cae donde el ojo ya lo
       está esperando (ver .fila-monto). */
    return el('div', { class: 'vuelto' }, [
      el('label', { class: 'fila-monto' }, [el('span', { text: 'Recibí' }), input]),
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

  // Suma de los montos tipeados en modo mixto.
  function sumaMixtos() {
    return ventas.PAGOS.reduce((s, p) => s + (Number(estado.montosMixtos[p.valor]) || 0), 0);
  }

  // ¿Se puede cobrar? En simple, basta con que haya carrito. En mixto,
  // además los montos deben sumar exactamente el total.
  function cobroValido(total) {
    if (total <= 0) return false;
    if (estado.modoPago === 'simple') return true;
    return Math.round(sumaMixtos()) === Math.round(total);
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

  /* Cobrar es asincrónico: entre el click y el "Venta registrada" pasan
     unos milisegundos en los que el botón seguía vivo y clickeable. Un
     doble click —o un touchpad con el click sensible— alcanzaba para
     registrar DOS ventas por una compra, y quien atiende no se enteraba:
     el segundo banner de confirmación tapaba al primero.

     El descuadre aparecía recién al cerrar, sin nada que lo explicara.
     Por eso la guarda: el primer click cierra la puerta, y el 'finally'
     la vuelve a abrir pase lo que pase. */
  async function cobrar(evento) {
    if (estado.cobrando) return;
    estado.cobrando = true;
    // Además del flag, apagamos el botón: el flag evita la venta doble,
    // esto evita que el botón parezca disponible mientras no lo está.
    if (evento?.currentTarget) evento.currentTarget.disabled = true;

    try {
      await procesarCobro();
    } finally {
      estado.cobrando = false;
    }
  }

  async function procesarCobro() {
    const total = calcularTotal();
    const lineas = [...estado.carrito.entries()].map(([variantId, cantidad]) => ({ variantId, cantidad }));

    // Arma los pagos según el modo.
    const payments = estado.modoPago === 'simple'
      ? [{ method: estado.paymentMethod, amount: total }]
      : ventas.PAGOS
          .map((p) => ({ method: p.valor, amount: Number(estado.montosMixtos[p.valor]) || 0 }))
          .filter((p) => p.amount > 0);

    /* Sin evento abierto no se cobra. Antes se abría uno solo, con
       efectivo inicial en cero, para no bloquear una venta con gente
       esperando — pero ese evento nace roto: el efectivo inicial es
       inmutable a propósito, así que NUNCA va a poder cuadrar.

       Y es alcanzable sin hacer nada raro: dos ventanas abiertas (o la
       PWA instalada más la pestaña del navegador), se cierra el evento
       en una, la otra sigue mostrando la caja, y un click en Cobrar
       crea el fantasma. Abrirlo bien son dos clicks. */
    const turno = await turnos.turnoAbierto();
    if (!turno) {
      estado.mensaje = {
        tipo: 'error',
        texto: 'No hay ningún evento abierto: la venta no se registró.',
        accion: { texto: 'Abrir un evento', onclick: () => alFaltarEvento?.() },
      };
      pintar();
      return;
    }

    try {
      await ventas.registrarVenta({ lineas, payments, shiftId: turno.id });

      // Mensaje de confirmación. En simple con efectivo, muestra el vuelto;
      // en mixto, el desglose de cuánto entró por cada medio.
      let texto = `Venta registrada — ${formatearCLP(total)}`;
      if (estado.modoPago === 'simple' && estado.paymentMethod === 'EFECTIVO' && estado.efectivoRecibido !== '') {
        const vuelto = Number(estado.efectivoRecibido) - total;
        if (Number.isFinite(vuelto) && vuelto >= 0) texto += ` · Vuelto ${formatearCLP(vuelto)}`;
      } else if (estado.modoPago === 'mixto') {
        texto += ' · ' + payments.map((p) => `${ventas.etiquetaPago(p.method)} ${formatearCLP(p.amount)}`).join(' · ');
      }

      estado.carrito.clear();
      estado.efectivoRecibido = '';
      estado.montosMixtos = {};
      estado.modoPago = 'simple';
      estado.mensaje = { tipo: 'ok', texto };
      await refrescar();   // recarga el stock ya descontado
    } catch (err) {
      estado.mensaje = { tipo: 'error', texto: err.message };
      await refrescar();   // por si el stock cambió, reflejarlo
    }
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
