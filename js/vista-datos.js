/* ============================================================
   VISTA-DATOS.JS — Panel de configuración
   ------------------------------------------------------------
   Dos cosas conviven acá.

   El único AJUSTE con peso propio, la comisión de tarjeta: el
   porcentaje que se queda el proveedor del posnet de cada cobro, y que
   el informe del evento descuenta a cada banda (ver ajustes.js). Vive
   en este panel y no en la pantalla de un evento porque se configura
   una vez y vale para todos.

   Y la red de seguridad de los datos:

     RESPALDO AUTOMÁTICO — una copia a una carpeta real, cada 15 min.
     RESPALDO            — copia completa a mano, para guardarla aparte.
     RESTAURAR           — vuelve a cargar un respaldo. Es destructivo:
       reemplaza todo lo que haya, así que pide confirmación.

   El informe del evento NO vive acá: es un resultado de un evento, no
   un ajuste de la app. Se ofrece al cerrar el evento y en el detalle de
   cada evento de la lista, que es donde uno lo busca.
   ============================================================ */

import { el, descargarArchivo } from './ui.js';
import * as exportar from './exportar.js';
import * as respaldoAuto from './respaldo-auto.js';
import * as ajustes from './ajustes.js';

// Nombres legibles de cada almacén, para el resumen.
const ETIQUETAS = {
  bands: 'Bandas',
  products: 'Productos',
  variants: 'Tallas',
  shifts: 'Turnos',
  sales: 'Ventas',
  saleItems: 'Líneas vendidas',
  movements: 'Movimientos',
};

