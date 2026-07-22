/* ============================================================
   VISTA-CIERRE.JS — Fase 3: cerrar el evento
   ------------------------------------------------------------
   Se cuenta lo que hay y se compara con lo que debería haber.

   El conteo es A CIEGAS a propósito: mientras escribes, la app no te
   muestra cuánto esperaba. Si lo mostrara, nadie contaría — se
   confirmaría el número sugerido y el control no serviría de nada.
   Las diferencias aparecen recién al confirmar.

   Por ahora cuenta el efectivo. El conteo del inventario completo
   llega en el paso siguiente.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';

export function montarVistaCierre(contenedor, { alCerrar, alCancelar } = {}) {
  const estado = {
    conteoMonto: '',
    error: null,
    resultado: null,   // { turno, resumen } una vez cerrado
  };

  let turno = null;
  let resumen = null;

  async function refrescar() {
    // Si ya cerramos, dejamos el resultado en pantalla.
    if (estado.resultado) { pintar(); return; }
    turno = await turnos.turnoAbierto();
    resumen = turno ? await turnos.resumenTurno(turno) : null;
    pintar();
  }

  function pintar() {
    if (estado.resultado) { contenedor.replaceChildren(...vistaResultado()); return; }
    if (!turno) {
      contenedor.replaceChildren(el('p', { class: 'vacio', text: 'No hay ningún evento abierto.' }));
      return;
    }
    contenedor.replaceChildren(...vistaConteo().filter(Boolean));
  }

  /* ---------- Conteo a ciegas ---------- */

  function vistaConteo() {
    const input = el('input', {
      id: 'conteo-monto', type: 'number', class: 'input input-num',
      min: 0, step: 1000, value: estado.conteoMonto, placeholder: '0',
    });
    input.addEventListener('input', () => { estado.conteoMonto = input.value; });

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a la caja', onclick: () => alCancelar?.() }),
        el('h2', { text: 'Cerrar el evento' }),
        el('p', { class: 'muted', text: 'Cuenta la plata que hay en la caja y escríbela. Las diferencias aparecen al confirmar.' }),
      ]),

      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,

      el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Efectivo contado' }),
        el('div', { class: 'linea-calculo' }, [
          el('label', { for: 'conteo-monto', text: 'Cuánto hay en la caja' }),
          input,
        ]),
        el('p', { class: 'ayuda', text: 'A propósito no te mostramos cuánto debería haber: si lo viéramos antes de contar, nadie contaría de verdad.' }),
      ]),

      el('div', { class: 'form-acciones' }, [
        el('button', { class: 'btn btn-primary btn-cerrar-turno', text: 'Cerrar el evento', onclick: cerrar }),
      ]),
    ];
  }

  function cerrar() {
    turnos.cerrarTurno(turno.id, { countedCash: estado.conteoMonto === '' ? 0 : estado.conteoMonto })
      .then((cierre) => { estado.error = null; estado.resultado = cierre; pintar(); })
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  /* ---------- Resultado ---------- */

  function vistaResultado() {
    const { turno: t, resumen: r } = estado.resultado;
    const dif = t.difference ?? 0;
    const cuadra = dif === 0;

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('h2', { text: 'Evento cerrado' }),
        el('p', { class: 'muted', text: cuadra
          ? 'La caja cuadró exactamente.'
          : 'Hubo una diferencia. Queda registrada en el evento.' }),
      ]),

      el('div', { class: 'tarjeta bloque' }, [
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Vendido' }), el('span', { class: 'precio', text: formatearCLP(r.totalVendido) })]),
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Debía haber' }), el('span', { class: 'precio', text: formatearCLP(r.efectivoEsperado) })]),
        el('div', { class: 'linea-calculo' }, [el('span', { text: 'Se contó' }), el('span', { class: 'precio', text: formatearCLP(t.countedCash) })]),
        el('div', { class: 'linea-calculo linea-total' }, [
          el('span', { text: 'Diferencia' }),
          el('span', { class: 'precio ' + (cuadra ? 'dif-ok' : 'dif-alerta'), text: (dif > 0 ? '+' : '') + formatearCLP(dif) }),
        ]),
        el('p', { class: 'ayuda', text: 'El detalle queda guardado y se puede consultar desde la lista de eventos.' }),
      ]),

      el('button', {
        class: 'btn btn-primary', text: 'Volver a eventos',
        onclick: () => { estado.resultado = null; estado.conteoMonto = ''; alCerrar?.(); },
      }),
    ];
  }

  refrescar();

  return { refrescar };
}
