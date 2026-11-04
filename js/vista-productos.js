/* VISTA-PRODUCTOS.JS — el catálogo en una página, agrupado por banda, con
   alta y edición en el lugar.

   Se monta tres veces: la pestaña Catálogo (con lo archivado y la bitácora
   suelta), dentro de la apertura (con las casillas de Visible y sin
   bitácora) y la pestaña Inventario durante el evento (cada cambio pide
   motivo y queda en la bitácora del evento). */

import { el, formatearCLP, iconoTipo } from './ui.js';
import * as catalogo from './catalogo.js';
import * as bandas from './bandas.js';
import * as productos from './productos.js';
import * as variantes from './variantes.js';
import * as movimientos from './movimientos.js';
import * as turnos from './turnos.js';
import { bloqueMovimientos } from './piezas-evento.js';

export function montarVistaProductos(contenedor, {
  conRegistro = false, conVisibilidad = false, conArchivo = false, titulo = 'Inventario',
} = {}) {
  const estado = {
    addBanda: { borrador: { name: '' }, error: null },
    activo: null,
    confirmando: null,
    error: null,
    guardando: false,
    ocultos: { bandas: new Set(), productos: new Set() },
    archivo: { bandas: [], productos: [] },
    archivoAbierto: false,
  };

  let bitacora = [];
  let tonos = new Map();

  let arbol = [];

  let evento = null;

  async function refrescar() {
    evento = conRegistro ? await movimientos.eventoEnCurso() : null;
    if (conRegistro) {
      estado.ocultos.bandas = new Set(evento?.hiddenBands ?? []);
      estado.ocultos.productos = new Set(evento?.hiddenProducts ?? []);
    }
    arbol = await catalogo.arbol();
    if (conArchivo) estado.archivo = await catalogo.archivados();

    if (conRegistro && !evento) {
      bitacora = await movimientos.listarSinEvento();
      tonos = bandas.tonosPorNombre(await bandas.listarBandas());
    } else {
      bitacora = [];
    }
    pintar();
  }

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
    const cantidades = campoCantidades(a.borrador.tallas || {}, {
      tipo: a.borrador.type, obligatorio: !editando,
    });
    const selectorTipo = crearSelectorTipo(a.borrador.type, (tipo) => {
      cantidades.cambiarTipo(tipo);
      recordarBorrador();
    });
    const campoMotivo = conRegistro ? inputMotivo(a.borrador.motivo ?? '') : null;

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

  function confirmacionInline(alConfirmar, { pedirMotivo = false, texto = '¿Archivar?' } = {}) {
    const input = pedirMotivo
      ? el('input', {
          type: 'text', class: 'input confirmar-motivo', maxlength: 80,
          placeholder: 'Motivo', autocomplete: 'off', 'aria-label': 'Motivo de la baja',
        })
      : null;

    const si = el('button', {
      class: 'btn btn-sm btn-peligro', text: 'Sí',
      disabled: pedirMotivo ? true : null,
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
    if (conRegistro && !motivo) throw new Error('Falta el motivo del cambio.');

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

    if (conRegistro) {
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

  function archivarBanda(id) {
    bandas.archivarBanda(id)
      .then(() => { estado.confirmando = null; estado.error = null; return refrescar(); })
      .catch((err) => { estado.confirmando = null; estado.error = err.message; return refrescar(); });
  }

  function archivarProducto(banda, producto, motivo) {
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

  function bloqueBitacora() {
    if (bitacora.length === 0) return null;

    return bloqueMovimientos(bitacora, {
      tonos,
      titulo: 'Registro de cambios',
      ayuda: 'Lo que se tocó del catálogo fuera de un evento. No se edita ni se borra.',
    });
  }

  function bloqueArchivo() {
    const total = estado.archivo.bandas.length + estado.archivo.productos.length;
    if (total === 0) return null;

    const lista = el('ul', { class: 'lista-productos' }, [
      ...estado.archivo.bandas.map((b) => filaArchivada({
        tono: b.tono,
        nombre: b.name,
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

  return {
    refrescar,
    ocultos: () => ({
      bandas: [...estado.ocultos.bandas],
      productos: [...estado.ocultos.productos],
    }),
  };
}
