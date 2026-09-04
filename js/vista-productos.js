/* ============================================================
   VISTA-PRODUCTOS.JS — Pantalla "Inventario"
   ------------------------------------------------------------
   TODO el catálogo en una sola pantalla, agrupado por banda. No
   hay niveles ni sub-pantallas: se ve la banda, sus productos, y el
   stock por talla de cada producto, todo a la vez.

   La prioridad es cargar el inventario inicial rápido:
   - Agregar banda: un formulario compacto arriba.
   - Agregar producto: se abre en línea, dentro de la banda, y en el
     mismo formulario se carga el stock. Un solo "Agregar" deja el
     producto completo, sin entrar a ningún menú aparte.
     - Cuántas casillas se piden lo decide el TIPO: una polera abre la
       grilla entera (Única, XS…XXL) y un CD pide una sola cantidad.
   - Editar: el producto (o la banda) se convierte en su formulario en
     el mismo lugar, sin sacarte de la pantalla.

   No toca IndexedDB directo: le pide todo a bandas.js, productos.js y
   variantes.js. Render por RE-RENDER COMPLETO desde el estado, que a
   esta escala es lo más simple.

   CON EVENTO ABIERTO la pantalla cambia de tono: cada cambio pide un
   motivo y queda en la bitácora (ver movimientos.js). Es la misma
   pantalla, pero montar el inventario y tocarlo a mitad de un evento son
   dos cosas distintas: lo primero es preparar, lo segundo es corregir
   algo que ya estaba andando, y eso merece quedar escrito.
   ============================================================ */

import { el, formatearCLP, iconoTipo } from './ui.js';
import * as catalogo from './catalogo.js';
import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';
import * as movimientos from './movimientos.js';
import * as turnos from './turnos.js';
/* La MISMA lista de la pantalla del evento. Se comparte y no se copia
   porque es la misma cosa contada desde otro lado: cambian los textos
   del encabezado y nada más (§11.3.d). Dos listas de movimientos
   escritas aparte serían dos que algún día se ven distintas. */
import { bloqueMovimientos } from './piezas-evento.js';

/* conRegistro lo decide quien monta la vista: en la APERTURA va en false
   —ahí se está montando el inventario de la noche, el catálogo entero
   pasa por la pantalla y pedir un motivo por cada talla sería
   insufrible— y en las otras dos en true.

   Ojo con lo que ya NO significa. Hasta el §11.3.d quería decir "hay un
   evento abierto", y por eso la pestaña Catálogo no registraba nada: el
   martes a la tarde alguien corregía un stock y no quedaba rastro de
   cuánto había antes. Ahora quiere decir "esto se anota", y si hay
   evento o no lo decide otra cosa —el turno abierto—, que es lo que
   define DÓNDE se lee esa línea: en la pantalla del evento, o en el
   registro de la propia pestaña Catálogo (ver bloqueBitacora).

   El título también, y no es cosmético: adentro de un evento lo que se
   mira es el INVENTARIO de esta noche, y afuera el CATÁLOGO del sello,
   que sigue existiendo entre una tocata y la otra. Es la misma pantalla
   porque se editan las mismas cosas; son dos nombres porque no se están
   contestando la misma pregunta.

   conVisibilidad enciende las casillas de "Visible": qué bandas y qué
   productos se llevan a la tocata que se está por abrir. Solo la usa la
   apertura, y lo que elige no se guarda acá —esta vista no conoce
   ningún evento todavía—: queda en memoria y lo lee vista-apertura al
   confirmar, con ocultos().

   conArchivo muestra abajo lo que se sacó del catálogo, con su botón
   para traerlo de vuelta. Solo la pestaña Catálogo. */
