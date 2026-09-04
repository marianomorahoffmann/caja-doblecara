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

   ------------------------------------------------------------
   SIN STOCK NO SE BLOQUEA: SE PREGUNTA (§4.16)
   ------------------------------------------------------------
   Los botones de una talla agotada siguen apretándose y el carrito
   acepta más unidades de las que la app cuenta. Al cobrar aparece la
   pregunta —"la app dice que no quedan, ¿está en la caja igual?"— y la
   respuesta la da quien tiene la pila delante.

   No es una tolerancia: es la jerarquía del §4.16, que tiene tres
   escalones y en este orden. Manda la mercadería que está sobre la
   mesa, después el servidor, después este equipo. Con dos cajas
   vendiendo de la misma pila el número de la app se atrasa treinta
   segundos, y negarse a cobrar por eso, con gente esperando, es peor
   que un número negativo. La diferencia cae en el conteo del cierre.

   ------------------------------------------------------------
   La pantalla se mueve sola, y con cuidado
   ------------------------------------------------------------
   Cuando la otra caja vende, el stock de acá baja (js/refresco.js). Es
   el entregable de la Fase 5 y también el riesgo más obvio: repintar la
   pantalla donde alguien está cobrando puede robarle el foco a mitad de
   un número. Por eso el repintado se saltea si esta vista no está
   visible o si hay un campo con el foco puesto — lo que llegó no se
   pierde, se dibuja en la vuelta siguiente.
   ============================================================ */

