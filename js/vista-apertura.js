/* ============================================================
   VISTA-APERTURA.JS — Fase 1b: montar el evento
   ------------------------------------------------------------
   Antes de vender hay que dejar declarado cuánto dinero hay en la caja,
   qué comisión cobra el posnet y cuánto stock hay de cada cosa.

   Las dos cifras van juntas en la misma fila a propósito: son las únicas
   que se deciden al montar, y separarlas hacía que una se sintiera una
   decisión y la otra un trámite. La comisión llega precargada con la
   última que se usó, porque la tasa es la misma durante meses.

   El conteo del stock NO es un formulario aparte: es el inventario
   de siempre, editable. Las cantidades vienen del cierre del evento
   anterior, así que montar es revisar y corregir, no cargar todo de
   nuevo. Por eso arriba va una advertencia: si nadie las mira, se
   arrastra un número viejo y el cierre va a acusar una diferencia
   que en realidad nació acá.

   Al confirmar, turnos.abrirTurno fotografía el stock tal como quedó.
   Esa foto es el punto de partida contra el que se compara al cerrar.

   Por eso el botón no abre de una: muestra primero QUÉ se está por
   congelar —cuánto dinero y cuántas unidades—. No es un "¿estás
   seguro?", que se contesta sin leer: es el único momento en que las
   dos cifras aparecen juntas, y el total de unidades es justamente el
   que nadie mira y el que después reaparece como descuadre.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import * as catalogo from './catalogo.js';
import * as ajustes from './ajustes.js';
import { montarVistaProductos } from './vista-productos.js';

export function montarVistaApertura(contenedor, { alAbrir, alCancelar } = {}) {
  // 'abriendo': sin esta guarda, un doble click abría DOS eventos. El
  // segundo quedaba abierto y sin ventas, y el primero desaparecía de la
  // vista (turnoAbierto() devuelve el que encuentre primero).
  const estado = {
    monto: '', titulo: '', error: null, abriendo: false,
    /* null = todavía no se precargó la última comisión usada. Vacío ('')
       sería un valor escrito por alguien, y precargar encima lo pisaría. */
    comision: null,
    /* Lo que se está por congelar, ya calculado: { monto, comision,
       unidades }. null = todavía no se pidió confirmación. */
    confirmando: null,
  };

  /* La pantalla se divide en dos zonas con vida propia: la cabecera se
     repinta con el estado, y el inventario se monta UNA vez y se maneja
     solo. Si repintáramos todo, cada tecleo en el inventario perdería el
     foco. */
  const cabecera = el('div', {});
  const zonaInventario = el('div', {});
  const pie = el('div', {});
  contenedor.replaceChildren(cabecera, zonaInventario, pie);

  /* Con casillas de "Visible": montar la caja es decidir cuánto dinero
     hay, cuánto stock hay y QUÉ SE LLEVA. Las tres cosas se contestan en
     esta pantalla y en el mismo repaso del catálogo, que es el momento
     en que uno tiene la mesa en la cabeza. */
  const inventario = montarVistaProductos(zonaInventario, { conVisibilidad: true });

  let hayVariantes = false;

  async function refrescar() {
    /* El nombre llega propuesto y editable. Solo se rellena si está vacío,
       para no pisar lo que alguien haya escrito antes de irse a revisar el
       inventario y volver. */
    if (!estado.titulo) estado.titulo = turnos.tituloPorFecha();

    /* Mismo criterio para la comisión: se precarga una sola vez, la
       primera, para no pisar lo que alguien haya escrito antes de irse a
       revisar el inventario y volver. */
    if (estado.comision === null) {
      estado.comision = String(await ajustes.leerUltimaComision());
    }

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

    /* type=number con step 0.01: las tasas se publican con dos decimales
       (2,95%). La coma también se acepta —normalizarComision la traduce—,
       aunque este control ya la filtra en la mayoría de los teclados. */
    const inputComision = el('input', {
      id: 'apertura-comision', type: 'number', class: 'input input-num',
      min: 0, max: 100, step: '0.01', inputmode: 'decimal',
      value: estado.comision ?? '', placeholder: '0',
    });
    inputComision.addEventListener('input', () => { estado.comision = inputComision.value; });

    cabecera.replaceChildren(...[
      el('div', { class: 'seccion-encabezado' }, [
        el('button', { class: 'enlace-volver', text: '‹ Volver a eventos', onclick: () => alCancelar?.() }),
        el('h2', { text: 'Abrir un evento' }),
      ]),

      /* Los dos datos de la apertura, en una fila y en una sola tarjeta.
         ------------------------------------------------------------
         Eran dos tarjetas de ancho completo con un campo cada una, y no
         se parecían en nada: la del nombre con el input estirado de lado
         a lado, la del monto con una casilla de 7rem perdida a la
         izquierda de un recuadro vacío. Juntas, el nombre se come el
         sobrante y el monto se queda angosto, que es lo que cada uno
         necesita; y las etiquetas cargan lo que decían los títulos, así
         que se van de paso dos renglones de explicación. */
      el('div', { class: 'tarjeta bloque' }, [
        el('div', { class: 'form-fila' }, [
          el('div', { class: 'campo campo-crece' }, [
            el('label', { for: 'apertura-titulo', text: 'Nombre del evento' }),
            inputTitulo,
          ]),
          el('div', { class: 'campo' }, [
            el('label', { for: 'apertura-monto', text: 'Efectivo en la caja' }),
            input,
          ]),
          el('div', { class: 'campo' }, [
            el('label', { for: 'apertura-comision', text: 'Comisión de tarjeta (%)' }),
            inputComision,
          ]),
        ]),
        // El aviso de que no se puede cambiar vive en la confirmación, que
        // es el momento en que importa. Acá era el mismo texto dos veces.
      ]),

      // La advertencia del stock heredado.
      el('div', { class: 'aviso-atencion' }, [
        el('strong', { text: 'Revisa el stock antes de abrir.' }),
        el('span', { text: ' Estas cantidades vienen del cierre anterior.' }),
      ]),

    ].filter(Boolean));

    /* El error va con el botón, al pie, y no arriba con el campo: la
       pantalla mide varias veces el alto de la ventana (el inventario va
       en el medio), así que un aviso en la cabecera aparecería fuera de
       la vista de quien acaba de apretar Abrir. */
    pie.replaceChildren(...[
      estado.error ? el('p', { class: 'aviso-error', role: 'alert', text: estado.error }) : null,
      el('div', { class: 'apertura-pie' }, estado.confirmando ? confirmacion() : [
        hayVariantes
          ? null
          : el('p', { class: 'ayuda', text: 'Todavía no hay productos cargados. Puedes abrir igual y cargarlos durante el evento.' }),
        el('button', {
          class: 'btn btn-primary btn-abrir-evento',
          text: 'Abrir evento y empezar a vender',
          onclick: pedirConfirmacion,
        }),
      ].filter(Boolean)),
    ].filter(Boolean));
  }

  /* El resumen de lo que se congela. Las unidades se recuentan ACÁ y no
     al cargar la pantalla: el inventario de abajo es editable, así que el
     número que se muestra tiene que ser el de después de corregirlo. */
  async function pedirConfirmacion() {
    const monto = estado.monto === '' ? 0 : Number(estado.monto);
    if (!Number.isFinite(monto) || monto < 0) {
      estado.error = 'El efectivo inicial debe ser un número mayor o igual a 0.';
      pintar();
      return;
    }

    /* La comisión se valida con la misma función que la escribe en el
       evento (ajustes.normalizarComision), no con una regla propia: dos
       copias de la misma validación terminan discrepando. Vacío vale 0 —
       "no hay comisión" es una respuesta legítima y frecuente. */
    let comision;
    try {
      comision = ajustes.normalizarComision(estado.comision === '' ? 0 : estado.comision);
    } catch (err) {
      estado.error = err.message;
      pintar();
      return;
    }

    /* Las unidades son las que SE LLEVAN, no las del catálogo entero:
       es el número contra el que se va a cuadrar al cerrar, así que
       contar lo que se queda en casa lo volvería inservible. */
    const ocultos = inventario.ocultos();
    const arbol = catalogo.soloVisibles(await catalogo.arbol(), {
      hiddenBands: ocultos.bandas,
      hiddenProducts: ocultos.productos,
    });
    const planas = catalogo.aplanar(arbol);

    estado.error = null;
    estado.confirmando = {
      monto,
      comision,
      ocultos,
      fuera: ocultos.bandas.length + ocultos.productos.length,
      unidades: planas.reduce((suma, v) => suma + v.stock, 0),
      // El mismo nombre que va a quedar guardado, incluido el propuesto por
      // fecha si el campo quedó vacío (ver turnos.abrirTurno).
      nombre: estado.titulo.trim() || turnos.tituloPorFecha(),
    };
    pintar();
  }

  function confirmacion() {
    const { monto, comision, unidades, nombre, ocultos, fuera } = estado.confirmando;

    return [
      el('div', { class: 'tarjeta bloque apertura-confirmar' }, [
        el('p', { class: 'apertura-confirmar-linea' }, [
          // Las comillas angulares separan el nombre de la frase: sin
          // ellas, "Abres Evento del 14 de agosto con…" se lee corrido.
          el('span', { text: 'Abres ' }),
          el('strong', { text: `«${nombre}»` }),
          el('span', { text: ' con ' }),
          el('strong', { class: 'precio', text: formatearCLP(monto) }),
          el('span', { text: ' de efectivo inicial y ' }),
          el('strong', { text: `${unidades} unidad${unidades === 1 ? '' : 'es'}` }),
          el('span', { text: ' en inventario.' }),
        ]),
        /* La comisión va en su propia línea y no como una tercera oración
           de la de arriba: esa frase ya carga dos cifras y agregar una
           tercera la vuelve un trabalenguas. */
        el('p', { class: 'apertura-confirmar-linea' }, [
          el('span', { text: 'La comisión de tarjeta queda en ' }),
          el('strong', { text: ajustes.formatearPorcentaje(comision) }),
          el('span', { text: '.' }),
        ]),
        /* Lo que se deja en casa se dice en positivo y con el número,
           porque es la mitad de la decisión que nadie revisa: si sobra
           una banda desmarcada por error, este es el último renglón
           donde se puede ver antes de que el conteo del cierre lo
           descubra. Solo aparece si hay algo fuera. */
        fuera ? el('p', { class: 'apertura-confirmar-linea' }, [
          el('span', { text: 'Quedan fuera ' }),
          el('strong', { text: listaFuera(ocultos) }),
          el('span', { text: '. Se pueden sumar después, con el evento abierto.' }),
        ]) : null,
        el('p', { class: 'ayuda', text: 'El efectivo inicial no se puede cambiar después.' }),
        el('div', { class: 'form-acciones' }, [
          el('button', { class: 'btn btn-primary', text: 'Confirmar y empezar a vender', onclick: abrir }),
          el('button', {
            class: 'btn', text: 'Revisar de nuevo',
            onclick: () => { estado.confirmando = null; pintar(); },
          }),
        ]),
      ].filter(Boolean)),
    ];
  }

  // "2 bandas y 1 producto", con los plurales que correspondan.
  function listaFuera({ bandas, productos }) {
    const partes = [];
    if (bandas.length) partes.push(`${bandas.length} banda${bandas.length === 1 ? '' : 's'}`);
    if (productos.length) partes.push(`${productos.length} producto${productos.length === 1 ? '' : 's'}`);
    return partes.join(' y ');
  }

  function abrir(evento) {
    if (estado.abriendo) return;
    estado.abriendo = true;
    if (evento?.currentTarget) evento.currentTarget.disabled = true;

    // Los dos números salen de la confirmación, que es lo ya validado y lo
    // que el usuario acaba de leer en pantalla.
    turnos.abrirTurno({
      openingFloat: estado.confirmando.monto,
      cardFeePct: estado.confirmando.comision,
      title: estado.titulo,
      hiddenBands: estado.confirmando.ocultos.bandas,
      hiddenProducts: estado.confirmando.ocultos.productos,
    })
      .then(() => {
        estado.error = null; estado.monto = ''; estado.titulo = '';
        /* La comisión vuelve a null y no a '': así la próxima apertura la
           precarga de nuevo con la última usada, que acaba de ser esta. */
        estado.comision = null;
        estado.confirmando = null;
        estado.abriendo = false;
        alAbrir?.();
      })
      // Solo se repinta al fallar: si salió bien, alAbrir() ya nos sacó de
      // esta pantalla y repintar volvería a habilitar un botón invisible.
      .catch((err) => {
        estado.error = err.message;
        estado.confirmando = null;
        estado.abriendo = false;
        pintar();
      });
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
