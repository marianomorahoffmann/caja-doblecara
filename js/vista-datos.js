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

  async function refrescar() {
    conteo = await exportar.resumenDatos();
    pintar();
  }

  function pintar() {
    contenedor.replaceChildren(...[
      encabezado(),
      estado.mensaje ? bloqueMensaje() : null,
      bloqueResumen(),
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
