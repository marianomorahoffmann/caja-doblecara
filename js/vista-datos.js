/* ============================================================
   VISTA-DATOS.JS — Pantalla "Datos"
   ------------------------------------------------------------
   La salida y la red de seguridad:

     EXPORTAR VENTAS — el archivo que se abre en Excel para hacer los
       tratos con cada banda. Una fila por línea vendida.
     RESPALDO        — copia completa de la base, para no perder el
       evento si el notebook se muere.
     RESTAURAR       — vuelve a cargar un respaldo. Es destructivo:
       reemplaza todo lo que haya, así que pide confirmación.
   ============================================================ */

import { el, descargarArchivo } from './ui.js';
import * as exportar from './exportar.js';
import * as respaldoAuto from './respaldo-auto.js';

// Nombres legibles de cada almacén, para el resumen.
const ETIQUETAS = {
  bands: 'Bandas',
  products: 'Productos',
  variants: 'Tallas',
  shifts: 'Turnos',
  sales: 'Ventas',
  saleItems: 'Líneas vendidas',
};

export function montarVistaDatos(contenedor) {
  const estado = {
    mensaje: null,        // { tipo: 'ok' | 'error', texto }
    archivoPendiente: null, // respaldo leído, esperando confirmación
  };

  let conteo = {};
  let auto = { modo: 'no-soportado' };

  async function refrescar() {
    conteo = await exportar.resumenDatos();
    auto = await respaldoAuto.estado();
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
      bloqueAutomatico(),
      bloqueExportar(),
      bloqueRespaldo(),
    ].filter(Boolean));
  }

  function encabezado() {
    return el('div', { class: 'seccion-encabezado' }, [
      el('h2', { text: 'Datos' }),
      el('p', { class: 'muted', text: 'Saca las ventas para revisarlas en Excel, y guarda un respaldo para no perder nada.' }),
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

  /* ---------- Exportar ventas ---------- */

  function bloqueExportar() {
    const sinVentas = (conteo.sales ?? 0) === 0;

    function exportarVentas() {
      exportar.csvDeVentas()
        .then((csv) => {
          descargarArchivo(exportar.nombreConFecha('ventas', 'csv'), csv, 'text/csv;charset=utf-8');
          estado.mensaje = { tipo: 'ok', texto: 'Archivo de ventas descargado. Ábrelo con Excel.' };
          pintar();
        })
        .catch((err) => { estado.mensaje = { tipo: 'error', texto: err.message }; pintar(); });
    }

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Ventas para Excel' }),
      el('p', { class: 'ayuda', text: 'Una fila por producto vendido, con su banda, talla, cantidad y precio. Las ventas anuladas van marcadas para poder filtrarlas.' }),
      el('button', {
        class: 'btn btn-primary', text: 'Descargar ventas (.csv)',
        disabled: sinVentas ? true : null,
        title: sinVentas ? 'Todavía no hay ventas registradas' : null,
        onclick: exportarVentas,
      }),
    ]);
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

    function confirmar() {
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

  refrescar();

  return { refrescar };
}
