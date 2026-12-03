/* VISTA-EVENTOS.JS — la pantalla de inicio: crear un evento y la lista de
   los de la cuenta.

   Un evento en armado tiene dos botones, porque suelen ser dos personas:
   cargar el inventario (vista-armado.js) y abrir la caja
   (vista-apertura.js).
   Tocar uno cerrado abre su detalle: el mismo resumen que se ve durante la
   venta, en solo lectura, con su informe PDF. Lo único editable de un
   evento cerrado es la comisión de tarjeta (no toca ventas ni arqueo).
   Un evento cerrado también se puede reabrir o eliminar. */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import * as informe from './informe.js';
import * as instalar from './instalar.js';
import * as ventasDom from './ventas.js';
import * as ajustes from './ajustes.js';
import * as red from './red.js';
import { cargarEvento, bloquesDeEvento, crearListaVentas } from './piezas-evento.js';

export function montarVistaEventos(contenedor, { alVerArmado, alAbrirCaja, alReabrir } = {}) {
  const estado = {
    viendoId: null,     // el evento cuyo detalle está abierto
    error: null,
    aviso: null,
    ocupado: false,     // guarda de re-entrada de reabrir, eliminar y la comisión
    comisionTexto: null,
    creando: null,      // borrador { id?, title, date }: con id, se corrige ese evento
  };

  let lista = [];
  let breves = new Map();   // id -> { totalVendido, nVentas }
  let detalle = null;       // { turno, resumen, ... } del evento abierto en detalle

  const listaVentas = crearListaVentas({ alCambiar: () => pintar() });

  instalar.alCambiar(() => pintar());

  async function refrescar() {
    lista = await turnos.listarTurnos();
    breves = new Map(await Promise.all(
      lista.map(async (t) => [t.id, await turnos.resumenBreve(t.id)]),
    ));

    const turno = estado.viendoId ? await turnos.obtenerTurno(estado.viendoId) : null;
    detalle = turno ? await cargarEvento(turno) : null;
    if (!detalle) estado.viendoId = null;
    pintar();
  }

  // Para que app.js cuente algo al llegar acá (otra caja cerró el evento).
  function avisar(texto) {
    estado.aviso = texto;
    pintar();
  }

  function pintar() {
    const piezas = detalle ? vistaDetalle() : vistaLista();
    contenedor.replaceChildren(...piezas.filter(Boolean));
  }

  function ver(id) {
    estado.viendoId = id;
    estado.error = null;
    estado.aviso = null;
    estado.comisionTexto = null;
    refrescar();
  }

  /* ---------- La lista ---------- */

  function vistaLista() {
    return [
      el('div', { class: 'seccion-encabezado' }, [el('h2', { text: 'Eventos' })]),
      estado.aviso ? el('p', { class: 'ayuda ayuda-ok', role: 'status', text: estado.aviso }) : null,
      estado.error && !estado.creando ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      llamadaInstalar(),
      estado.creando && !estado.creando.id ? formEvento() : el('button', {
        class: 'btn btn-primary btn-abrir-evento',
        text: 'Crear un evento',
        onclick: () => {
          estado.creando = { title: '', date: '' };
          estado.aviso = null;
          estado.error = null;
          pintar();
          contenedor.querySelector('#crear-titulo')?.focus();
        },
      }),
      ...listaEventos(),
    ];
  }

  // Crear uno nuevo o, con b.id, corregir el nombre y la fecha de uno en armado.
  function formEvento() {
    const b = estado.creando;
    const nuevo = !b.id;
    const campo = (id, etiqueta, attrs, clave) => {
      const input = el('input', { id, class: 'input', value: b[clave], ...attrs });
      input.addEventListener('input', () => { b[clave] = input.value; });
      return el('div', { class: attrs.type === 'text' ? 'campo campo-crece' : 'campo' }, [
        el('label', { for: id, text: etiqueta }), input,
      ]);
    };

    return el('form', {
      class: 'tarjeta form',
      onsubmit: async (ev) => {
        ev.preventDefault();
        if (estado.ocupado) return;
        estado.ocupado = true;
        estado.error = null;
        let turno = null;
        try {
          // Se crea con señal, para que el evento exista en el servidor antes de armarlo.
          if (nuevo && !(await red.salud())) throw new Error('Sin señal. Para crear un evento necesitas conexión.');
          turno = await (nuevo ? turnos.crearEvento(b) : turnos.corregirDatos(b.id, b));
          estado.creando = null;
        } catch (err) {
          estado.error = err.message;
        }
        // Se suelta antes de repintar: si no, los botones quedan apagados.
        estado.ocupado = false;
        if (turno) await refrescar();
        else pintar();
      },
    }, [
      nuevo ? el('h3', { class: 'form-titulo', text: 'Crear un evento' }) : null,
      el('div', { class: 'form-fila' }, [
        campo(nuevo ? 'crear-titulo' : 'editar-titulo', 'Nombre del evento', {
          type: 'text', maxlength: 60, autocomplete: 'off', placeholder: 'Ej.: Feria de invierno',
        }, 'title'),
        campo(nuevo ? 'crear-fecha' : 'editar-fecha', 'Fecha del evento', { type: 'date', required: true }, 'date'),
      ]),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', { type: 'submit', class: 'btn btn-primary', text: nuevo ? 'Crear' : 'Guardar', disabled: estado.ocupado || null }),
        el('button', { type: 'button', class: 'btn', text: 'Cancelar', onclick: () => { estado.creando = null; estado.error = null; pintar(); } }),
      ]),
    ].filter(Boolean));
  }

  // Instalar se hace una vez, con señal, antes del evento.
  function llamadaInstalar() {
    if (instalar.iphoneSinInstalar()) {
      return el('div', { class: 'tarjeta bloque' }, [
        el('p', { class: 'ayuda', text: `Instala la aplicación ahora, con señal: en el evento puede no haber. ${instalar.PASOS_IPHONE}` }),
      ]);
    }
    if (!instalar.disponible()) return null;
    return el('div', { class: 'tarjeta bloque' }, [
      el('p', { class: 'ayuda', text: 'Hazlo ahora, con señal: en el evento puede no haber.' }),
      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn btn-primary', text: 'Instalar la aplicación', onclick: () => instalar.pedir() }),
      ]),
    ]);
  }

  // Lo que viene (en armado) arriba; la caja abierta y lo cerrado abajo.
  function listaEventos() {
    if (lista.length === 0) {
      return [el('p', { class: 'vacio', text: 'Todavía no hay eventos. Crea el primero acá arriba.' })];
    }
    const proximos = lista.filter(turnos.estaArmado);
    const pasados = lista.filter((t) => !turnos.estaArmado(t));
    const grupo = (titulo, filas) => (filas.length === 0 ? null : el('div', { class: 'tarjeta bloque' }, [
      el('div', { class: 'bloque-cabecera' }, [
        el('h3', { class: 'form-titulo', text: titulo }),
        el('span', { class: 'chip', text: `${filas.length} evento${filas.length === 1 ? '' : 's'}` }),
      ]),
      el('ul', { class: 'lista-eventos' }, filas.map(filaEvento)),
    ]));
    return [grupo('Próximos', proximos), grupo('Historial', pasados)].filter(Boolean);
  }

  // El año solo aparece cuando no es el actual: así avisa que es de otra temporada.
  function bloqueFecha(d) {
    const mes = d.toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
    const otroAnio = d.getFullYear() !== new Date().getFullYear();
    return el('span', { class: 'evento-fecha' }, [
      el('span', { class: 'evento-dia', text: String(d.getDate()).padStart(2, '0') }),
      el('span', { class: 'evento-mes', text: mes }),
      otroAnio ? el('span', { class: 'evento-anio', text: String(d.getFullYear()) }) : null,
    ].filter(Boolean));
  }

  function filaEvento(turno) {
    const d = turnos.fechaDe(turno);
    const armado = turnos.estaArmado(turno);
    const abierto = turnos.estaAbierto(turno);
    const hora = turno.openedAt
      ? new Date(turno.openedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })
      : '';
    const breve = breves.get(turno.id) ?? { totalVendido: 0, nVentas: 0 };
    const sub = `${abierto ? `Desde las ${hora}` : hora} · ${breve.nVentas} venta${breve.nVentas === 1 ? '' : 's'}`;

    // El descuadre del cierre, que es lo que se busca al repasar eventos viejos.
    const dif = turno.difference;
    const descuadre = !abierto && Number.isFinite(dif) && dif !== 0
      ? el('span', { class: 'dif-alerta', text: ` · caja ${dif > 0 ? '+' : ''}${formatearCLP(dif)}` })
      : null;

    if (armado && estado.creando?.id === turno.id) {
      return el('li', { class: 'evento-item evento-editando' }, [formEvento()]);
    }

    if (armado) {
      return el('li', { class: 'evento-item evento-armado' }, [
        bloqueFecha(d),
        el('span', { class: 'evento-datos' }, [
          el('span', { class: 'evento-titulo', text: turnos.tituloDe(turno) }),
        ]),
        el('span', { class: 'evento-botones' }, [
          el('button', { class: 'btn btn-sm', text: 'Cargar inventario', onclick: () => alVerArmado?.(turno.id) }),
          el('button', { class: 'btn btn-sm btn-primary', text: 'Abrir caja', onclick: () => alAbrirCaja?.(turno.id) }),
          menuEvento(turno),
        ]),
      ]);
    }

    return el('li', { class: 'evento-item' }, [
      el('button', { class: 'evento-abrir', onclick: () => ver(turno.id) }, [
        bloqueFecha(d),
        el('span', { class: 'evento-datos' }, [
          el('span', { class: 'evento-cabeza' }, [
            el('span', { class: 'evento-titulo', text: turnos.tituloDe(turno) }),
            abierto ? el('span', { class: 'chip chip-abierto', text: 'Caja abierta' }) : null,
          ].filter(Boolean)),
          el('span', { class: 'fila-sub' }, [el('span', { text: sub }), descuadre].filter(Boolean)),
        ]),
        el('span', { class: 'evento-monto', text: formatearCLP(breve.totalVendido) }),
        el('span', { class: 'venta-chevron', 'aria-hidden': 'true', text: '›' }),
      ].filter(Boolean)),
    ]);
  }

  function menuEvento(turno) {
    return el('details', { class: 'menu-evento' }, [
      el('summary', { class: 'btn btn-sm', 'aria-label': 'Más opciones', title: 'Más opciones', text: '⋯' }),
      el('div', { class: 'menu-lista' }, [
        el('button', {
          class: 'menu-opcion', text: 'Editar nombre o fecha',
          onclick: () => {
            estado.creando = { id: turno.id, title: turno.title ?? '', date: turno.date ?? turnos.hoyISO() };
            estado.error = null;
            estado.aviso = null;
            pintar();
            contenedor.querySelector('#editar-titulo')?.focus();
          },
        }),
        el('button', { class: 'menu-opcion', text: 'Eliminar evento', disabled: estado.ocupado || null, onclick: () => eliminar(turno) }),
      ]),
    ]);
  }

  // Un menú abierto se cierra al tocar fuera de él.
  document.addEventListener('click', (ev) => {
    for (const menu of contenedor.querySelectorAll('.menu-evento[open]')) {
      if (!menu.contains(ev.target)) menu.open = false;
    }
  });

  /* ---------- El detalle de un evento ---------- */

  function vistaDetalle() {
    const { turno, resumen } = detalle;
    const fecha = turnos.fechaDe(turno).toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });
    const cerrado = !turnos.estaAbierto(turno);

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('button', {
          class: 'enlace-volver', text: '‹ Volver a eventos',
          onclick: () => ver(null),
        }),
        el('div', { class: 'detalle-titulo' }, [
          el('h2', { text: turnos.tituloDe(turno) }),
          cerrado ? null : el('span', { class: 'chip chip-abierto', text: 'Caja abierta' }),
        ].filter(Boolean)),
        el('p', { class: 'fila-sub', text: fecha }),
        el('div', { class: 'form-acciones' }, [
          el('button', {
            class: 'btn btn-primary', text: 'Informe (PDF)',
            onclick: () => informe.abrirInformeDeEvento(turno).catch((err) => { estado.error = err.message; pintar(); }),
          }),
          cerrado ? el('button', { class: 'btn', text: 'Reabrir caja', disabled: estado.ocupado || null, onclick: () => reabrir(turno) }) : null,
          cerrado ? el('button', { class: 'btn', text: 'Eliminar', disabled: estado.ocupado || null, onclick: () => eliminar(turno) }) : null,
        ].filter(Boolean)),
      ]),
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      estado.aviso ? el('p', { class: 'ayuda ayuda-ok', role: 'status', text: estado.aviso }) : null,
      ...bloquesDeEvento(detalle, {
        listaVentas,
        revision: true,
        comision: bloqueComision(turno, resumen),
      }),
    ];
  }

  async function ocupado(accion) {
    if (estado.ocupado) return;
    estado.ocupado = true;
    estado.error = null;
    estado.aviso = null;
    pintar();
    try {
      await accion();
    } catch (err) {
      estado.error = err.message;
    } finally {
      estado.ocupado = false;
    }
    await refrescar();
  }

  function reabrir(turno) {
    if (!window.confirm('Vas a reabrir la caja de este evento para seguir vendiendo. Se descarta el conteo del cierre: se vuelve a contar al cerrar de nuevo. ¿Continuar?')) return;
    ocupado(async () => {
      await turnos.reabrirTurno(turno.id);
      estado.viendoId = null;
      alReabrir?.();
    });
  }

  function eliminar(turno) {
    if (!window.confirm(`Vas a eliminar «${turnos.tituloDe(turno)}» con sus ventas y su inventario, en todos los equipos. No se puede deshacer. ¿Eliminar?`)) return;
    ocupado(async () => {
      await turnos.eliminarTurno(turno.id);
      estado.viendoId = null;
      estado.aviso = `Se eliminó «${turnos.tituloDe(turno)}».`;
    });
  }

  /* La comisión de tarjeta solo importa para el informe: parte con la
     última usada y se fija acá, antes de sacar el PDF. Sin cobros con
     tarjeta no hay nada sobre qué aplicarla. */
  function bloqueComision(turno, resumen) {
    const cobradoTarjeta = resumen.porMedio[ventasDom.TARJETA]?.cobrado ?? 0;
    if (cobradoTarjeta === 0) return null;

    const pct = detalle.pctComision;
    const comision = ajustes.comisionSobre(cobradoTarjeta, pct);
    const propia = turno.cardFeePct != null;

    const input = el('input', {
      class: 'input input-num',
      id: 'comision-evento',
      type: 'number', min: '0', max: '100', step: '0.01', inputmode: 'decimal',
      value: estado.comisionTexto ?? String(pct),
      oninput: (evento) => { estado.comisionTexto = evento.currentTarget.value; },
    });

    return el('div', { class: 'tarjeta bloque' }, [
      el('div', { class: 'bloque-cabecera' }, [
        el('h3', { class: 'form-titulo', text: 'Comisión de tarjeta' }),
        el('span', { class: 'chip', text: propia ? 'De este evento' : 'Último valor usado' }),
      ]),
      el('div', { class: 'linea-calculo' }, [
        el('span', { text: 'Cobrado con tarjeta' }),
        el('span', { class: 'precio', text: formatearCLP(cobradoTarjeta) }),
      ]),
      el('div', { class: 'linea-calculo linea-total' }, [
        el('span', { text: `Comisión (${ajustes.formatearPorcentaje(pct)})` }),
        el('span', { class: 'precio fuerte', text: comision > 0 ? '−' + formatearCLP(comision) : '—' }),
      ]),
      el('div', { class: 'form-fila form-fila-derecha' }, [
        el('div', { class: 'campo' }, [
          el('label', { for: 'comision-evento', text: 'Porcentaje (%)' }),
          input,
        ]),
        el('div', { class: 'campo campo-boton' }, [
          el('button', {
            class: 'btn btn-primary', text: 'Corregir',
            disabled: estado.ocupado || null,
            onclick: () => ocupado(async () => {
              const actualizado = await turnos.fijarComisionTarjeta(turno.id, input.value);
              estado.comisionTexto = null;
              estado.aviso = `Comisión de este evento: ${ajustes.formatearPorcentaje(actualizado.cardFeePct)}. Vuelve a generar el informe para que salga con el número nuevo.`;
            }),
          }),
        ]),
      ]),
    ]);
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar, avisar };
}
