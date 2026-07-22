/* ============================================================
   VISTA-APERTURA.JS — Fase 1b: montar el evento
   ------------------------------------------------------------
   Antes de vender hay que dejar dos cosas declaradas: cuánta plata
   hay en la caja y cuánto stock hay de cada cosa.

   El conteo del stock NO es un formulario aparte: es el inventario
   de siempre, editable. Las cantidades vienen del cierre del evento
   anterior, así que montar es revisar y corregir, no cargar todo de
   nuevo. Por eso arriba va una advertencia: si nadie las mira, se
   arrastra un número viejo y el cierre va a acusar una diferencia
   que en realidad nació acá.

   Al confirmar, turnos.abrirTurno fotografía el stock tal como quedó.
   Esa foto es el punto de partida contra el que se compara al cerrar.
   ============================================================ */

import { el } from './ui.js';
import * as turnos from './turnos.js';
import * as catalogo from './catalogo.js';
import { montarVistaProductos } from './vista-productos.js';

export function montarVistaApertura(contenedor, { alAbrir, alCancelar } = {}) {
  // 'abriendo': sin esta guarda, un doble click abría DOS eventos. El
  // segundo quedaba abierto y sin ventas, y el primero desaparecía de la
  // vista (turnoAbierto() devuelve el que encuentre primero).
  const estado = { monto: '', titulo: '', error: null, abriendo: false };

  /* La pantalla se divide en dos zonas con vida propia: la cabecera se
     repinta con el estado, y el inventario se monta UNA vez y se maneja
     solo. Si repintáramos todo, cada tecleo en el inventario perdería el
     foco. */
  const cabecera = el('div', {});
  const zonaInventario = el('div', {});
  const pie = el('div', {});
  contenedor.replaceChildren(cabecera, zonaInventario, pie);

  const inventario = montarVistaProductos(zonaInventario);

  let hayVariantes = false;

  async function refrescar() {
    hayVariantes = (await catalogo.variantesPlanas()).length > 0;
    await inventario.refrescar();
    pintar();
  }

  function pintar() {
    const input = el('input', {
      id: 'apertura-monto', type: 'number', class: 'input input-num',
      min: 0, step: 1000, value: estado.monto, placeholder: '0',
    });
    input.addEventListener('input', () => { estado.monto = input.value; });

    const inputTitulo = el('input', {
      id: 'apertura-titulo', type: 'text', class: 'input',
      maxlength: 60, autocomplete: 'off', value: estado.titulo,
      placeholder: 'Ej.: Feria de invierno',
    });
    inputTitulo.addEventListener('input', () => { estado.titulo = inputTitulo.value; });

    cabecera.replaceChildren(...[
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a eventos', onclick: () => alCancelar?.() }),
        el('h2', { text: 'Abrir un evento' }),
        el('p', { class: 'muted', text: 'Declara el efectivo con el que arrancas y revisa el stock. Con eso queda montado el punto de partida.' }),
      ]),

      el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Nombre del evento' }),
        el('div', { class: 'campo' }, [
          el('label', { for: 'apertura-titulo', text: 'Para identificarlo en la lista (opcional)' }),
          inputTitulo,
        ]),
      ]),

      el('div', { class: 'tarjeta bloque' }, [
        el('h3', { class: 'form-titulo', text: 'Efectivo en la caja' }),
        el('div', { class: 'linea-calculo' }, [
          el('label', { for: 'apertura-monto', text: 'Con cuánto arrancas' }),
          input,
        ]),
        el('p', { class: 'ayuda', text: 'Es la plata para dar vuelto. Una vez abierto el evento, ya no se puede cambiar.' }),
      ]),

      // La advertencia del stock heredado.
      el('div', { class: 'aviso-atencion' }, [
        el('strong', { text: 'Revisa el stock antes de abrir.' }),
        el('span', { text: ' Las cantidades de abajo vienen del cierre del evento anterior. Cuéntalas y corrige lo que no cuadre: es el punto de partida contra el que se va a comparar al cerrar.' }),
      ]),

      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
    ].filter(Boolean));

    pie.replaceChildren(
      el('div', { class: 'apertura-pie' }, [
        hayVariantes
          ? null
          : el('p', { class: 'ayuda', text: 'Todavía no hay productos cargados. Puedes abrir igual y cargarlos durante el evento.' }),
        el('button', {
          class: 'btn btn-primary btn-abrir-evento',
          text: 'Abrir evento y empezar a vender',
          onclick: abrir,
        }),
      ].filter(Boolean)),
    );
  }

  function abrir(evento) {
    if (estado.abriendo) return;
    estado.abriendo = true;
    if (evento?.currentTarget) evento.currentTarget.disabled = true;

    turnos.abrirTurno({ openingFloat: estado.monto === '' ? 0 : estado.monto, title: estado.titulo })
      .then(() => {
        estado.error = null; estado.monto = ''; estado.titulo = '';
        estado.abriendo = false;
        alAbrir?.();
      })
      // Solo se repinta al fallar: si salió bien, alAbrir() ya nos sacó de
      // esta pantalla y repintar volvería a habilitar un botón invisible.
      .catch((err) => { estado.error = err.message; estado.abriendo = false; pintar(); });
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
