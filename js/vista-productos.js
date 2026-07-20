/* ============================================================
   VISTA-PRODUCTOS.JS — Pantalla "Productos"
   ------------------------------------------------------------
   La interfaz del catalogo. Por ahora (Etapa 3a) gestiona las
   BANDAS: alta, edicion, borrado con guarda. En 3b esta misma
   pantalla dejara entrar a los productos de cada banda, y en 3c a
   sus variantes por talla.

   No toca IndexedDB directo: le pide todo a bandas.js (las reglas)
   que a su vez usa db.js (los datos). Esta pantalla solo sabe de
   pintar y de escuchar clicks.

   Estrategia de render: RE-RENDER COMPLETO. Cada cambio vuelve a
   dibujar toda la vista desde el estado. Con un puñado de bandas es
   lo mas simple que existe —sin diffing, sin sincronizar nodos a
   mano— y a esta escala no se nota. Si algun dia fueran miles,
   recien ahi valdria la pena algo mas fino.
   ============================================================ */

import { el } from './ui.js';
import * as bandas from './bandas.js';

export function montarVistaProductos(contenedor) {
  /* Todo el estado mutable de la pantalla, en un solo lugar.
       editandoId   — id de la banda en edicion, o null si estamos dando de alta
       confirmandoId — id de la banda a la que se le pidio borrar (confirmacion inline)
       error        — mensaje de validacion a mostrar, o null
       borrador     — lo tipeado en el formulario, para no perderlo al re-renderizar */
  const estado = {
    editandoId: null,
    confirmandoId: null,
    error: null,
    borrador: { name: '', commissionPct: '' },
  };

  let bandasConConteo = [];

  /* Vuelve a leer de la base y repinta. Es el punto de entrada que
     usa el router cada vez que se entra a la pantalla, para reflejar
     cambios hechos desde otro lado. */
  async function refrescar() {
    bandasConConteo = await bandas.listarBandasConConteo();
    pintar();
  }

  // Reconstruye toda la vista a partir del estado actual.
  function pintar() {
    contenedor.replaceChildren(
      ...[encabezado(), formulario(), listaDeBandas()].filter(Boolean)
    );
  }

  /* ---------- Piezas ---------- */

  function encabezado() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('h2', { text: 'Bandas' }),
      el('p', {
        class: 'muted',
        text: 'Cada banda tiene su comisión: el porcentaje que el colectivo retiene al liquidar el turno. Los productos se organizan por banda.',
      }),
    ]);
  }

  function formulario() {
    const enEdicion = estado.editandoId !== null;

    // Los inputs se crean en cada render; su valor sale del borrador,
    // asi lo tipeado sobrevive a un repintado por error de validacion.
    const inputNombre = el('input', {
      id: 'banda-nombre', type: 'text', class: 'input',
      value: estado.borrador.name, placeholder: 'Ej: Los Prisioneros',
      maxlength: 60, autocomplete: 'off',
    });
    const inputPct = el('input', {
      id: 'banda-pct', type: 'number', class: 'input input-num',
      value: estado.borrador.commissionPct, min: 0, max: 100, step: 1, placeholder: '0',
    });

    function enviar(evento) {
      evento.preventDefault();  // no recargar la pagina: la manejamos nosotros
      const datos = { name: inputNombre.value, commissionPct: inputPct.value };
      estado.borrador = datos;

      const operacion = enEdicion
        ? bandas.actualizarBanda(estado.editandoId, datos)
        : bandas.crearBanda(datos);

      operacion
        .then(() => {
          // Exito: limpiamos el formulario y volvemos a modo alta.
          estado.error = null;
          estado.editandoId = null;
          estado.borrador = { name: '', commissionPct: '' };
          return refrescar();
        })
        .catch((err) => {
          // bandas.js lanza errores con mensajes ya listos para mostrar.
          estado.error = err.message;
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
      // El aviso lleva role="alert" para que un lector de pantalla lo
      // anuncie apenas aparece, sin que el usuario tenga que buscarlo.
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary', text: enEdicion ? 'Guardar cambios' : 'Agregar' }),
        enEdicion ? el('button', { type: 'button', class: 'btn', text: 'Cancelar', onclick: cancelarEdicion }) : null,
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
    const tieneProductos = banda.numProductos > 0;
    const enConfirmacion = estado.confirmandoId === banda.id;

    return el('li', { class: 'fila' }, [
      el('div', { class: 'fila-datos' }, [
        el('div', { class: 'fila-titulo', text: banda.name }),
        el('div', { class: 'fila-meta' }, [
          el('span', { class: 'chip', text: `Comisión ${banda.commissionPct}%` }),
          el('span', {
            class: 'fila-sub',
            text: `${banda.numProductos} producto${banda.numProductos === 1 ? '' : 's'}`,
          }),
        ]),
      ]),

      // El bloque de acciones se transforma en confirmacion inline al
      // pedir borrar. Preferimos esto a un confirm() nativo: no bloquea,
      // se ve como el resto de la app y es accesible.
      el('div', { class: 'fila-acciones' }, enConfirmacion
        ? [
            el('span', { class: 'confirmar-texto', text: '¿Eliminar?' }),
            el('button', { class: 'btn btn-sm btn-peligro', text: 'Sí', onclick: () => eliminar(banda.id) }),
            el('button', { class: 'btn btn-sm', text: 'No', onclick: () => { estado.confirmandoId = null; pintar(); } }),
          ]
        : [
            el('button', { class: 'btn btn-sm', text: 'Editar', onclick: () => iniciarEdicion(banda) }),
            el('button', {
              class: 'btn btn-sm',
              text: 'Eliminar',
              // Guarda visual: si tiene productos, el boton va deshabilitado
              // y explica por que. La regla se hace cumplir igual en bandas.js.
              disabled: tieneProductos ? true : null,
              title: tieneProductos ? 'Quita los productos de la banda antes de eliminarla' : null,
              onclick: () => { estado.confirmandoId = banda.id; pintar(); },
            }),
          ]),
    ]);
  }

  /* ---------- Acciones ---------- */

  function iniciarEdicion(banda) {
    estado.editandoId = banda.id;
    estado.borrador = { name: banda.name, commissionPct: banda.commissionPct };
    estado.error = null;
    estado.confirmandoId = null;
    pintar();
    // Llevar el foco al formulario deja seguir tecleando sin buscar con el mouse.
    contenedor.querySelector('#banda-nombre')?.focus();
  }

  function cancelarEdicion() {
    estado.editandoId = null;
    estado.borrador = { name: '', commissionPct: '' };
    estado.error = null;
    pintar();
  }

  function eliminar(id) {
    bandas.eliminarBanda(id)
      .then(() => { estado.confirmandoId = null; return refrescar(); })
      .catch((err) => { estado.error = err.message; estado.confirmandoId = null; pintar(); });
  }

  // Deja la vista lista aunque todavia no se haya navegado a ella.
  refrescar();

  // El router usa esto para refrescar los datos al entrar a la pantalla.
  return { refrescar };
}
