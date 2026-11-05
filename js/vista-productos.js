/* VISTA-PRODUCTOS.JS — el inventario de un evento en una página, agrupado
   por banda, con alta y edición en el lugar.

   Se monta dos veces: en el armado de un evento (sin bitácora: ahí se está
   montando el inventario) y en «Editar inventario y precios» con la caja
   abierta, donde cada cambio queda en la bitácora del evento con un
   comentario opcional. */

import { el, formatearCLP, iconoTipo, inputPesos, leerPesos } from './ui.js';
import * as catalogo from './catalogo.js';
import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';
import * as movimientos from './movimientos.js';
import * as turnos from './turnos.js';

// 'eventoActual' dice de qué evento es el inventario que se muestra.
export function montarVistaProductos(contenedor, {
  eventoActual, titulo = 'Editar inventario y precios', ayuda = null, conEncabezado = true, alCambiar,
} = {}) {
  const estado = {
    addBanda: { borrador: { name: '' }, error: null },
    activo: null,
    confirmando: null,
    error: null,
    guardando: false,
    pendientes: new Map(),   // casilla -> { banda, producto, variante?, precio?, texto }
    comentario: '',
    nota: null,              // { texto, error } lo último que pasó al guardar
  };
  const barra = el('div', {});

  let arbol = [];
  let evento = null;
  let registra = false;

  async function refrescar() {
    evento = await eventoActual?.() ?? null;
    registra = turnos.estaAbierto(evento);
    arbol = await catalogo.arbol(evento?.id);
    pintar();
    alCambiar?.();
  }

  function pintar() {
    if (!evento) {
      contenedor.replaceChildren(el('p', { class: 'vacio', text: 'No hay ningún evento elegido.' }));
      return;
    }
    // Un repintado no le quita el foco a la casilla en que se está tipeando.
    const foco = document.activeElement?.dataset?.casilla;
    contenedor.replaceChildren(...[
      conEncabezado ? encabezado() : null,
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      formAgregarBanda(),
      arbol.length
        ? el('div', { class: 'lista-grupos' }, arbol.map(grupoBanda))
        : el('p', { class: 'vacio', text: 'Todavía no hay bandas. Agrega la primera acá arriba.' }),
      barra,
    ].filter(Boolean));
    pintarBarra();
    if (foco) contenedor.querySelector(`[data-casilla="${foco}"]`)?.focus();
  }

  function encabezado() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('div', { class: 'detalle-titulo' }, [
        el('h2', { text: titulo }),
      ]),
      ayuda ? el('p', { class: 'ayuda ayuda-pantalla', text: ayuda }) : null,
    ].filter(Boolean));
  }

  function formAgregarBanda() {
    const b = estado.addBanda;

    const inputNombre = el('input', {
      id: 'add-banda-nombre', type: 'text', class: 'input',
      value: b.borrador.name, placeholder: 'Nombre de la banda', maxlength: 60, autocomplete: 'off',
    });
    // Al borrador en cada tecla: una copia nueva de la cuenta repinta la pantalla.
    inputNombre.addEventListener('input', () => { b.borrador.name = inputNombre.value; });

    function enviar(ev) {
      ev.preventDefault();
      if (estado.guardando) return;
      estado.guardando = true;

      const datos = { name: inputNombre.value };
      b.borrador = datos;
      bandas.crearBanda({ ...datos, shiftId: evento.id })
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

  function grupoBanda(banda) {
    const editandoBanda = estado.activo?.modo === 'editar-banda' && estado.activo.id === banda.id;
    const cabecera = editandoBanda ? formEditarBanda(banda) : cabeceraBanda(banda);

    const cuerpoProductos = banda.productos.length
      ? el('ul', { class: 'lista-productos' }, banda.productos.map((p) => el('li', {}, nodoProducto(banda, p))))
      : el('p', { class: 'vacio vacio-productos', text: 'Sin productos todavía.' });

    const pieAgregar = (estado.activo?.modo === 'nuevo-producto' && estado.activo.id === banda.id)
      ? formProducto({ modo: 'nuevo', banda })
      : el('button', { class: 'btn btn-sm btn-agregar', onclick: () => abrirNuevoProducto(banda.id), text: '+ Agregar producto' });

    return el('section', {
      class: `grupo-banda tono-${banda.tono}`,
    }, [cabecera, cuerpoProductos, pieAgregar]);
  }

  function cabeceraBanda(banda) {
    const confirmando = estado.confirmando?.tipo === 'banda' && estado.confirmando.id === banda.id;
    const cuantos = banda.productos.length;

    const pregunta = cuantos === 0
      ? '¿Eliminar?'
      : `¿Eliminar con ${cuantos === 1 ? 'su producto' : `sus ${cuantos} productos`}?`;

    return el('div', { class: 'grupo-cabecera' }, [
      el('div', { class: 'grupo-titulo' }, [
        el('h3', { text: banda.name }),
      ]),
      el('div', { class: 'fila-acciones' }, confirmando
        ? confirmacionInline((comentario) => eliminarBanda(banda, comentario), { texto: pregunta, conComentario: registra && cuantos > 0 })
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => abrirEditarBanda(banda) }),
            // Con la caja abierta no se elimina: lo que se acabó se deja en 0.
            registra ? null : el('button', { class: 'btn btn-sm', text: 'Eliminar', onclick: () => pedirConfirmar('banda', banda.id) }),
          ].filter(Boolean)),
    ]);
  }

  /* Cada cantidad y cada precio se edita en su casilla. Lo cambiado queda
     pendiente (marcado) hasta «Guardar cambios», que lo aplica de una vez:
     con la caja abierta, cada cambio deja su línea en la bitácora, con el
     comentario de la barra. */
  function casilla(clave, valorGuardado, { banda, producto, variante }, props) {
    const pendiente = estado.pendientes.get(clave);
    const input = props.precio
      ? inputPesos({ class: 'casilla casilla-precio', value: pendiente?.texto ?? formatearCLP(valorGuardado), 'aria-label': props.etiqueta })
      : el('input', { type: 'number', class: 'qty casilla', min: 0, step: 1, inputmode: 'numeric', value: pendiente?.texto ?? String(valorGuardado), 'aria-label': props.etiqueta });
    input.dataset.casilla = clave;
    if (pendiente) input.classList.add('cambiada');
    else if (!props.precio && valorGuardado <= 0) input.classList.add('agotado');

    input.addEventListener('input', () => {
      const igual = props.precio ? leerPesos(input.value) === valorGuardado : input.value.trim() === String(valorGuardado);
      if (igual) estado.pendientes.delete(clave);
      else estado.pendientes.set(clave, { banda, producto, variante, precio: props.precio, texto: input.value });
      input.classList.toggle('cambiada', !igual);
      estado.nota = null;
      pintarBarra();
    });
    return input;
  }

  function casillaStock(banda, producto, variante) {
    const talla = variantes.etiquetaTalla(variante.size);
    const varias = producto.variantes.length > 1;
    return el('label', { class: 'casilla-talla' }, [
      varias ? el('span', { text: talla }) : null,
      casilla(variante.id, variante.stock, { banda, producto, variante },
        { etiqueta: `Cantidad de ${producto.name}${varias ? `, talla ${talla}` : ''}` }),
    ].filter(Boolean));
  }

  function casillaPrecio(banda, producto) {
    return casilla(`precio-${producto.id}`, producto.basePrice, { banda, producto },
      { precio: true, etiqueta: `Precio de ${producto.name}` });
  }

  // La barra de guardar: aparece cuando hay algo pendiente.
  function pintarBarra() {
    const n = estado.pendientes.size;
    if (n === 0) {
      barra.classList.remove('barra-guardar');
      barra.replaceChildren(...(estado.nota
        ? [el('p', { class: estado.nota.error ? 'aviso-error' : 'nota-guardado', role: 'status', text: estado.nota.texto })]
        : []));
      return;
    }
    const comentario = registra ? el('input', {
      type: 'text', class: 'input', maxlength: 120, autocomplete: 'off', value: estado.comentario,
      placeholder: 'Comentario (opcional)', 'aria-label': 'Comentario para la bitácora',
    }) : null;
    comentario?.addEventListener('input', () => { estado.comentario = comentario.value; });
    barra.classList.add('barra-guardar');
    barra.replaceChildren(...[
      el('p', { class: 'barra-guardar-texto', text: `${n} cambio${n === 1 ? '' : 's'} sin guardar` }),
      estado.nota?.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.nota.texto }) : null,
      comentario,
      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn btn-primary', text: 'Guardar cambios', disabled: estado.guardando || null, onclick: guardarPendientes }),
        el('button', { class: 'btn', text: 'Descartar', onclick: () => { estado.pendientes.clear(); estado.nota = null; pintar(); } }),
      ]),
    ].filter(Boolean));
  }

  async function guardarPendientes() {
    if (estado.guardando) return;

    // Primero se revisa todo: o entra todo, o no entra nada.
    const porProducto = new Map();
    for (const c of estado.pendientes.values()) {
      const texto = c.texto.trim();
      const valor = c.precio ? leerPesos(texto) : (/^\d+$/.test(texto) ? Number(texto) : null);
      if (valor === null) {
        estado.nota = { error: true, texto: c.precio
          ? `El precio de ${c.producto.name} va en pesos, sin decimales (ej.: 15.000).`
          : `La cantidad de ${c.producto.name} va como un número entero, 0 o más.` };
        pintarBarra();
        return;
      }
      if (!porProducto.has(c.producto.id)) porProducto.set(c.producto.id, { banda: c.banda, producto: c.producto, precio: null, tallas: [] });
      const g = porProducto.get(c.producto.id);
      if (c.precio) g.precio = valor; else g.tallas.push({ variante: c.variante, stock: valor });
    }

    estado.guardando = true;
    pintarBarra();
    const motivo = estado.comentario.trim();
    let n = 0;
    try {
      for (const { banda, producto, precio, tallas } of porProducto.values()) {
        const antes = new Map();
        const despues = new Map();
        for (const { variante, stock } of tallas) {
          const previo = await variantes.fijarStock(variante.id, stock);
          if (previo === null) continue;
          antes.set(variantes.etiquetaTalla(variante.size), previo);
          despues.set(variantes.etiquetaTalla(variante.size), stock);
          n++;
        }
        const precioNuevo = precio !== null && precio !== producto.basePrice ? precio : producto.basePrice;
        if (precioNuevo !== producto.basePrice) {
          await productos.actualizarProducto(producto.id, { name: producto.name, basePrice: precioNuevo, type: producto.type });
          n++;
        }
        if (registra) {
          await movimientos.registrarEdicion({
            shiftId: evento.id, bandName: banda.name, motivo,
            antes: { name: producto.name, basePrice: producto.basePrice, tallas: antes },
            despues: { name: producto.name, basePrice: precioNuevo, tallas: despues },
          });
        }
      }
      estado.pendientes.clear();
      estado.comentario = '';
      estado.nota = { texto: `${n} cambio${n === 1 ? '' : 's'} guardado${n === 1 ? '' : 's'}.` };
    } catch (err) {
      estado.nota = { error: true, texto: err.message };
    } finally {
      estado.guardando = false;
    }
    await refrescar();
  }

  function formEditarBanda(banda) {
    const a = estado.activo;
    const inputNombre = el('input', { type: 'text', class: 'input', value: a.borrador.name, maxlength: 60, autocomplete: 'off' });
    inputNombre.addEventListener('input', () => { a.borrador.name = inputNombre.value; });

    function enviar(ev) {
      ev.preventDefault();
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

  function nodoProducto(banda, producto) {
    if (estado.activo?.modo === 'editar-producto' && estado.activo.id === producto.id) {
      return formProducto({ modo: 'editar', banda, producto });
    }

    const confirmando = estado.confirmando?.tipo === 'producto' && estado.confirmando.id === producto.id;

    const tallas = producto.variantes.length
      ? el('div', { class: 'casillas' }, producto.variantes.map((v) => casillaStock(banda, producto, v)))
      : el('span', { class: 'fila-sub', text: 'sin stock cargado' });

    return el('div', { class: 'producto-fila' }, [
      el('div', { class: 'producto-datos' }, [
        el('div', { class: 'producto-cabeza' }, [
          iconoTipo(producto.type),
          el('span', { class: 'producto-nombre', text: producto.name }),
          casillaPrecio(banda, producto),
        ]),
        tallas,
      ]),
      // Con la caja abierta todo se edita en las casillas.
      registra ? null : el('div', { class: 'fila-acciones' }, confirmando
        ? confirmacionInline((comentario) => eliminarProducto(banda, producto, comentario), { texto: '¿Eliminar?' })
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => abrirEditarProducto(producto) }),
            el('button', { class: 'btn btn-sm', text: 'Eliminar', onclick: () => pedirConfirmar('producto', producto.id) }),
          ]),
    ].filter(Boolean));
  }

  function formProducto({ modo, banda, producto }) {
    const editando = modo === 'editar';
    const a = estado.activo;

    const inputNombre = el('input', {
      id: 'prod-nombre-activo', type: 'text', class: 'input',
      value: a.borrador.name, placeholder: 'Nombre del producto', maxlength: 80, autocomplete: 'off',
    });
    const inputPrecio = inputPesos({ required: true, value: a.borrador.basePrice, placeholder: 'Precio' });
    const cantidades = campoCantidades(a.borrador.tallas || {}, {
      tipo: a.borrador.type, obligatorio: !editando,
    });
    const selectorTipo = crearSelectorTipo(a.borrador.type, (tipo) => {
      cantidades.cambiarTipo(tipo);
      recordarBorrador();
    });
    const campoMotivo = registra ? inputComentario(a.borrador.motivo ?? '') : null;

    // Al día en cada tecla: una sincronización puede repintar la pantalla
    // en cualquier momento, y el formulario se rearma desde el borrador.
    function recordarBorrador() {
      a.borrador = {
        name: inputNombre.value,
        basePrice: inputPrecio.value,
        type: selectorTipo.leer(),
        tallas: cantidades.leer(),
        motivo: campoMotivo ? campoMotivo.input.value : '',
      };
    }

    function enviar(ev) {
      ev.preventDefault();
      if (estado.guardando) return;
      estado.guardando = true;

      recordarBorrador();
      guardarProducto({ modo, banda, producto, datos: a.borrador })
        .catch((err) => { a.error = err.message; pintar(); contenedor.querySelector('#prod-nombre-activo')?.focus(); })
        .finally(() => { estado.guardando = false; });
    }

    return el('form', { class: 'tarjeta form form-inline form-producto', onsubmit: enviar, oninput: recordarBorrador }, [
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

  function crearSelectorTipo(inicial, alCambiar) {
    let elegido = productos.tipoValido(inicial ?? productos.TIPO_POR_DEFECTO);
    const botones = new Map();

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
        'aria-pressed': String(t.valor === elegido),
        onclick: () => marcar(t.valor),
      }, [iconoTipo(t.valor), el('span', { class: 'tipo-etiqueta', text: t.etiqueta })]));
    }

    return {
      nodo: el('div', { class: 'selector-tipo' }, [...botones.values()]),
      leer: () => elegido,
    };
  }

  function campoCantidades(iniciales, { tipo, obligatorio }) {
    let tipoActual = productos.tipoValido(tipo);
    let abiertaAMano = false;
    const valores = { ...iniciales };
    let casillas = [];

    const etiqueta = el('label', {});
    const caja = el('div', {});
    const aviso = el('p', { class: 'ayuda' });
    const enlace = el('button', { class: 'enlace-toggle', type: 'button' });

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

      etiqueta.textContent = (conTallas ? 'Stock por talla' : 'Cantidad')
        + (obligatorio ? ' (obligatorio)' : '');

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
      cambiarTipo: (nuevo) => {
        recordar();
        tipoActual = productos.tipoValido(nuevo);
        abiertaAMano = false;
        pintarCasillas();
      },
    };
  }

  function inputComentario(valor) {
    const input = el('input', {
      type: 'text', class: 'input', maxlength: 80, autocomplete: 'off',
      value: valor, placeholder: 'Ej.: se llevaron una polera para la banda',
    });
    const nodo = el('div', { class: 'campo campo-motivo' }, [
      el('label', { text: 'Comentario (opcional)' }),
      input,
    ]);
    return { nodo, input };
  }

  function confirmacionInline(alConfirmar, { conComentario = false, texto = '¿Eliminar?' } = {}) {
    const input = conComentario
      ? el('input', {
          type: 'text', class: 'input confirmar-motivo', maxlength: 80,
          placeholder: 'Comentario (opcional)', autocomplete: 'off', 'aria-label': 'Comentario',
        })
      : null;

    const si = el('button', {
      class: 'btn btn-sm btn-peligro', text: 'Sí',
      onclick: () => { si.disabled = true; alConfirmar(input ? input.value.trim() : ''); },
    });

    return [
      el('span', { class: 'confirmar-texto', text: texto }),
      input,
      si,
      el('button', { class: 'btn btn-sm', text: 'No', onclick: cerrarConfirmacion }),
    ].filter(Boolean);
  }

  function tallasDeProducto(producto) {
    return new Map(producto.variantes.map((v) => [variantes.etiquetaTalla(v.size), v.stock]));
  }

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

    const motivo = (datos.motivo ?? '').trim();

    const antes = modo === 'editar'
      ? { name: producto.name, basePrice: producto.basePrice, tallas: tallasDeProducto(producto) }
      : null;

    if (modo === 'editar') {
      variantes.validarCantidades(cantidades);
      await productos.actualizarProducto(producto.id, { name: datos.name, basePrice: datos.basePrice, type: datos.type });
      productId = producto.id;
    } else {
      if (Object.values(cantidades).every((v) => String(v).trim() === '')) {
        throw new Error('Falta el stock: escribe al menos una cantidad.');
      }
      variantes.validarCantidades(cantidades);
      const nuevo = await productos.crearProducto({ bandId: banda.id, name: datos.name, basePrice: datos.basePrice, type: datos.type });
      productId = nuevo.id;
    }

    await variantes.sincronizarTallas(productId, cantidades);

    if (registra) {
      const shiftId = evento.id;
      const despues = { name: datos.name.trim(), basePrice: leerPesos(datos.basePrice), tallas: tallasDeGrilla(cantidades) };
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

  function abrirNuevoProducto(bandId) {
    estado.activo = { modo: 'nuevo-producto', id: bandId, error: null, borrador: { name: '', basePrice: '', type: productos.TIPO_POR_DEFECTO, tallas: {}, motivo: '' } };
    estado.confirmando = null;
    pintar();
    contenedor.querySelector('#prod-nombre-activo')?.focus();
  }

  function abrirEditarProducto(producto) {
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

  function pedirConfirmar(tipo, id) {
    estado.confirmando = { tipo, id };
    estado.activo = null;
    pintar();
  }

  function cerrarConfirmacion() {
    estado.confirmando = null;
    pintar();
  }

  function terminar(promesa) {
    promesa
      .then(() => { estado.confirmando = null; estado.error = null; return refrescar(); })
      .catch((err) => { estado.confirmando = null; estado.error = err.message; return refrescar(); });
  }

  // Con la caja abierta, lo que se va deja su línea en la bitácora.
  async function anotarBaja(banda, producto, comentario) {
    if (!registra) return;
    await movimientos.registrarBaja({
      shiftId: evento.id, producto, bandName: banda.name,
      variantes: producto.variantes.map((v) => ({ talla: variantes.etiquetaTalla(v.size), stock: v.stock })),
      motivo: comentario,
    });
  }

  function eliminarBanda(banda, comentario) {
    terminar((async () => {
      for (const producto of banda.productos) await anotarBaja(banda, producto, comentario);
      await bandas.eliminarBanda(banda.id);
    })());
  }

  function eliminarProducto(banda, producto, comentario) {
    terminar((async () => {
      await anotarBaja(banda, producto, comentario);
      await productos.eliminarProducto(producto.id);
    })());
  }

  return { refrescar };
}