export function montarVistaProductos(contenedor, {
  conRegistro = false, conVisibilidad = false, conArchivo = false, titulo = 'Inventario',
} = {}) {
  /* Estado de la pantalla.
       addBanda   — el formulario de arriba para agregar bandas.
       activo     — la ÚNICA edición/alta abierta a la vez (abrir una
                    cierra las demás). Su .modo dice de qué se trata.
       confirmando — el archivado esperando confirmación (banda o producto). */
  const estado = {
    addBanda: { borrador: { name: '' }, error: null },
    activo: null,
    confirmando: null,
    /* Error de una acción que no tiene un formulario donde mostrarse:
       archivar y recuperar. Antes iba a console.error y en pantalla no
       pasaba nada: apretabas "Sí", el producto seguía ahí y no había
       ninguna explicación de por qué. Un fallo mudo es peor que uno feo. */
    error: null,
    /* Hay un guardado en curso. Los tres formularios de esta pantalla lo
       comparten porque solo uno puede estar abierto a la vez. Evita que un
       doble click sobre "Agregar" cree la banda o el producto dos veces
       (con nombres iguales el slug se resuelve solo, así que el duplicado
       entraba sin protestar). */
    guardando: false,
    /* Qué queda FUERA de este evento, por id. En la apertura lo va
       llenando la casilla de cada banda y de cada producto; en la fase
       de venta llega del turno abierto y solo se puede vaciar. */
    ocultos: { bandas: new Set(), productos: new Set() },
    /* Lo que salió del catálogo, y si la lista está desplegada. El
       plegado vive acá y no en el nodo —como sí puede estar en
       piezas-evento.js, que no repinta— porque cada "Recuperar" dispara
       un re-render completo: con el hidden en el nodo, la lista se
       cerraría sola después de cada uno. */
    archivo: { bandas: [], productos: [] },
    archivoAbierto: false,
  };

  /* El registro de lo que se tocó FUERA de un evento, y los tonos con
     que se pintan sus bandas. Solo lo carga la pestaña Catálogo: en la
     fase de venta esas mismas líneas cuelgan del evento y se leen en su
     pantalla (piezas-evento.js). */
  let bitacora = [];
  let tonos = new Map();

  // Catálogo completo en memoria: bandas con sus productos y variantes.
  let arbol = [];

  /* El evento abierto, si lo hay. Mientras exista, todo cambio pide
     motivo y deja rastro. Es null cuando la vista se usa en la apertura. */
  let evento = null;

  async function refrescar() {
    evento = conRegistro ? await movimientos.eventoEnCurso() : null;
    /* Con un evento abierto la verdad está en el turno, no en memoria:
       lo que se dejó fuera se decidió al abrirlo. En la apertura, en
       cambio, no se recarga —lo que se acaba de marcar tiene que
       sobrevivir a un refresco del catálogo. */
    if (conRegistro) {
      estado.ocultos.bandas = new Set(evento?.hiddenBands ?? []);
      estado.ocultos.productos = new Set(evento?.hiddenProducts ?? []);
    }
    arbol = await catalogo.arbol();
    if (conArchivo) estado.archivo = await catalogo.archivados();

    /* La bitácora sin evento se lee acá y en ningún otro lado. La
       condición es "se registra y no hay evento": con evento, esas
       líneas van a parar a la pantalla de ese evento, y mostrarlas
       también acá sería la misma lista en dos lugares — la forma más
       segura de que algún día digan cosas distintas. */
    if (conRegistro && !evento) {
      bitacora = await movimientos.listarSinEvento();
      /* Los tonos salen del catálogo de hoy, igual que en la pantalla
         del evento: una banda que sigue existiendo se ve del mismo color
         acá que en la caja, y una borrada se queda sin tono. */
      tonos = bandas.tonosPorNombre(await bandas.listarBandas());
    } else {
      bitacora = [];
    }
    pintar();
  }

  /* ---------- Qué va a este evento y qué no ----------
     La casilla de la apertura. Marcada = va; desmarcada = se queda en
     casa. Es una casilla de verdad y no un botón que dice "Visible",
     porque un botón rotulado con un estado no aclara si eso es lo que
     hay o lo que va a pasar al apretarlo. Y de paso viene gratis el
     teclado y el lector de pantalla.

     La fila se apaga en vez de desaparecer: acá se está montando la
     caja, y ver lo que se está dejando fuera es la mitad de la
     decisión. */
  function casillaVisible(tipo, id, { deshabilitada = false } = {}) {
    const caja = el('input', { type: 'checkbox', disabled: deshabilitada });
    caja.checked = !estado.ocultos[tipo].has(id);
    caja.addEventListener('change', () => {
      if (caja.checked) estado.ocultos[tipo].delete(id);
      else estado.ocultos[tipo].add(id);
      pintar();
    });
    return el('label', { class: 'toggle-visible' }, [caja, el('span', { text: 'Visible' })]);
  }

  /* El camino de vuelta, durante el evento: algo que se dejó fuera al
     abrir y sí hacía falta. Solo suma (ver turnos.sumarAlEvento). */
  function botonSumar(tipo, id) {
    const boton = el('button', {
      class: 'btn btn-sm', text: 'Sumar al evento',
      title: 'Se dejó fuera al abrir. Súmalo para poder venderlo y contarlo al cerrar.',
      onclick: () => {
        boton.disabled = true;
        turnos.sumarAlEvento(evento.id, tipo === 'bandas' ? { bandId: id } : { productId: id })
          .then(() => refrescar())
          .catch((err) => { estado.error = err.message; pintar(); });
      },
    });
    return boton;
  }

  function pintar() {
    contenedor.replaceChildren(...[
      encabezado(),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      formAgregarBanda(),
      arbol.length
        ? el('div', { class: 'lista-grupos' }, arbol.map(grupoBanda))
        : el('p', { class: 'vacio', text: 'Todavía no hay bandas. Agrega la primera acá arriba.' }),
      conArchivo ? bloqueArchivo() : null,
      conRegistro && !evento ? bloqueBitacora() : null,
    ].filter(Boolean));
  }

  function encabezado() {
    /* El chip avisa ANTES de tocar nada, no después: la sorpresa de que
       apareciera un campo obligatorio recién al guardar sería peor. */
    return el('div', { class: 'seccion-encabezado' }, [
      el('div', { class: 'detalle-titulo' }, [
        el('h2', { text: titulo }),
        conRegistro ? el('span', {
          class: 'chip', text: 'Registrando cambios',
          title: 'Cada cambio de stock, de precio o de nombre queda anotado con su motivo.',
        }) : null,
      ].filter(Boolean)),
    ]);
  }

  /* ---------- Agregar banda (arriba) ---------- */

  function formAgregarBanda() {
    const b = estado.addBanda;

    const inputNombre = el('input', {
      id: 'add-banda-nombre', type: 'text', class: 'input',
      value: b.borrador.name, placeholder: 'Nombre de la banda', maxlength: 60, autocomplete: 'off',
    });

    function enviar(evento) {
      evento.preventDefault();
      if (estado.guardando) return;
      estado.guardando = true;

      const datos = { name: inputNombre.value };
      b.borrador = datos;
      bandas.crearBanda(datos)
        .then(() => { b.error = null; b.borrador = { name: '' }; return refrescar(); })
        .then(() => contenedor.querySelector('#add-banda-nombre')?.focus())
        .catch((err) => { b.error = err.message; pintar(); contenedor.querySelector('#add-banda-nombre')?.focus(); })
        .finally(() => { estado.guardando = false; });
    }

    return el('form', { class: 'tarjeta form', onsubmit: enviar }, [
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'add-banda-nombre', text: 'Agregar banda' }),
          inputNombre,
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
    const oculta = estado.ocultos.bandas.has(banda.id);

    const cabecera = editandoBanda ? formEditarBanda(banda) : cabeceraBanda(banda);

    const cuerpoProductos = banda.productos.length
      ? el('ul', { class: 'lista-productos' }, banda.productos.map((p) => el('li', {}, nodoProducto(banda, p))))
      : el('p', { class: 'vacio vacio-productos', text: 'Sin productos todavía.' });

    const pieAgregar = (estado.activo?.modo === 'nuevo-producto' && estado.activo.id === banda.id)
      ? formProducto({ modo: 'nuevo', banda })
      : el('button', { class: 'btn btn-sm btn-agregar', onclick: () => abrirNuevoProducto(banda.id), text: '+ Agregar producto' });

    return el('section', {
      class: `grupo-banda tono-${banda.tono}${oculta ? ' esta-oculto' : ''}`,
    }, [cabecera, cuerpoProductos, pieAgregar]);
  }

  function cabeceraBanda(banda) {
    const confirmando = estado.confirmando?.tipo === 'banda' && estado.confirmando.id === banda.id;
    const cuantos = banda.productos.length;

    const oculta = estado.ocultos.bandas.has(banda.id);

    /* Se archiva con sus productos adentro, así que la pregunta los
       nombra. Antes el botón estaba deshabilitado hasta vaciar la banda
       —borrarla habría dejado productos huérfanos—; archivada no se va a
       ningún lado, y vaciarla a mano para poder retirarla eran siete
       clicks para no ganar nada. */
    const pregunta = cuantos === 0
      ? '¿Archivar?'
      : `¿Archivar con ${cuantos === 1 ? 'su producto' : `sus ${cuantos} productos`}?`;

    return el('div', { class: 'grupo-cabecera' }, [
      el('div', { class: 'grupo-titulo' }, [
        el('h3', { text: banda.name }),
      ]),
      el('div', { class: 'fila-acciones' }, confirmando
        ? confirmacionInline(() => archivarBanda(banda.id), { texto: pregunta })
        : [
            conVisibilidad ? casillaVisible('bandas', banda.id) : null,
            evento && oculta ? botonSumar('bandas', banda.id) : null,
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => abrirEditarBanda(banda) }),
            el('button', {
              class: 'btn btn-sm', text: 'Archivar',
              title: 'Sale del catálogo, pero no se borra: se puede recuperar.',
              onclick: () => pedirConfirmar('banda', banda.id),
            }),
          ].filter(Boolean)),
    ]);
  }

  function formEditarBanda(banda) {
    const a = estado.activo;
    const inputNombre = el('input', { type: 'text', class: 'input', value: a.borrador.name, maxlength: 60, autocomplete: 'off' });

    function enviar(evento) {
      evento.preventDefault();
      if (estado.guardando) return;
      estado.guardando = true;

      const datos = { name: inputNombre.value };
      a.borrador = datos;
      bandas.actualizarBanda(banda.id, datos)
        .then(() => { estado.activo = null; return refrescar(); })
        .catch((err) => { a.error = err.message; pintar(); })
        .finally(() => { estado.guardando = false; });
    }

    return el('form', { class: 'grupo-cabecera form-inline', onsubmit: enviar }, [
      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [el('label', { text: 'Nombre' }), inputNombre]),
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

    /* Una banda oculta se lleva sus productos: la casilla de cada uno
       queda sin efecto, así que se deshabilita en vez de dejarla
       marcada mintiendo. Y no se le pone la clase de apagado a la fila,
       que ya la está apagando el grupo entero. */
    const bandaOculta = estado.ocultos.bandas.has(banda.id);
    const oculto = estado.ocultos.productos.has(producto.id);

    return el('div', { class: 'producto-fila' + (oculto && !bandaOculta ? ' esta-oculto' : '') }, [
      el('div', { class: 'producto-datos' }, [
        el('div', { class: 'producto-cabeza' }, [
          iconoTipo(producto.type),
          el('span', { class: 'producto-nombre', text: producto.name }),
          el('span', { class: 'precio', text: formatearCLP(producto.basePrice) }),
        ]),
        tallas,
      ]),
      el('div', { class: 'fila-acciones' }, confirmando
        ? confirmacionInline((motivo) => archivarProducto(banda, producto, motivo), { pedirMotivo: conRegistro })
        : [
            conVisibilidad ? casillaVisible('productos', producto.id, { deshabilitada: bandaOculta }) : null,
            evento && oculto && !bandaOculta ? botonSumar('productos', producto.id) : null,
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => abrirEditarProducto(producto) }),
            el('button', {
              class: 'btn btn-sm', text: 'Archivar',
              title: 'Sale del catálogo con su stock, pero no se borra: se puede recuperar.',
              onclick: () => pedirConfirmar('producto', producto.id),
            }),
          ].filter(Boolean)),
    ]);
  }

  /* Formulario de producto, para alta y edición. Incluye el stock, que
     según el tipo es la grilla de tallas entera o una sola cantidad
     (ver campoCantidades). */
  function formProducto({ modo, banda, producto }) {
    const editando = modo === 'editar';
    const a = estado.activo;

    const inputNombre = el('input', {
      id: 'prod-nombre-activo', type: 'text', class: 'input',
      value: a.borrador.name, placeholder: 'Nombre del producto', maxlength: 80, autocomplete: 'off',
    });
    const inputPrecio = el('input', {
      type: 'number', class: 'input input-num', required: true,
      value: a.borrador.basePrice, min: 0, step: 1, placeholder: 'Precio',
    });
    /* El orden importa: el selector avisa al campo de cantidades cada
       vez que se elige un tipo, así que el campo tiene que existir
       antes. */
    const cantidades = campoCantidades(a.borrador.tallas || {}, {
      tipo: a.borrador.type, obligatorio: !editando,
    });
    const selectorTipo = crearSelectorTipo(a.borrador.type, cantidades.cambiarTipo);
    const campoMotivo = conRegistro ? inputMotivo(a.borrador.motivo ?? '') : null;

    function enviar(ev) {
      ev.preventDefault();
      if (estado.guardando) return;
      estado.guardando = true;

      a.borrador = {
        name: inputNombre.value,
        basePrice: inputPrecio.value,
        type: selectorTipo.leer(),
        tallas: cantidades.leer(),
        motivo: campoMotivo ? campoMotivo.input.value : '',
      };
      guardarProducto({ modo, banda, producto, datos: a.borrador })
        .catch((err) => { a.error = err.message; pintar(); contenedor.querySelector('#prod-nombre-activo')?.focus(); })
        .finally(() => { estado.guardando = false; });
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
        el('label', { text: 'Qué es' }),
        selectorTipo.nodo,
      ]),
      cantidades.nodo,
      campoMotivo?.nodo ?? null,
      a.error ? el('p', { class: 'aviso-error', role: 'alert', text: a.error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: editando ? 'Guardar' : 'Agregar producto' }),
        el('button', { type: 'button', class: 'btn btn-sm', text: 'Cancelar', onclick: cerrarActivo }),
      ]),
    ]);
  }

  /* Selector de tipo: los ocho iconos en fila, uno prendido. Devuelve
     { nodo, leer }, igual que la grilla de tallas.

     Se elige tocando el dibujo y no en una lista desplegable porque es
     exactamente lo que hay que reconocer después en la caja: si acá se
     ve el icono que va a quedar, no hay que aprenderse ninguna
     equivalencia entre una palabra y una figura.

     El estado vive en una variable local y no en el borrador: repintar
     la pantalla entera por marcar un icono perdería lo tecleado en el
     nombre y en las tallas, que no pasaron todavía por 'leer'.

     'alCambiar' es cómo se entera el campo de cantidades de que ahora
     esto es un CD. Un aviso directo y no un repintado, por lo mismo de
     arriba: lo tecleado todavía no está guardado en ningún lado. */
  function crearSelectorTipo(inicial, alCambiar) {
    let elegido = productos.tipoValido(inicial ?? productos.TIPO_POR_DEFECTO);
    const botones = new Map();

    // Marcar uno apaga los otros a mano, sin repintar: ver arriba.
    function marcar(valor) {
      elegido = valor;
      for (const [v, boton] of botones) {
        boton.classList.toggle('elegida', v === elegido);
        boton.setAttribute('aria-pressed', String(v === elegido));
      }
      alCambiar?.(elegido);
    }

    for (const t of productos.TIPOS) {
      botones.set(t.valor, el('button', {
        type: 'button',
        class: 'tipo-opcion' + (t.valor === elegido ? ' elegida' : ''),
        // aria-pressed y no un <input radio> escondido: son botones de
        // verdad, y así el lector de pantalla dice cuál está puesto.
        'aria-pressed': String(t.valor === elegido),
        onclick: () => marcar(t.valor),
      }, [iconoTipo(t.valor), el('span', { class: 'tipo-etiqueta', text: t.etiqueta })]));
    }

    return {
      nodo: el('div', { class: 'selector-tipo' }, [...botones.values()]),
      leer: () => elegido,
    };
  }

  /* ---------- El stock: la grilla de tallas, o una sola cantidad ----------
     Lo decide el TIPO (productos.tipoConTallas). Una polera abre la
     grilla entera y ahí está el punto: todo el stock se carga de una
     vez. Un CD no tiene talla, y pedirle siete casillas para llenar una
     es pedirle seis errores posibles a cambio de nada.

     El tipo lo decide pero no lo cierra: "Cargar por tallas" abre la
     grilla igual. Hay cosas con talla que no son poleras —un buzo, un
     tote— y sale más barato un enlace que un tipo nuevo por prenda.

     Y NO se colapsa sobre tallas cargadas. Una casilla vacía significa
     "esta talla está fuera de juego", y desde la Fase 4a eso ya no la
     borra: la deja en cero (variantes.sincronizarTallas). La regla se
     queda igual de dura, porque lo que estaba en juego no era la fila
     sino el stock — esconder unas tallas con unidades adentro las
     vaciaría al guardar, y las unidades de un producto se irían a cero
     por haber tocado el icono equivocado, sin que nadie lo pidiera ni lo
     viera. Se recuperan tecleando el número de nuevo, que es la forma en
     que se deshace todo desde §11.3.d, pero primero hay que darse cuenta.
     Si las hay, la grilla se queda abierta y el aviso dice qué hacer.

     Devuelve { nodo, leer, cambiarTipo }. leer() junta lo tipeado en un
     mapa { valorTalla: texto } con SOLO las casillas visibles, que es
     justamente lo que hace segura la forma corta. */
  function campoCantidades(iniciales, { tipo, obligatorio }) {
    let tipoActual = productos.tipoValido(tipo);
    let abiertaAMano = false;
    const valores = { ...iniciales };
    let casillas = [];

    const etiqueta = el('label', {});
    const caja = el('div', {});
    const aviso = el('p', { class: 'ayuda' });
    const enlace = el('button', { class: 'enlace-toggle', type: 'button' });

    // Lo tecleado hasta ahora. Rehacer las casillas no puede perderlo.
    function recordar() {
      for (const { valor, input } of casillas) valores[valor] = input.value;
    }

    const cargada = (valor) => String(valores[valor] ?? '').trim() !== '';
    const hayTallas = () => variantes.TALLAS.some((t) => t.valor && cargada(t.valor));
    const delTipo = () => productos.tipoConTallas(tipoActual);
    const porTallas = () => delTipo() || abiertaAMano || hayTallas();

    enlace.addEventListener('click', () => {
      recordar();
      abiertaAMano = !porTallas();
      pintarCasillas();
    });

    function pintarCasillas() {
      const conTallas = porTallas();
      // En la forma corta, la única casilla es la de "Única" (valor '').
      const lista = conTallas ? variantes.TALLAS : [variantes.TALLAS[0]];

      casillas = lista.map((t) => {
        const input = el('input', {
          type: 'number', class: 'qty', min: 0, step: 1,
          value: valores[t.valor] ?? '',
          'aria-label': conTallas ? `Stock talla ${t.valor || 'Única'}` : 'Cantidad',
        });
        input.dataset.size = t.valor;
        return { valor: t.valor, input };
      });

      caja.className = conTallas ? 'grilla-tallas' : '';
      caja.replaceChildren(...casillas.map(({ valor, input }) => (conTallas
        ? el('label', { class: 'grilla-talla' }, [
            el('span', { class: 'grilla-talla-label', text: valor || 'Única' }),
            input,
          ])
        : input)));

      // La etiqueta es la que dice de qué se trata, así que cambia con la forma.
      etiqueta.textContent = (conTallas ? 'Stock por talla' : 'Cantidad')
        + (obligatorio ? ' (obligatorio)' : '');

      /* El enlace solo aparece cuando el tipo no manda: en una polera la
         grilla es lo que se quiere, y "Única" ya es una de sus casillas.
         Y desaparece cuando cerrar borraría algo (ver arriba). */
      enlace.hidden = delTipo() || (conTallas && hayTallas());
      enlace.textContent = conTallas ? 'Es de talla única' : 'Cargar por tallas';

      const atrapada = conTallas && !delTipo() && hayTallas();
      aviso.hidden = !atrapada;
      aviso.textContent = atrapada ? 'Tiene tallas cargadas. Vacíalas para dejarlo en talla única.' : '';
    }

    pintarCasillas();

    return {
      nodo: el('div', { class: 'campo' }, [etiqueta, caja, enlace, aviso]),
      leer: () => {
        recordar();
        return Object.fromEntries(casillas.map(({ valor }) => [valor, valores[valor]]));
      },
      /* Cambiar de tipo cancela el "abrir a mano": si se venía de tocar
         el enlace y ahora se eligió CD, lo último que se dijo es CD. */
      cambiarTipo: (nuevo) => {
        recordar();
        tipoActual = productos.tipoValido(nuevo);
        abiertaAMano = false;
        pintarCasillas();
      },
    };
  }

  /* Campo de motivo. Solo aparece con un evento abierto, y es
     obligatorio: un movimiento sin motivo no explica nada, y la bitácora
     entera existe justamente para poder explicar. El placeholder da
     ejemplos porque "motivo" en abstracto invita a escribir "ajuste". */
  function inputMotivo(valor) {
    const input = el('input', {
      type: 'text', class: 'input', required: true, maxlength: 80, autocomplete: 'off',
      value: valor, placeholder: 'Ej.: llegaron 5 más / estaba rota / promo de cierre',
    });
    const nodo = el('div', { class: 'campo campo-motivo' }, [
      el('label', { text: 'Motivo del cambio' }),
      input,
    ]);
    return { nodo, input };
  }

  /* ---------- Pieza compartida: confirmación de archivado ---------- */

  /* 'pedirMotivo' agrega el campo cuando hay evento abierto: dar de baja
     un producto a mitad de un evento lo saca del conteo del cierre con
     todo su stock encima, y eso es exactamente el tipo de cambio que no
     debería poder pasar callado —sin la línea en la bitácora, un faltante
     se taparía archivando el producto—. El botón queda deshabilitado
     hasta que haya algo escrito. */
  function confirmacionInline(alConfirmar, { pedirMotivo = false, texto = '¿Archivar?' } = {}) {
    const input = pedirMotivo
      ? el('input', {
          type: 'text', class: 'input confirmar-motivo', maxlength: 80,
          placeholder: 'Motivo', autocomplete: 'off', 'aria-label': 'Motivo de la baja',
        })
      : null;

    /* Sigue en rojo aunque archivar sea reversible. Reversible no es lo
       mismo que menor: una banda entera desaparece de la caja, y con un
       evento abierto eso además queda escrito en la bitácora. */
    const si = el('button', {
      class: 'btn btn-sm btn-peligro', text: 'Sí',
      disabled: pedirMotivo ? true : null,
      // Se apaga al primer click: archivar dos veces lo mismo termina en un
      // error confuso, y con motivo obligatorio anotaría la baja dos veces
      // en la bitácora.
      onclick: () => { si.disabled = true; alConfirmar(input ? input.value.trim() : ''); },
    });

    if (input) input.addEventListener('input', () => { si.disabled = input.value.trim() === ''; });

    return [
      el('span', { class: 'confirmar-texto', text: texto }),
      input,
      si,
      el('button', { class: 'btn btn-sm', text: 'No', onclick: cerrarConfirmacion }),
    ].filter(Boolean);
  }

  /* ==========================================================
     ACCIONES
     ========================================================== */

  /* Foto de las tallas de un producto, para poder comparar antes/después.
     La clave es la ETIQUETA de la talla ("M", "Única") y no el id de la
     variante: una talla que se agrega no tiene id previo, y una que se
     quita deja de tenerlo. Comparando por etiqueta, agregar y quitar
     salen como lo que son —de 0 a N y de N a 0— sin casos especiales. */
  function tallasDeProducto(producto) {
    return new Map(producto.variantes.map((v) => [variantes.etiquetaTalla(v.size), v.stock]));
  }

  // La misma foto, pero leída de la grilla del formulario. Las casillas
  // vacías no entran: significan "esta talla no existe".
  function tallasDeGrilla(mapa) {
    const foto = new Map();
    for (const [valor, texto] of Object.entries(mapa)) {
      const s = String(texto ?? '').trim();
      if (s === '') continue;
      foto.set(variantes.etiquetaTalla(valor ? valor : null), Number(s));
    }
    return foto;
  }

  async function guardarProducto({ modo, banda, producto, datos }) {
    let productId;
    let cantidades = datos.tallas;

    // Con evento abierto el motivo es obligatorio. El input ya lo pide,
    // pero se revalida acá: el 'required' del navegador es comodidad de
    // interfaz, no una garantía.
    const motivo = (datos.motivo ?? '').trim();
    if (conRegistro && !motivo) throw new Error('Falta el motivo del cambio.');

    // La foto del "antes" se toma ANTES de escribir nada; después ya no
    // existe con qué comparar.
    const antes = modo === 'editar'
      ? { name: producto.name, basePrice: producto.basePrice, tallas: tallasDeProducto(producto) }
      : null;

    if (modo === 'editar') {
      // Validamos las cantidades antes de tocar nada.
      variantes.validarCantidades(cantidades);
      await productos.actualizarProducto(producto.id, { name: datos.name, basePrice: datos.basePrice, type: datos.type });
      productId = producto.id;
    } else {
      /* Al crear, el stock es obligatorio. Antes se rellenaba sola una
         talla "Única" en cero, y el producto nacía invisible en la caja
         sin que nadie entendiera por qué. Es mejor pedirlo de entrada:
         si algo se carga, se carga con lo que hay. */
      if (Object.values(cantidades).every((v) => String(v).trim() === '')) {
        // Sin decir "talla": según el tipo, el formulario puede estar
        // mostrando una sola casilla y no habría ninguna talla a la vista.
        throw new Error('Falta el stock: escribe al menos una cantidad.');
      }
      // Validamos las cantidades ANTES de crear, para no crear el
      // producto si algún número está mal.
      variantes.validarCantidades(cantidades);
      const nuevo = await productos.crearProducto({ bandId: banda.id, name: datos.name, basePrice: datos.basePrice, type: datos.type });
      productId = nuevo.id;
    }

    await variantes.sincronizarTallas(productId, cantidades);

    /* La bitácora se escribe DESPUÉS de que el cambio quedó guardado. Si
       se escribiera antes y el guardado fallara, quedaría anotado un
       movimiento que nunca ocurrió — peor que no anotar nada. */
    if (conRegistro) {
      // null cuando no hay evento: la línea queda colgada del catálogo
      // del sello y no de una tocata (§11.3.d).
      const shiftId = evento?.id ?? null;
      const despues = { name: datos.name.trim(), basePrice: Number(datos.basePrice), tallas: tallasDeGrilla(cantidades) };
      if (modo === 'editar') {
        await movimientos.registrarEdicion({ shiftId, antes, despues, bandName: banda.name, motivo });
      } else {
        await movimientos.registrarAlta({
          shiftId,
          producto: { name: despues.name, basePrice: despues.basePrice },
          bandName: banda.name,
          variantes: [...despues.tallas].map(([talla, stock]) => ({ talla, stock })),
          motivo,
        });
      }
    }

    estado.activo = null;
    await refrescar();
  }

  // --- Abrir / cerrar formularios (solo uno activo a la vez) ---
  function abrirNuevoProducto(bandId) {
    estado.activo = { modo: 'nuevo-producto', id: bandId, error: null, borrador: { name: '', basePrice: '', type: productos.TIPO_POR_DEFECTO, tallas: {}, motivo: '' } };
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
      borrador: { name: producto.name, basePrice: producto.basePrice, type: producto.type, tallas, motivo: '' },
    };
    estado.confirmando = null;
    pintar();
    contenedor.querySelector('#prod-nombre-activo')?.focus();
  }

  function abrirEditarBanda(banda) {
    estado.activo = { modo: 'editar-banda', id: banda.id, error: null, borrador: { name: banda.name } };
    estado.confirmando = null;
    pintar();
  }

  function cerrarActivo() {
    estado.activo = null;
    pintar();
  }

  // --- Confirmación de archivado ---
  function pedirConfirmar(tipo, id) {
    estado.confirmando = { tipo, id };
    estado.activo = null;
    pintar();
  }

  function cerrarConfirmacion() {
    estado.confirmando = null;
    pintar();
  }

  function archivarBanda(id) {
    bandas.archivarBanda(id)
      .then(() => { estado.confirmando = null; estado.error = null; return refrescar(); })
      .catch((err) => { estado.confirmando = null; estado.error = err.message; return refrescar(); });
  }

  /* Se anota la baja ANTES de archivar, al revés que en el guardado. Hoy
     el producto sobrevive y se podría leer después, pero la bitácora se
     escribe con el stock que había en el momento y ese sí se mueve. Si el
     archivado fallara quedaría una línea de más, que es el error menos
     grave de los dos. */
  function archivarProducto(banda, producto, motivo) {
    /* Las variantes se traducen a { talla, stock } —la misma forma que
       recibe registrarAlta— para que la bitácora no tenga que saber cómo
       se escribe una talla. Antes acá iban los registros crudos, con
       .size en vez de .talla, y las dos funciones hermanas recibían
       formas distintas de lo mismo. */
    const anotar = conRegistro
      ? movimientos.registrarBaja({
          shiftId: evento?.id ?? null, producto, bandName: banda.name,
          variantes: producto.variantes.map((v) => ({
            talla: variantes.etiquetaTalla(v.size),
            stock: v.stock,
          })),
          motivo,
        })
      : Promise.resolve();

    anotar
      .then(() => productos.archivarProducto(producto.id))
      .then(() => { estado.confirmando = null; estado.error = null; return refrescar(); })
      .catch((err) => { estado.confirmando = null; estado.error = err.message; return refrescar(); });
  }

  /* ---------- El registro de lo que se tocó entre eventos ----------
     La otra mitad del §11.3.d. Registrar siempre no sirve de nada si
     esas líneas no se pueden leer en ningún lado, y por el índice de
     IndexedDB no salen (ver db.movimientosSinTurno).

     Va abajo de todo y después del archivo: es historia, y lo que se
     viene a hacer a esta pantalla es cargar y corregir. Aparece sola
     cuando hay algo que contar — con la lista vacía, bloqueMovimientos
     dibuja una tarjeta que dice "no se tocó nada", y un cartel
     permanente que casi siempre dice lo mismo no justifica el espacio.

     Y no lleva botón de deshacer, a propósito: la decisión fue que la
     reversibilidad sea REGISTRO y no un botón (§11.3.d). Volver atrás
     es tipear el valor de antes, que está ahí escrito. */
  function bloqueBitacora() {
    if (bitacora.length === 0) return null;

    return bloqueMovimientos(bitacora, {
      tonos,
      titulo: 'Registro de cambios',
      ayuda: 'Lo que se tocó del catálogo fuera de un evento. No se edita ni se borra.',
    });
  }

  /* ---------- Lo archivado, y el camino de vuelta ----------
     Vive solo en la pestaña Catálogo, que es donde se cura el catálogo
     del sello entre una tocata y la otra. Adentro de un evento no
     aparece, y no es una omisión: ahí el camino de vuelta para algo que
     sí hacía falta esta noche es "Sumar al evento", que trae lo que se
     dejó en casa sin tocar el catálogo. Recuperar contesta otra
     pregunta —esto vuelve a estar a la venta— y no se contesta con
     gente esperando en la mesa. */
  function bloqueArchivo() {
    const total = estado.archivo.bandas.length + estado.archivo.productos.length;
    // Sin nada archivado no hay bloque: una sección vacía permanente es
    // ruido en la pantalla donde se carga el catálogo.
    if (total === 0) return null;

    const lista = el('ul', { class: 'lista-productos' }, [
      ...estado.archivo.bandas.map((b) => filaArchivada({
        tono: b.tono,
        nombre: b.name,
        // Cuántos productos vuelven con ella es lo que hay que saber antes.
        sub: b.productos === 1 ? 'Banda · 1 producto' : `Banda · ${b.productos} productos`,
        recuperar: () => bandas.recuperarBanda(b.id),
      })),
      ...estado.archivo.productos.map((p) => filaArchivada({
        tono: p.tono,
        nombre: p.name,
        sub: p.bandName,
        icono: iconoTipo(p.type),
        recuperar: () => productos.recuperarProducto(p.id),
      })),
    ]);
    lista.hidden = !estado.archivoAbierto;

    return el('section', { class: 'tarjeta bloque bloque-archivo' }, [
      el('h3', { class: 'form-titulo', text: 'Archivados' }),
      el('button', {
        class: 'enlace-toggle', type: 'button',
        'aria-expanded': String(estado.archivoAbierto),
        text: estado.archivoAbierto ? 'Ocultar lo archivado' : `Ver lo archivado (${total})`,
        onclick: () => { estado.archivoAbierto = !estado.archivoAbierto; pintar(); },
      }),
      lista,
    ]);
  }

  function filaArchivada({ tono, nombre, sub, icono = null, recuperar }) {
    const boton = el('button', {
      class: 'btn btn-sm', text: 'Recuperar',
      onclick: () => {
        boton.disabled = true;
        recuperar()
          .then(() => { estado.error = null; return refrescar(); })
          .catch((err) => { estado.error = err.message; return refrescar(); });
      },
    });

    // El tono va en la fila y lo pinta el borde izquierdo, como en el
    // grupo de una banda: acá el nombre de arriba puede ser el de un
    // producto, y el color identifica a la banda, no a la fila.
    return el('li', { class: tono ? `tono-${tono}` : null }, [
      el('div', { class: 'producto-fila' }, [
        el('div', { class: 'producto-datos' }, [
          el('div', { class: 'producto-cabeza' }, [
            icono,
            el('span', { class: 'producto-nombre', text: nombre }),
          ]),
          el('span', { class: 'fila-sub', text: sub }),
        ]),
        el('div', { class: 'fila-acciones' }, [boton]),
      ]),
    ]);
  }

  /* Los datos los pide quien monta la vista: el router al mostrar la
     pantalla, o vista-apertura.js dentro de su propio refrescar().

     ocultos() es lo unico que sale para afuera, y solo lo usa la
     apertura: que se lea desde aca y no se guarde solo es lo que
     permite que esta vista no sepa nada de turnos abiertos ni de
     eventos por abrir. Devuelve arreglos y no los Sets, para que quien
     los reciba no pueda modificarle el estado por la espalda. */
  return {
    refrescar,
    ocultos: () => ({
      bandas: [...estado.ocultos.bandas],
      productos: [...estado.ocultos.productos],
    }),
  };
}