import { el, formatearCLP, iconoTipo } from './ui.js';
import * as catalogo from './catalogo.js';
import * as variantes from './variantes.js';
import * as ventas from './ventas.js';
import * as turnos from './turnos.js';
import * as sesion from './sesion.js';
import * as refresco from './refresco.js';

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
    /* Hace rato que este equipo no habla con el servidor. Se guarda para
       poder repintar solo cuando CAMBIA: el motor avisa cada treinta
       segundos y repintar la caja en cada aviso sería mover la pantalla
       donde se cobra por nada. */
    sinSenal: false,
    // Si no hay sesión, el silencio no significa nada y no se avisa.
    conCuenta: false,
  };

  let arbol = [];              // bandas -> productos -> variantes
  let porVariante = new Map(); // variantId -> { variante, producto, banda }

  /* Si la última vez que se miró había un evento abierto. Sirve para
     una sola cosa, y es del §4.18: cuando la otra caja cierra, el cierre
     baja y este equipo se queda de golpe sin evento
     (js/refresco.js). Sin esto, quien está acá se enteraría recién al
     apretar Cobrar — y mientras tanto seguiría armando ventas que no
     tienen dónde entrar. */
  let habiaEvento = false;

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

    /* Del carrito solo se saca lo que YA NO EXISTE. Antes también se
       recortaba lo que se había quedado sin stock, y desde el §4.16 eso
       sería borrar en silencio lo que alguien puso a propósito: si la
       otra caja vendió las dos últimas mientras acá se armaba la venta,
       la polera que está sobre el mostrador sigue estando. El número se
       arregla al cerrar; lo que no se puede es hacer desaparecer una
       línea con el cliente esperando. */
    for (const variantId of [...estado.carrito.keys()]) {
      if (!porVariante.get(variantId)) estado.carrito.delete(variantId);
    }

    if (habiaEvento && !turno) {
      estado.mensaje = {
        tipo: 'error',
        texto: 'Otro equipo cerró este evento. Lo que se cobre acá ya no entra en ese arqueo.',
        accion: { texto: 'Abrir un evento', onclick: () => alFaltarEvento?.() },
      };
    }
    habiaEvento = Boolean(turno);

    estado.conCuenta = await sesion.hayToken();
    estado.sinSenal = hayQueAvisarDelSilencio();

    pintar();
  }

  function pintar() {
    // filter(Boolean): sin esto, un null se colaría como el texto "null"
    // (replaceChildren convierte los no-nodos en texto).
    contenedor.replaceChildren(...[
      encabezado(),
      estado.sinSenal ? avisoDeSilencio() : null,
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

  /* Diez minutos sin poder hablar con el servidor. El número no es
     redondo por casualidad: el motor pregunta cada treinta segundos, así
     que a los diez minutos ya falló veinte veces seguidas y no es una
     mala racha, es que no hay señal.

     Se avisa acá y no en un rincón porque en esta pantalla el silencio
     tiene una consecuencia concreta: el stock que se está mirando puede
     estar viejo, y lo que se cobre no le llega a la otra caja hasta que
     vuelva. Vender igual está bien —para eso está toda esta app— pero
     hay que saberlo.

     No es un error y no se pinta como tal: no hay nada roto y no hay
     nada que arreglar desde acá. */
  const SILENCIO_QUE_IMPORTA = 10 * 60_000;

  function hayQueAvisarDelSilencio() {
    return estado.conCuenta && refresco.silencio() > SILENCIO_QUE_IMPORTA;
  }

  function avisoDeSilencio() {
    const minutos = Math.round(refresco.silencio() / 60_000);
    return el('div', { class: 'aviso-silencio', role: 'status' }, [
      el('strong', { text: 'Sin señal.' }),
      el('span', { text: ` Hace ${minutos} minutos que este equipo no habla con el servidor: `
        + 'el stock puede estar viejo y lo que se cobre acá todavía no lo ve la otra caja. '
        + 'Se puede vender igual.' }),
    ]);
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

  /* NINGÚN chip está apagado, y ese es el cambio del §4.16. Antes una
     talla agotada —o con todas sus unidades ya en el carrito— tenía el
     botón deshabilitado, y con eso la pregunta "¿está en la caja igual?"
     no se podía llegar a hacer nunca: la venta se moría un paso antes.

     Lo que queda es decir la verdad de cada caso, que son tres y se ven
     distintos:
       - la app cuenta unidades y hay de sobra: el número, como siempre;
       - se pidieron más de las que cuenta: en ámbar, "3 de 1", que es
         exactamente lo que va a preguntar el cobro;
       - no cuenta ninguna: "agotado", apretable. */
  function chipVenta(variante) {
    const enCarrito = estado.carrito.get(variante.id) ?? 0;
    const disponible = variante.stock - enCarrito;   // lo que aún se puede agregar
    const agotado = variante.stock === 0;
    /* La app quedó DEBIENDO unidades: se vendieron más de las que
       contaba. No es lo mismo que agotado y no se puede mostrar igual —
       un cero dice "no hay", un menos uno dice "hay una de diferencia
       que va a aparecer al contar". */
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
    const excedido = cantidad > variante.stock;

    return el('li', { class: `carrito-linea${excedido ? ' linea-excedida' : ''}` }, [
      el('div', { class: 'carrito-linea-datos' }, [
        el('span', { class: 'carrito-linea-nombre', text: producto.name + talla }),
        /* Cuando se pide de más, el renglón chico deja de decir el
           precio unitario y dice lo que importa: que este número no
           coincide con el de la app. El precio sigue estando a la
           derecha, multiplicado. */
        excedido
          ? el('span', { class: 'carrito-linea-sub carrito-linea-alerta', text: `la app cuenta ${variante.stock}` })
          : el('span', { class: 'carrito-linea-sub', text: `${formatearCLP(unit)} c/u` }),
      ]),
      el('div', { class: 'stepper' }, [
        el('button', { class: 'btn btn-sm', text: '−', 'aria-label': 'Quitar uno', onclick: () => cambiar(variantId, -1) }),
        el('span', { class: 'stepper-num', text: String(cantidad) }),
        // Sin tope: ver chipVenta y el §4.16.
        el('button', { class: 'btn btn-sm', text: '+', 'aria-label': 'Agregar uno', onclick: () => cambiar(variantId, +1) }),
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

  /* Ni agregar ni el "+" miran el stock. Los dos tenían su guarda —"no
     vender más de lo que hay"— y las dos se fueron con el §4.16: lo que
     hay es lo que está sobre la mesa, no lo que dice la app. Lo único
     que sigue en pie es que un producto que ya no existe no se agrega. */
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

  /* El texto de la pregunta. Dice qué talla y cuántas, porque una venta
     puede tener varias líneas y "falta stock" a secas obliga a salir del
     cartel a buscar cuál.

     La segunda mitad es la que hace que la respuesta se pueda dar sin
     miedo: la diferencia no se pierde ni queda escondida, aparece en el
     conteo del cierre, que es donde este proyecto ya decidió que las
     diferencias se ven. */
  function preguntaDeStock(faltantes) {
    const lineas = faltantes
      .map((f) => `· ${f.nombre}: se venden ${f.piden} y la app cuenta ${f.quedan}`)
      .join('\n');

    return `La app dice que no quedan:

${lineas}

¿Está en la caja igual?

Si contestás que sí, la venta se registra y la diferencia aparece en el conteo del cierre.`;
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
      let resultado = await ventas.registrarVenta({ lineas, payments, shiftId: turno.id });

      /* LA PREGUNTA DEL §4.16. La venta no se rechazó: falta stock y hay
         que decidir, y quien decide es quien tiene la pila delante.
         Hasta acá no se escribió nada, así que un "no" deja todo como
         estaba y el carrito intacto para corregirlo. */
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

  /* Lo que la otra caja hizo llega solo (js/refresco.js), y esta
     pantalla es la que más lo necesita: el stock que se está mirando es
     el número contra el que alguien decide si le queda una polera.

     Tres guardas antes de repintar, y ninguna sobra:
       - que haya pasado algo de verdad, o que el aviso de silencio haya
         cambiado. El motor avisa cada treinta segundos y casi siempre
         no trae nada;
       - que ESTA sea la pantalla que se está mirando. El router esconde
         las otras, no las desmonta;
       - que nadie esté tecleando adentro. Repintar es reemplazar los
         nodos, así que el foco se pierde y con él el número a medio
         escribir del "Recibí". Lo que llegó no se pierde: se dibuja en
         la vuelta siguiente, treinta segundos después. */
  refresco.alCambiar(() => {
    const antes = estado.sinSenal;
    estado.sinSenal = hayQueAvisarDelSilencio();
    const novedades = refresco.verEstado().aplicadas > 0;

    if (!novedades && estado.sinSenal === antes) return;
    if (contenedor.hidden || estado.cobrando) return;

    const foco = document.activeElement;
    if (foco && foco.tagName === 'INPUT' && contenedor.contains(foco)) return;

    refrescar().catch((err) => console.warn('No se pudo refrescar la caja:', err));
  });

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