export function montarVistaDatos(contenedor) {
  const estado = {
    mensaje: null,        // { tipo: 'ok' | 'error', texto }
    archivoPendiente: null, // respaldo leído, esperando confirmación
  };

  let conteo = {};
  let auto = { modo: 'no-soportado' };
  let comisionTarjeta = ajustes.COMISION_POR_DEFECTO;
  /* Lo que se está tecleando en el campo de comisión; null = mostrar lo
     guardado. El panel se repinta entero ante cualquier cambio (incluido
     el aviso del respaldo automático, que llega solo cada 15 minutos), y
     sin esto el campo volvería al valor guardado en medio de la edición
     — justo al rebotar un valor inválido, que es cuando uno necesita ver
     qué escribió. */
  let comisionTexto = null;

  async function refrescar() {
    conteo = await exportar.resumenDatos();
    auto = await respaldoAuto.estado();
    comisionTarjeta = await ajustes.leerComisionTarjeta();
    pintar();
  }

  // El respaldo automático avisa cuando escribe o cambia de estado, para
  // que la pantalla muestre la hora de la última copia sin recargar.
  respaldoAuto.alCambiar(() => {
    respaldoAuto.estado().then((nuevo) => { auto = nuevo; pintar(); });
  });

  function pintar() {
    contenedor.replaceChildren(...[
      encabezado(),
      estado.mensaje ? bloqueMensaje() : null,
      bloqueResumen(),
      bloqueComision(),
      bloqueAutomatico(),
      bloqueRespaldo(),
    ].filter(Boolean));
  }

  function encabezado() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('h2', { text: 'Configuración' }),
      el('p', { class: 'muted', text: 'Ajustes de la caja y respaldos, para no perder nada. El informe de cada evento se descarga desde el evento.' }),
    ]);
  }

  function bloqueMensaje() {
    const { tipo, texto } = estado.mensaje;
    return el('div', { class: `banner-caja banner-${tipo}`, role: 'status' }, [
      el('span', { text: texto }),
      el('button', { class: 'banner-cerrar', 'aria-label': 'Cerrar', text: '×', onclick: () => { estado.mensaje = null; pintar(); } }),
    ]);
  }

  /* ---------- Qué hay guardado ---------- */

  function bloqueResumen() {
    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Lo que hay guardado' }),
      el('div', { class: 'conteos' }, Object.entries(ETIQUETAS).map(([store, etiqueta]) =>
        el('div', { class: 'conteo' }, [
          el('span', { class: 'conteo-num', text: String(conteo[store] ?? 0) }),
          el('span', { class: 'conteo-label', text: etiqueta }),
        ]))),
    ]);
  }

  /* ---------- Comisión de tarjeta ---------- */

  /* El porcentaje que cobra el proveedor del posnet. Se configura una vez
     y el informe de cada evento lo descuenta a la banda que vendió, sobre
     la parte que se pagó con tarjeta (ver ajustes.js e informe.js). */
  function bloqueComision() {
    const input = el('input', {
      class: 'input input-num',
      id: 'comision-tarjeta',
      type: 'number',
      min: '0',
      max: '100',
      step: '0.01',
      // El teclado numérico del celular con punto decimal; en el notebook
      // no cambia nada, pero la app es instalable en los dos.
      inputmode: 'decimal',
      value: comisionTexto ?? String(comisionTarjeta),
      oninput: (evento) => { comisionTexto = evento.currentTarget.value; },
    });

    function guardar(evento) {
      // Guarda de re-entrada, como toda escritura de la app. Acá el daño de
      // un doble click sería nulo (escribe dos veces el mismo número), pero
      // el patrón vale igual: si algo escribe en la base, un click de más
      // no puede significar dos operaciones.
      const boton = evento.currentTarget;
      boton.disabled = true;

      ajustes.guardarComisionTarjeta(input.value)
        .then((pct) => {
          estado.mensaje = {
            tipo: 'ok',
            texto: pct > 0
              ? `Comisión de tarjeta guardada: ${ajustes.formatearPorcentaje(pct)}.`
              : 'Comisión de tarjeta en 0%: el informe no va a descontar nada.',
          };
          // Guardado: el campo vuelve a mostrar lo que hay en la base, ya
          // normalizado ("2,95" escrito con coma se ve como 2.95).
          comisionTexto = null;
          // refrescar() vuelve a pintar el bloque entero, así que el botón
          // se recrea habilitado; no hace falta soltarlo a mano.
          return refrescar();
        })
        .catch((err) => {
          boton.disabled = false;
          estado.mensaje = { tipo: 'error', texto: err.message };
          pintar();
        });
    }

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Comisión de tarjeta' }),
      el('p', { class: 'ayuda', text: 'Lo que se queda el proveedor de la tarjeta de cada cobro. En el informe del evento se le descuenta a cada banda, sobre lo suyo que se haya pagado con tarjeta. No afecta el arqueo de efectivo ni lo que se cobra en la caja.' }),

      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo' }, [
          el('label', { for: 'comision-tarjeta', text: 'Porcentaje (%)' }),
          input,
        ]),
        el('div', { class: 'campo campo-boton' }, [
          el('button', { class: 'btn btn-primary', text: 'Guardar comisión', onclick: guardar }),
        ]),
      ]),

      el('p', { class: 'ayuda', text: 'Los eventos ya cerrados guardan el porcentaje que regía ese día, así que cambiarlo acá no altera sus informes.' }),
    ]);
  }

  /* ---------- Respaldo automático ---------- */

  function bloqueAutomatico() {
    const contenido = [
      el('h3', { class: 'form-titulo', text: 'Respaldo automático' }),
    ];

    if (auto.modo === 'no-soportado') {
      contenido.push(
        el('p', { class: 'ayuda', text: 'Este navegador no permite que la app escriba en una carpeta. En Chrome o Edge sí funciona; mientras tanto, descarga el respaldo a mano.' }),
      );
      return el('div', { class: 'tarjeta bloque' }, contenido);
    }

    if (auto.modo === 'sin-carpeta') {
      contenido.push(
        el('p', { class: 'ayuda', text: 'Elige una carpeta y la app guardará ahí una copia cada 15 minutos, sola. Es la forma de no depender de acordarse de apretar un botón.' }),
        el('button', { class: 'btn btn-primary', text: 'Elegir carpeta…', onclick: elegirCarpeta }),
      );
      return el('div', { class: 'tarjeta bloque' }, contenido);
    }

    // Ya hay carpeta: mostramos su nombre y el estado.
    contenido.push(
      el('div', { class: 'auto-estado' }, [
        el('span', {
          class: `punto-estado ${auto.modo === 'activo' ? 'punto-ok' : 'punto-alerta'}`,
          'aria-hidden': 'true',
        }),
        el('div', {}, [
          el('div', { text: auto.modo === 'activo' ? `Guardando en «${auto.carpeta}»` : `Pausado — falta permiso sobre «${auto.carpeta}»` }),
          el('div', {
            class: 'fila-sub',
            text: auto.ultimo
              ? `Última copia: ${new Date(auto.ultimo).toLocaleString('es-CL')}`
              : 'Todavía no se guardó ninguna copia.',
          }),
        ]),
      ]),
    );

    if (auto.modo === 'sin-permiso') {
      contenido.push(
        el('p', { class: 'ayuda', text: 'El navegador pide confirmar el acceso a la carpeta después de reiniciar. Es un click y vuelve a andar solo.' }),
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn btn-primary', text: 'Reactivar', onclick: reactivar }),
          el('button', { class: 'btn', text: 'Elegir otra carpeta…', onclick: elegirCarpeta }),
        ]),
      );
    } else {
      contenido.push(
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn', text: 'Guardar copia ahora', onclick: respaldarAhora }),
          el('button', { class: 'btn', text: 'Cambiar carpeta…', onclick: elegirCarpeta }),
        ]),
      );
    }

    return el('div', { class: 'tarjeta bloque' }, contenido);
  }

  function elegirCarpeta() {
    respaldoAuto.elegirCarpeta()
      .then((nombre) => {
        // null = el usuario cerró el selector sin elegir.
        if (nombre) estado.mensaje = { tipo: 'ok', texto: `Respaldo automático activado en «${nombre}».` };
        return refrescar();
      })
      .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
  }

  function reactivar() {
    respaldoAuto.reactivar()
      .then((ok) => {
        estado.mensaje = ok
          ? { tipo: 'ok', texto: 'Respaldo automático reactivado.' }
          : { tipo: 'error', texto: 'No se dio permiso a la carpeta.' };
        return refrescar();
      })
      .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
  }

  function respaldarAhora() {
    respaldoAuto.respaldarAhora()
      .then((r) => {
        estado.mensaje = r.ok
          ? { tipo: 'ok', texto: r.sinCambios ? 'La copia ya estaba al día.' : 'Copia guardada en la carpeta.' }
          : { tipo: 'error', texto: r.motivo };
        return refrescar();
      })
      .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
  }

  /* ---------- Respaldo y restauración ---------- */

  function bloqueRespaldo() {
    function descargarRespaldo() {
      exportar.respaldoCompleto()
        .then((respaldo) => {
          descargarArchivo(
            exportar.nombreConFecha('respaldo-caja', 'json'),
            JSON.stringify(respaldo, null, 2),
            'application/json',
          );
          estado.mensaje = { tipo: 'ok', texto: 'Respaldo descargado. Guárdalo en un lugar seguro.' };
          pintar();
        })
        .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
    }

    // El input de archivo va oculto: el botón visible lo dispara. Un
    // <input type="file"> crudo se ve distinto en cada navegador.
    const inputArchivo = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
    inputArchivo.addEventListener('change', () => {
      const archivo = inputArchivo.files?.[0];
      if (!archivo) return;
      archivo.text()
        .then((texto) => {
          const respaldo = JSON.parse(texto);
          estado.archivoPendiente = { nombre: archivo.name, respaldo };
          estado.mensaje = null;
          pintar();
        })
        .catch(() => {
          estado.mensaje = { tipo: 'error', texto: 'No se pudo leer el archivo: no parece un .json válido.' };
          pintar();
        });
    });

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Respaldo' }),
      el('p', { class: 'ayuda', text: 'El respaldo guarda todo: bandas, productos, stock, turnos y ventas. Si el notebook falla, con este archivo se recupera el evento completo.' }),

      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn btn-primary', text: 'Descargar respaldo (.json)', onclick: descargarRespaldo }),
        el('button', { class: 'btn', text: 'Restaurar desde archivo…', onclick: () => inputArchivo.click() }),
      ]),
      inputArchivo,

      estado.archivoPendiente ? confirmacionRestaurar() : null,
    ]);
  }

  /* Restaurar pisa todo lo que haya, así que antes de hacerlo mostramos
     qué trae el archivo y pedimos confirmación explícita. */
  function confirmacionRestaurar() {
    const { nombre, respaldo } = estado.archivoPendiente;
    const datos = respaldo?.datos ?? {};
    const fecha = respaldo?.exportadoEl
      ? new Date(respaldo.exportadoEl).toLocaleString('es-CL')
      : 'fecha desconocida';

    function confirmar(evento) {
      // Restaurar reemplaza toda la base: que se dispare dos veces no
      // corrompe nada (la segunda escribe lo mismo), pero son dos borrados
      // completos seguidos y no hay razón para permitirlo.
      if (evento?.currentTarget) evento.currentTarget.disabled = true;

      exportar.restaurarRespaldo(respaldo)
        .then(() => {
          estado.archivoPendiente = null;
          estado.mensaje = { tipo: 'ok', texto: 'Respaldo restaurado. Los datos anteriores fueron reemplazados.' };
          return refrescar();
        })
        .catch((err) => {
          estado.archivoPendiente = null;
          estado.mensaje = { tipo: 'error', texto: err.message };
          pintar();
        });
    }

    return el('div', { class: 'anulacion' }, [
      el('p', { class: 'anulacion-titulo', text: `Restaurar «${nombre}»` }),
      el('p', { class: 'ayuda', text: `Respaldo del ${fecha}. Trae ${(datos.sales ?? []).length} venta(s), ${(datos.products ?? []).length} producto(s) y ${(datos.bands ?? []).length} banda(s).` }),
      el('p', { class: 'aviso-error', role: 'alert', text: 'Esto reemplaza TODOS los datos actuales. Si lo que tienes ahora te sirve, descarga primero un respaldo.' }),
      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn btn-sm btn-peligro', text: 'Sí, reemplazar todo', onclick: confirmar }),
        el('button', { class: 'btn btn-sm', text: 'Cancelar', onclick: () => { estado.archivoPendiente = null; pintar(); } }),
      ]),
    ]);
  }

  /* Los datos los pide app.js cada vez que se ABRE el panel, no al
     arrancar la app: así los conteos son los de ese momento y no los de
     cuando se cargó la página hace tres horas. */
  return { refrescar };
}
