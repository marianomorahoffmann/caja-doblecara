/* VISTA-CAJA.JS — la pantalla de venta: el catálogo de esta noche y el
   carrito.

   Las bandas van en el orden congelado al abrir (bandOrder). Los chips
   agotados se pueden apretar: sin stock no se bloquea, al cobrar se
   pregunta si está en la mesa igual. Un stock negativo se muestra como tal
   (se arregla al contar).

   Las promos activas van a la vista: una tira arriba (tocar una resalta lo
   que entra), su etiqueta junto a cada producto y, en la venta, las que se
   armaron y las que están a una unidad. */


import { el, formatearCLP, iconoTipo, inputPesos, leerPesos } from './ui.js';
import * as catalogo from './catalogo.js';
import * as variantes from './variantes.js';
import * as ventas from './ventas.js';
import * as turnos from './turnos.js';
import * as packs from './packs.js';

export function montarVistaCaja(contenedor, { alFaltarEvento, alEditarInventario } = {}) {
  const estado = {
    carrito: new Map(),
    modoPago: 'simple',
    paymentMethod: 'EFECTIVO',
    efectivoRecibido: '',
    montosMixtos: {},
    mensaje: null,
    cobrando: false,
    resaltada: null,
  };

  let arbol = [];
  let porVariante = new Map();
  let promos = [];
  let productosEvento = [];

  async function refrescar() {
    const turno = await turnos.turnoAbierto();
    arbol = ordenarPorVolumen(await catalogo.arbol(turno?.id), turno?.bandOrder);
    promos = turno ? await packs.listarPromosDeEvento(turno.id) : [];
    porVariante = catalogo.indexarPorVariante(arbol);
    productosEvento = arbol.flatMap((b) => b.productos.map((p) => ({ ...p, bandName: b.name })));

    // El carrito sobrevive a los refrescos; solo pierde lo que ya no existe.
    for (const variantId of [...estado.carrito.keys()]) {
      if (!porVariante.get(variantId)) estado.carrito.delete(variantId);
    }

    pintar();
  }

  function pintar() {
    contenedor.replaceChildren(...[
      encabezado(),
      estado.mensaje ? banner(estado.mensaje) : null,
      tiraPromos(),
      el('div', { class: 'caja-layout' }, [catalogoNodo(), carritoNodo()]),
      el('p', { class: 'ayuda caja-pie' }, [
        el('span', { text: '¿Cambió algo en la mesa? ' }),
        el('button', { class: 'enlace-toggle', type: 'button', text: 'Editar inventario y precios', onclick: () => alEditarInventario?.() }),
      ]),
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

  const activas = () => promos.filter((p) => p.activa);

  function tiraPromos() {
    const lista = activas();
    if (!lista.length) return null;
    return el('div', { class: 'promos-noche' }, [
      el('p', { class: 'promos-noche-titulo', text: 'Promos' }),
      el('div', { class: 'promos-chips' }, lista.map((p) => el('button', {
        class: `promo-chip${estado.resaltada === p.id ? ' elegida' : ''}`,
        'aria-pressed': String(estado.resaltada === p.id),
        title: 'Muestra qué productos entran',
        text: packs.frase(p, productosEvento),
        onclick: () => { estado.resaltada = estado.resaltada === p.id ? null : p.id; pintar(); },
      }))),
    ]);
  }

  function ordenarPorVolumen(bandas, orden) {
    if (!orden?.length) return bandas;
    // Lleva nombres: cada evento tiene sus propias bandas.
    const puesto = new Map(orden.map((nombre, i) => [nombre, i]));
    const alFinal = puesto.size;
    return [...bandas].sort((a, b) =>
      (puesto.get(a.name) ?? alFinal) - (puesto.get(b.name) ?? alFinal));
  }

  function catalogoNodo() {
    const conProductos = arbol.filter((b) => b.productos.some((p) => p.variantes.length > 0));
    if (conProductos.length === 0) {
      return el('div', { class: 'caja-catalogo' }, [
        el('p', { class: 'vacio', text: 'No hay productos cargados. Ve a Editar inventario y precios y carga el stock primero.' }),
      ]);
    }
    const resaltando = activas().some((p) => p.id === estado.resaltada);
    return el('div', { class: `caja-catalogo${resaltando ? ' resaltando' : ''}` }, conProductos.map(grupoBanda));
  }

  function grupoBanda(banda) {
    const conVariantes = banda.productos.filter((p) => p.variantes.length > 0);
    return el('section', { class: `grupo-banda tono-${banda.tono}` }, [
      el('div', { class: 'grupo-cabecera' }, [el('div', { class: 'grupo-titulo' }, [el('h3', { text: banda.name })])]),
      el('ul', { class: 'lista-productos' }, conVariantes.map((p) => el('li', {}, productoNodo(p)))),
    ]);
  }

  function productoNodo(producto) {
    const lista = activas();
    const resaltada = lista.find((p) => p.id === estado.resaltada);
    const rebaja = lista.find((p) => p.tipo === packs.REBAJA && packs.incluye(p, producto.id) && p.price < producto.basePrice);
    const etiquetas = lista
      .filter((p) => p.tipo !== packs.REBAJA && packs.incluye(p, producto.id))
      .map(packs.etiqueta);
    const entra = resaltada && packs.incluye(resaltada, producto.id);
    return el('div', { class: `producto-venta${entra ? ' entra-en-promo' : ''}` }, [
      el('div', { class: 'producto-cabeza' }, [
        iconoTipo(producto.type),
        el('span', { class: 'producto-nombre', text: producto.name }),
        ...etiquetas.map((t) => el('span', { class: 'etiqueta-promo', text: t })),
        rebaja
          ? el('span', { class: 'precio' }, [
              el('span', { class: 'precio-tachado', text: formatearCLP(producto.basePrice) }),
              el('span', { text: formatearCLP(rebaja.price) }),
            ])
          : el('span', { class: 'precio', text: formatearCLP(producto.basePrice) }),
      ]),
      el('div', { class: 'tallas-venta' }, producto.variantes.map((v) => chipVenta(v))),
    ]);
  }

  function chipVenta(variante) {
    const enCarrito = estado.carrito.get(variante.id) ?? 0;
    const disponible = variante.stock - enCarrito;
    const agotado = variante.stock === 0;
    const enFalta = variante.stock < 0;
    const pideDeMas = enCarrito > 0 && enCarrito > variante.stock;

    const titulo = pideDeMas
      ? `La app cuenta ${variante.stock} y en la venta hay ${enCarrito}. Al cobrar se pregunta.`
      : enFalta
        ? `La app quedó ${-variante.stock} abajo: se vendieron más de las que contaba. Se arregla al contar.`
        : agotado
          ? 'La app dice que no quedan. Se puede vender igual: al cobrar se pregunta.'
          : `Quedan ${variante.stock}`;

    const numero = pideDeMas
      ? `${enCarrito} de ${variante.stock}`
      : enFalta
        ? String(variante.stock)
        : agotado
          ? 'agotado'
          : `${enCarrito > 0 ? disponible + '/' : ''}${variante.stock}`;

    return el('button', {
      class: `chip-venta${agotado ? ' agotado' : ''}${enCarrito > 0 ? ' en-carrito' : ''}${pideDeMas || enFalta ? ' excedido' : ''}`,
      title: titulo,
      onclick: () => agregar(variante.id),
    }, [
      el('span', { class: 'chip-talla', text: variantes.etiquetaTalla(variante.size) }),
      el('span', { class: 'chip-stock', text: numero }),
    ]);
  }

  function carritoNodo() {
    const lineas = [...estado.carrito.entries()];
    const armado = armar();
    const total = armado.total;
    const sinPromos = armado.grupos.reduce((s, g) => s + g.unidades.reduce((t, u) => t + u.precio, 0), 0)
      + armado.sueltas.reduce((s, u) => s + u.precio, 0);
    const vacio = lineas.length === 0;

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

      promosAplicadas(armado.grupos),
      ...packs.casiPromos(armado.sueltas, promos, productosEvento)
        .map((texto) => el('p', { class: 'casi-promo', text: texto })),

      el('div', { class: 'carrito-total' }, [
        el('span', { text: 'Total' }),
        el('span', {}, [
          sinPromos > total ? el('span', { class: 'total-sin-promos', text: formatearCLP(sinPromos) }) : null,
          el('span', { class: 'carrito-total-monto', text: formatearCLP(total) }),
        ].filter(Boolean)),
      ]),

      seccionPago,
      btnCobrar,
    ]);
  }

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

    const vuelto = estado.paymentMethod === 'EFECTIVO' ? bloqueVuelto(total) : null;

    return el('div', {}, [botones, dividir, vuelto].filter(Boolean));
  }

  function pagoMixto(total, actualizarCobrar) {
    const faltaSpan = el('span', { class: 'mixto-falta' });

    function refrescarFalta() {
      const falta = total - sumaMixtos();
      if (falta === 0) { faltaSpan.textContent = 'Listo'; faltaSpan.className = 'mixto-falta mixto-ok'; }
      else if (falta > 0) { faltaSpan.textContent = `Falta ${formatearCLP(falta)}`; faltaSpan.className = 'mixto-falta'; }
      else { faltaSpan.textContent = `Sobra ${formatearCLP(-falta)}`; faltaSpan.className = 'mixto-falta mixto-sobra'; }
    }

    const filas = ventas.PAGOS.map((p) => {
      const input = inputPesos({
        value: estado.montosMixtos[p.valor] ?? '',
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
    const excedido = cantidad > variante.stock;

    return el('li', { class: `carrito-linea${excedido ? ' linea-excedida' : ''}` }, [
      el('div', { class: 'carrito-linea-datos' }, [
        el('span', { class: 'carrito-linea-nombre', text: producto.name + talla }),
        excedido
          ? el('span', { class: 'carrito-linea-sub carrito-linea-alerta', text: `la app cuenta ${variante.stock}` })
          : el('span', { class: 'carrito-linea-sub', text: `${formatearCLP(unit)} c/u` }),
      ]),
      el('div', { class: 'stepper' }, [
        el('button', { class: 'btn btn-sm', text: '−', 'aria-label': 'Quitar uno', onclick: () => cambiar(variantId, -1) }),
        el('span', { class: 'stepper-num', text: String(cantidad) }),
        el('button', { class: 'btn btn-sm', text: '+', 'aria-label': 'Agregar uno', onclick: () => cambiar(variantId, +1) }),
      ]),
      el('span', { class: 'carrito-linea-sub carrito-linea-monto', text: formatearCLP(unit * cantidad) }),
      el('button', { class: 'carrito-quitar', 'aria-label': 'Quitar', text: '×', onclick: () => quitar(variantId) }),
    ]);
  }

  function bloqueVuelto(total) {
    const recibido = leerPesos(estado.efectivoRecibido);
    const valido = recibido !== null;
    const vuelto = recibido - total;

    const etiquetaVuelto = el('span', {
      class: `vuelto-monto${valido && vuelto < 0 ? ' vuelto-negativo' : ''}`,
      text: valido ? formatearCLP(vuelto) : '—',
    });

    const input = inputPesos({ value: estado.efectivoRecibido, 'aria-label': 'Efectivo recibido' });
    input.addEventListener('input', () => {
      estado.efectivoRecibido = input.value;
      const r = leerPesos(input.value);
      etiquetaVuelto.textContent = r !== null ? formatearCLP(r - total) : '—';
      etiquetaVuelto.classList.toggle('vuelto-negativo', r !== null && r < total);
    });

    return el('div', { class: 'vuelto' }, [
      el('label', { class: 'fila-monto' }, [el('span', { text: 'Recibí' }), input]),
      el('div', { class: 'vuelto-resultado' }, [el('span', { text: 'Vuelto' }), etiquetaVuelto]),
    ]);
  }

  // La misma promo dos veces va en una sola línea.
  function promosAplicadas(grupos) {
    if (!grupos.length) return null;
    const porPromo = new Map();
    for (const g of grupos) {
      const acc = porPromo.get(g.promo.id) ?? { promo: g.promo, veces: 0, ahorro: 0 };
      acc.veces += 1;
      acc.ahorro += g.ahorro;
      porPromo.set(g.promo.id, acc);
    }
    return el('ul', { class: 'promos-aplicadas' }, [...porPromo.values()].map(({ promo, veces, ahorro }) =>
      el('li', { class: 'promo-aplicada' }, [
        el('span', { text: packs.frase(promo, productosEvento) + (veces > 1 ? ` · ×${veces}` : '') }),
        el('span', { class: 'promo-aplicada-monto', text: `−${formatearCLP(ahorro)}` }),
      ])));
  }

  // Con las promos del evento ya aplicadas: lo mismo que cobra registrarVenta.
  function armar() {
    const lineas = [...estado.carrito].map(([variantId, cantidad]) => ({ variantId, cantidad }));
    return ventas.armarCarrito(lineas, (id) => porVariante.get(id), promos);
  }

  function calcularTotal() {
    return armar().total;
  }

  function sumaMixtos() {
    return ventas.PAGOS.reduce((s, p) => s + (leerPesos(estado.montosMixtos[p.valor]) ?? 0), 0);
  }

  function cobroValido(total) {
    if (total <= 0) return false;
    if (estado.modoPago === 'simple') return true;
    return Math.round(sumaMixtos()) === Math.round(total);
  }

  function agregar(variantId) {
    if (!porVariante.get(variantId)) return;
    estado.carrito.set(variantId, (estado.carrito.get(variantId) ?? 0) + 1);
    estado.mensaje = null;
    pintar();
  }

  function cambiar(variantId, delta) {
    const nuevo = (estado.carrito.get(variantId) ?? 0) + delta;
    if (nuevo <= 0) estado.carrito.delete(variantId);
    else estado.carrito.set(variantId, nuevo);
    pintar();
  }

  function quitar(variantId) {
    estado.carrito.delete(variantId);
    pintar();
  }

  function preguntaDeStock(faltantes) {
    const lineas = faltantes
      .map((f) => `· ${f.nombre}: se venden ${f.piden} y la app cuenta ${f.quedan}`)
      .join('\n');

    return `La app dice que no quedan:

${lineas}

¿Está en la caja igual?

Si contestas que sí, la venta se registra y la diferencia aparece en el conteo del cierre.`;
  }

  async function cobrar(evento) {
    if (estado.cobrando) return;
    estado.cobrando = true;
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

    const payments = estado.modoPago === 'simple'
      ? [{ method: estado.paymentMethod, amount: total }]
      : ventas.PAGOS
          .filter((p) => String(estado.montosMixtos[p.valor] ?? '').trim() !== '')
          .map((p) => ({ method: p.valor, amount: estado.montosMixtos[p.valor] }));

    const turno = await turnos.turnoAbierto();
    if (!turno) {
      estado.mensaje = {
        tipo: 'error',
        texto: 'No hay ninguna caja abierta: la venta no se registró.',
        accion: { texto: 'Ir a eventos', onclick: () => alFaltarEvento?.() },
      };
      pintar();
      return;
    }

    try {
      let resultado = await ventas.registrarVenta({ lineas, payments, shiftId: turno.id });

      if (!resultado.ok) {
        if (!window.confirm(preguntaDeStock(resultado.faltantes))) {
          estado.mensaje = null;
          await refrescar();
          return;
        }
        resultado = await ventas.registrarVenta({
          lineas, payments, shiftId: turno.id, sinStock: true,
        });
      }

      let texto = `Venta registrada — ${formatearCLP(total)}`;
      if (estado.modoPago === 'simple' && estado.paymentMethod === 'EFECTIVO' && estado.efectivoRecibido !== '') {
        const vuelto = (leerPesos(estado.efectivoRecibido) ?? NaN) - total;
        if (vuelto >= 0) texto += ` · Vuelto ${formatearCLP(vuelto)}`;
      } else if (estado.modoPago === 'mixto') {
        texto += ' · ' + payments.map((p) => `${ventas.etiquetaPago(p.method)} ${formatearCLP(leerPesos(p.amount))}`).join(' · ');
      }

      estado.carrito.clear();
      estado.efectivoRecibido = '';
      estado.montosMixtos = {};
      estado.modoPago = 'simple';
      estado.mensaje = { tipo: 'ok', texto };
      await refrescar();
    } catch (err) {
      estado.mensaje = { tipo: 'error', texto: err.message };
      await refrescar();
    }
  }

  return { refrescar };
}
