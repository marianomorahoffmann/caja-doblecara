/* ============================================================
   VISTA-EVENTOS.JS — Fase 1: la casa de la app, que es la CUENTA
   ------------------------------------------------------------
   Es lo primero que se ve cuando no hay ningún evento abierto, y tiene
   una sola tarea principal: abrir uno.

   Debajo, la lista de eventos. Y ahí está el cambio de la Fase 4: la
   lista ya no es la de este notebook, es la de la CUENTA (§11.3.e).

     · Se arma mezclando dos fuentes —los eventos del servidor y los del
       equipo— y lo que está en las dos se muestra una sola vez.
     · Lo que este equipo tiene y la cuenta no conoce dice **LOCAL**, y
       se carga desde su propia fila.
     · Lo que está en la cuenta y no acá se ve con lo que vendió, y se
       TRAE con un botón (ver filaSoloCuenta). Hasta que sus ventas
       bajaron, esa fila no se podía abrir: un arqueo sin una sola venta
       adentro es peor que no abrirlo. Ahora bajan de a un evento, el
       que se pide, y una vez traído es indistinguible de uno hecho acá:
       se abre, se lee y se imprime igual.

   ------------------------------------------------------------
   Y se pueden ARCHIVAR, que no es borrar
   ------------------------------------------------------------
   Lo que la Fase 4 destapó: cuando la lista era la de este notebook, un
   evento de prueba molestaba en un equipo. Desde que es la de la
   cuenta, molesta en todos y no había forma de sacarlo.

   Archivar lo saca de esta lista y lo deja en la sección plegada del
   final, con su botón de Recuperar. Es exactamente el mismo mecanismo
   que ya tienen las bandas y los productos —'active' es un campo más de
   la fila— y por eso se ve igual: nada se borra, y el §11.3.b sigue en
   pie. Sube como cualquier otra escritura, porque el evento archivado
   tiene que desaparecer también de la lista del equipo de al lado.

   La etiqueta LOCAL es PERMANENTE, no un residuo de la importación. Un
   evento hecho sin señal es LOCAL hasta que sube, y esa es la forma en
   que la app dice lo que el §1 le exige decir: que hay una deuda. Que
   además sirva para rescatar los eventos anteriores a la cuenta es un
   uso más, y ese sí se termina.

   ------------------------------------------------------------
   Y una cola trabada también se ve acá
   ------------------------------------------------------------
   El §11.3.a lo dice sin vueltas: un cambio hecho offline sube o se
   descarta bajo la autoridad del servidor, pero no puede quedarse
   pendiente para siempre — eso es una verdad paralela viviendo en un
   notebook. Hoy hay dos formas de llegar a ese callejón: una operación
   que el servidor rechaza y traba la cola, y un equipo revocado. Las
   dos terminaban en un contador que no bajaba y que nadie miraba.

   Acá se muestran, con lo que dice el servidor y —cuando se puede
   señalar cuál es— la salida: sacarla de la cola y cargar el evento
   entero por el otro carril. Ver bloqueDeCola.

   ------------------------------------------------------------
   Lo que no cambió
   ------------------------------------------------------------
   Tocar un evento propio abre su detalle: el mismo resumen y la misma
   lista de ventas que se ven durante el evento, pero sin poder tocar
   nada. Un evento cerrado es un hecho consumado.

   Con una excepción, la comisión de tarjeta: se puede corregir aunque el
   evento esté cerrado. Lo consumado es lo que se vendió y lo que se
   contó; cuánto se quedó el proveedor del posnet no cambia ninguna venta
   ni el arqueo (ver bloqueComision más abajo).

   Abrir un evento no se resuelve acá: lleva a vista-apertura.js, que es
   donde se declaran el efectivo y la comisión, y se revisa el stock.
   ============================================================ */

import { el, formatearCLP } from './ui.js';
import * as turnos from './turnos.js';
import * as informe from './informe.js';
import * as instalar from './instalar.js';
import * as ventasDom from './ventas.js';
import * as ajustes from './ajustes.js';
import * as eventosRemotos from './eventos-remotos.js';
import * as historial from './historial.js';
import * as sesion from './sesion.js';
import * as envio from './envio.js';
import * as refresco from './refresco.js';
/* 'servidor' y no 'cuenta': acá 'cuenta' nombraría dos cosas a la vez
   —la sesión de este equipo y lo que sabe el servidor— y son distintas.
   Es el mismo alias que usa vista-datos.js. */
import * as servidor from './cuenta.js';
/* Tres cosas y no siete: desde que la pantalla del evento se arma en
   piezas-evento.js, acá no se nombra ningún bloque suelto. Los tonos y
   los movimientos también se piden allá (cargarEvento), así que sus
   módulos ya no hacen falta en este archivo. */
import { cargarEvento, bloquesDeEvento, crearListaVentas } from './piezas-evento.js';

export function montarVistaEventos(contenedor, { alIrAApertura, alReabrir, alUnirse } = {}) {
  const estado = {
    viendoId: null,     // evento pasado que se está inspeccionando
    error: null,
    aviso: null,        // confirmación de un cambio (la comisión guardada)
    reabriendo: false,  // hay una reapertura en curso (guarda de re-entrada)
    guardandoComision: false,
    // Lo que se está tecleando en el campo de comisión; null = mostrar lo
    // que rige. Sobrevive a los repintados, que es lo que hace falta
    // cuando el valor se rechaza y hay que ver qué se escribió.
    comisionTexto: null,
    // El evento que se está cargando a la cuenta, por id. Es la guarda de
    // re-entrada de esa acción: una por vez, y la fila lo dice.
    subiendo: null,
    errorSubida: null,  // { id, mensaje } — se muestra en la fila que falló
    /* El evento de la cuenta que se está trayendo, por id. Es la guarda
       de re-entrada de esa acción, y es la simétrica de 'subiendo': una
       fila sube y otra baja, nunca las dos a la vez. */
    trayendo: null,
    errorTraer: null,   // { id, mensaje }
    // El archivo, plegado como en la pestaña Catálogo: una sección
    // abierta por defecto sería la lista dos veces.
    archivoAbierto: false,
    archivando: null,   // id del evento que se está archivando o recuperando
    destrabando: false,
  };

  let lista = [];
  let breves = new Map();   // id de evento -> { totalVendido, nVentas } para la lista
  // De quién es este equipo ahora. Decide qué eventos se pueden cargar.
  let selloActual = null;
  /* Los eventos que el servidor tiene de este sello. 'sin-pedir'
     mientras no se preguntó; queda en 'falla' sin señal y entonces NO se
     etiqueta nada, que es lo correcto: sin respuesta no se sabe qué
     llegó y qué no, y una etiqueta LOCAL inventada sería peor que
     ninguna. */
  let enLaCuenta = { estado: 'sin-pedir' };
  let uniendose = false;
  let errorUnirse = null;
  let sinc = envio.verEstado();
  let detalle = null;   // { turno, resumen } del evento que se inspecciona

  // La lista de ventas del detalle va en solo lectura: sin 'alAnular'.
  const listaVentas = crearListaVentas({ alCambiar: () => pintar() });

  /* El aviso de "se puede instalar" puede llegar despues de que esta
     pantalla ya se dibujó, y también desaparece al instalar. En los dos
     casos hay que repintar para que la tarjeta aparezca o se vaya. */
  instalar.alCambiar(() => pintar());

  /* El motor de envío avisa cada vez que hace una pasada, o sea cada
     quince segundos. Repintar en cada una sería tirar abajo la pantalla
     mientras alguien la lee. Solo interesan dos cosas de él, y las dos
     cambian pocas veces. */
  envio.alCambiar(() => {
    const antes = sinc;
    sinc = envio.verEstado();

    /* ACABA DE SUBIR ALGO. Es el momento exacto en que el servidor pasó
       a saber más que la última vez que se le preguntó, y de esa
       respuesta salen las etiquetas LOCAL de esta lista.

       Sin esto pasa de verdad, y es el caso más común de todos: un
       equipo que vendió sin señal arranca al día siguiente con
       internet, /api/cuenta contesta ANTES de que la cola termine de
       subir —son dos cosas en paralelo— y el evento de anoche aparece
       con su LOCAL. Dos segundos después ya subió, y la etiqueta se
       queda ahí hasta que alguien salga de la pantalla y vuelva. Una
       etiqueta LOCAL que miente le saca el significado a las que no
       mienten, que es todo lo que esta etiqueta tiene (§11.3.e).

       Se mira 'ultimaSubida' y no el contador de pendientes, aunque lo
       natural sea "pasó de faltar a no faltar". Ese contador arranca en
       CERO: esta pantalla se monta antes de que el motor haga su primera
       pasada (ver app.js), así que la transición nunca se ve desde acá y
       la guarda no disparaba nunca. La fecha de la última subida no
       tiene ese problema — arranca en null y cambia exactamente cuando
       algo llegó al otro lado.

       Cuesta una consulta por drenaje y no una cada quince segundos: las
       pasadas que no suben nada no la mueven. */
    if (sinc.ultimaSubida !== antes.ultimaSubida) {
      preguntarPorLaCuenta();
      return;
    }

    // Y si la cola está trabada, o dejó de estarlo (ver bloqueDeCola).
    if (JSON.stringify(sinc.bloqueo ?? null) !== JSON.stringify(antes.bloqueo ?? null)) pintar();
  });

  /* Y lo que hicieron los otros equipos (js/refresco.js). Esta lista lo
     necesita tanto como la caja, y por un caso concreto: alguien archiva
     un evento de prueba en un notebook y en el de al lado tiene que
     desaparecer. Sin esto los datos bajaban igual —el evento quedaba
     archivado en la base— y la pantalla seguía mostrándolo hasta que
     alguien saliera y volviera.

     Mismas tres guardas que en vista-caja.js: solo si cambió algo, solo
     si esta pantalla se está mirando, y nunca con el foco puesto en un
     campo — acá lo que se pierde es el porcentaje de comisión a medio
     tipear. */
  refresco.alCambiar(() => {
    if (refresco.verEstado().aplicadas === 0 || contenedor.hidden) return;
    const foco = document.activeElement;
    if (foco && foco.tagName === 'INPUT' && contenedor.contains(foco)) return;
    refrescar().catch((err) => console.warn('No se pudo refrescar los eventos:', err));
  });

  async function refrescar() {
    lista = await turnos.listarTurnos();
    selloActual = await sesion.selloId();
    sinc = envio.verEstado();

    /* El total de cada evento para mostrarlo en su fila. Es una consulta
       liviana por evento (solo las cabeceras de venta, no los ítems), y van
       en paralelo. Sin esto la lista era solo fecha y título: no se veía de
       un vistazo qué evento movió dinero y cuál casi nada. */
    breves = new Map(await Promise.all(
      lista.map(async (t) => [t.id, await turnos.resumenBreve(t.id)]),
    ));

    if (estado.viendoId) {
      // La misma carga que usa la pantalla de Ventas: un evento se lee
      // igual se lo esté vendiendo o revisando (ver piezas-evento.js).
      const turno = await turnos.obtenerTurno(estado.viendoId);
      detalle = turno ? await cargarEvento(turno) : null;
      if (!detalle) estado.viendoId = null;
    } else {
      detalle = null;
    }
    pintar();

    /* Al final y sin bloquear: todo lo de arriba es local y tiene que
       estar en pantalla aunque el servidor no conteste nunca. Misma
       forma que el panel de Configuración. */
    await preguntarPorLaCuenta();
  }

  /* ¿Qué eventos tiene la cuenta?
     ------------------------------------------------------------
     Una sola pregunta, y contesta las dos que esta pantalla tiene: qué
     eventos hay del otro lado (para la lista) y si alguno está abierto
     (para la tarjeta de unirse). Antes eran dos llamadas —/api/eventos
     para lo segundo— y la de ahora es la misma que ya usaba el panel de
     Configuración; ver la cabecera de netlify/functions/cuenta.mjs sobre
     por qué no se escribió un endpoint de lista aparte.

     Se pregunta cada vez que se muestra esta pantalla, y no en un
     temporizador: acá se llega al empezar la noche o al cerrar un
     evento, que son exactamente los dos momentos en que la respuesta
     importa. Un reloj preguntando cada treinta segundos gastaría señal
     durante horas para contestar lo mismo. */
  async function preguntarPorLaCuenta() {
    enLaCuenta = { estado: 'pidiendo' };
    pintar();

    const r = await servidor.traer();
    enLaCuenta = r.ok
      ? { estado: 'ok', eventos: new Map((r.datos.eventos ?? []).map((e) => [e.id, e])) }
      : { estado: 'falla' };
    pintar();
  }

  function pintar() {
    const piezas = detalle ? vistaDetalle() : vistaLista();
    contenedor.replaceChildren(...piezas.filter(Boolean));
  }

  /* ---------- Lista de eventos + apertura ---------- */

  function vistaLista() {
    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('h2', { text: 'Eventos' }),
      ]),
      /* El aviso vivía solo en el detalle, donde lo usa la comisión.
         Ahora también hay una acción que se dispara desde la LISTA
         —traer un evento de la cuenta— y su resultado no se puede
         contar en una pantalla que no se está mirando. */
      estado.aviso ? el('p', { class: 'ayuda ayuda-ok', role: 'status', text: estado.aviso }) : null,
      bloqueDeCola(),
      llamadaInstalar(),
      llamadaUnirse(),
      llamadaApertura(),
      listaEventos(),
      bloqueArchivo(),
    ];
  }

  /* ---------- Lo archivado, y el camino de vuelta ----------
     La misma pieza que la pestaña Catálogo, con la misma forma a
     propósito: quien archivó una banda ya sabe dónde buscarla. Sin nada
     archivado no hay bloque — una sección vacía permanente es ruido en
     la pantalla que uno abre para empezar a vender. */
  function bloqueArchivo() {
    const filas = filasUnificadas().filter(archivada);
    if (filas.length === 0) return null;

    const lista = el('ul', { class: 'lista-eventos' }, filas.map(filaArchivada));
    lista.hidden = !estado.archivoAbierto;

    return el('section', { class: 'tarjeta bloque bloque-archivo' }, [
      el('h3', { class: 'form-titulo', text: 'Archivados' }),
      el('button', {
        class: 'enlace-toggle', type: 'button',
        'aria-expanded': String(estado.archivoAbierto),
        text: estado.archivoAbierto
          ? 'Ocultar lo archivado'
          : `Ver lo archivado (${filas.length})`,
        onclick: () => { estado.archivoAbierto = !estado.archivoAbierto; pintar(); },
      }),
      lista,
    ]);
  }

  /* Una fila archivada no se abre, ni siquiera si este equipo tiene sus
     ventas. No es una limitación técnica: está archivado, o sea que
     alguien decidió que no está en la lista. Lo que hay es el camino de
     vuelta, y después se abre como cualquiera. */
  function filaArchivada(fila) {
    const { turno, remoto } = fila;
    const cuando = turno?.openedAt ?? remoto?.abiertoEn ?? null;
    const d = cuando ? new Date(cuando) : null;
    const titulo = turno ? turnos.tituloDe(turno) : (remoto?.titulo || 'Evento sin título');
    const monto = turno
      ? (breves.get(turno.id)?.totalVendido ?? 0)
      : (remoto?.vendido ?? 0);

    const id = turno?.id ?? remoto.id;
    const enCurso = estado.archivando === id;

    return el('li', { class: 'evento-item' }, [
      el('div', { class: 'evento-abrir evento-remoto' }, [
        d ? bloqueFecha(d) : el('span', { class: 'evento-fecha evento-fecha-vacia', text: '—' }),
        el('span', { class: 'evento-datos' }, [
          el('span', { class: 'evento-cabeza' }, [
            el('span', { class: 'evento-titulo', text: titulo }),
          ]),
        ]),
        el('span', { class: 'evento-monto', text: formatearCLP(monto) }),
        el('button', {
          class: 'btn btn-sm',
          text: enCurso ? '…' : 'Recuperar',
          disabled: estado.archivando != null ? true : null,
          onclick: () => archivar(fila, true),
        }),
      ]),
    ]);
  }

  /* Archivar y recuperar son la misma acción con el booleano al revés, y
     por eso una sola función: dos serían dos guardas de re-entrada, dos
     manejos de error y dos lugares donde arreglar lo mismo.

     Se confirma al archivar y no al recuperar. Recuperar deshace;
     archivar es lo que hace desaparecer algo de la pantalla de TODOS los
     equipos, y eso hay que leerlo antes de apretar — aunque no se pierda
     nada. */
  async function archivar(fila, activo) {
    if (estado.archivando) return;

    const { turno, remoto } = fila;
    const id = turno?.id ?? remoto?.id;
    if (!id) return;

    if (!activo && !window.confirm(
      `Vas a archivar «${turno ? turnos.tituloDe(turno) : (remoto?.titulo || 'este evento')}».

Sale de la lista en TODOS los equipos del sello y queda abajo, en Archivados, con su botón de Recuperar. No se borra nada: sus ventas y su bitácora siguen enteras.

¿Continuás?`
    )) return;

    estado.archivando = id;
    estado.error = null;
    estado.aviso = null;
    pintar();

    try {
      /* Si el evento NO está en este equipo —una fila que solo existe en
         la cuenta— hay que traerlo antes de poder archivarlo: lo que se
         archiva es un Shift, y acá no hay ninguno. Es un rodeo y no un
         truco: el evento queda guardado, que es lo que uno quiere de algo
         que va a poder recuperar. */
      if (!turno) {
        const bajado = await eventosRemotos.traerEvento(id);
        if (!bajado.ok) throw new Error(bajado.mensaje);
      }
      await turnos.archivarTurno(id, activo);
      estado.aviso = activo
        ? 'El evento vuelve a la lista.'
        : 'Archivado. Está abajo de todo, en Archivados.';
    } catch (err) {
      estado.error = err.message;
    } finally {
      estado.archivando = null;
      await refrescar();
    }
  }

  /* ------------------------------------------------------------
     Lo que no puede subir (§11.3.a)
     ------------------------------------------------------------
     Va arriba de todo porque es lo único de esta pantalla que no se
     arregla solo. El resto —"faltan tres por subir"— es el estado normal
     de un evento sin señal y sube en cuanto haya; esto no.

     Dos clases, y la diferencia es si hay algo que apretar:

       rechazo  el servidor no acepta una operación de este equipo. La
                cola no avanza porque suben en orden, así que detrás de
                esa se queda todo. Se puede sacar.
       sesion   el equipo fue dado de baja, o su token dejó de valer. No
                hay nada que hacer desde acá: el token lo emite el
                servidor. Se dice y punto.
     ------------------------------------------------------------ */
  function bloqueDeCola() {
    const b = sinc.bloqueo;
    if (!b) return null;

    if (b.clase === 'sesion') {
      return el('div', { class: 'tarjeta bloque bloque-deuda' }, [
        el('p', { class: 'anulacion-titulo', text: 'Este equipo no puede subir nada' }),
        el('p', { class: 'ayuda', text: b.mensaje }),
        el('p', { class: 'ayuda', text: `Hay ${sinc.pendientes} operación(es) esperando. Nada se pierde: siguen guardadas acá.` }),
      ]);
    }

    const op = b.operacion;
    const detras = Math.max(sinc.pendientes - 1, 0);

    return el('div', { class: 'tarjeta bloque bloque-deuda' }, [
      el('p', { class: 'anulacion-titulo', text: 'La cola está trabada' }),
      el('p', { class: 'ayuda', text: `El servidor rechazó algo que mandó este equipo: ${b.mensaje}` }),

      /* La consecuencia solo se nombra cuando existe. Con una sola
         operación en la bandeja, "detrás se quedaron las otras 0" es una
         frase que hay que leer entera para enterarse de que no dice
         nada. */
      detras > 0 ? el('p', { class: 'ayuda', text: `Las operaciones suben en orden, así que detrás de esa se quedaron ${detras === 1 ? 'la otra' : `las otras ${detras}`}.` }) : null,

      /* Sin índice no se puede señalar cuál es, y entonces tampoco
         ofrecer sacarla: descartar "la primera de la fila" sería tirar
         una operación sana por si acaso.

         La fecha va al final y sin punto: en castellano la hora la
         escribe el navegador terminada en punto («01:45 a. m.»), así que
         cerrar la frase dejaba dos seguidos. Es la misma trampa que ya
         partió en dos líneas la tarjeta de unirse. */
      op ? el('p', { class: 'ayuda', text: `La trabada es un ${op.tipo} del ${new Date(op.createdAt).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` }) : null,

      op ? el('p', { class: 'ayuda', text: 'Sacarla de la cola no borra ninguna venta: lo que se pierde es el aviso, no el hecho. El evento queda LOCAL y se carga entero desde su fila, acá abajo.' }) : null,

      op ? el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn', text: estado.destrabando ? 'Sacándola…' : 'Sacarla de la cola',
          disabled: estado.destrabando ? true : null,
          onclick: () => destrabarCola(op.orden),
        }),
      ]) : null,
    ].filter(Boolean));
  }

  /* Guarda de re-entrada como toda escritura de la app. Se confirma
     porque es la única acción de la app que tira algo a la basura, y
     aunque lo que tira sea una anotación y no un dato, eso hay que
     leerlo antes de apretar. */
  async function destrabarCola(orden) {
    if (estado.destrabando) return;
    const ok = window.confirm(
      'Vas a sacar de la cola la operación que el servidor rechaza, para que puedan subir las que están detrás.\n\n'
      + 'No se borra ninguna venta: lo que se pierde es el aviso al servidor. El evento va a quedar LOCAL y se carga entero desde su fila.\n\n¿Continuás?'
    );
    if (!ok) return;

    estado.destrabando = true;
    pintar();
    await envio.destrabar(orden);
    estado.destrabando = false;
    await refrescar();
  }

  /* La invitación a instalar va en la vista inicial, arriba de todo:
     es lo que hay que hacer UNA vez, con internet, antes del evento.
     Enterarse recién en el lugar, sin señal, es tarde.

     Solo aparece si el navegador dice que se puede instalar. Cuando la
     app ya está instalada (o corriendo como PWA) no hay evento, así
     que la tarjeta no se dibuja y no queda ocupando lugar. */
  function llamadaInstalar() {
    if (!instalar.disponible()) return null;

    // El título sería el mismo texto del botón; queda solo el porqué.
    return el('div', { class: 'tarjeta bloque' }, [
      el('p', { class: 'ayuda', text: 'Hazlo ahora, con señal: en el evento puede no haber.' }),
      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary',
          text: 'Instalar la aplicación',
          onclick: () => instalar.pedir(),
        }),
      ]),
    ]);
  }

  /* El evento abierto del sello, según la lista de la cuenta. Un
     ESQUELETO no cuenta: la fila que aplicar.mjs crea cuando una venta
     llega antes que su apertura tiene 'cerradoEn' en null igual que un
     evento vivo, y se distingue por 'abiertoEn'. Es la misma regla que
     aplica /api/eventos del otro lado. */
  function abiertoEnElSello() {
    if (enLaCuenta.estado !== 'ok') return null;
    for (const e of enLaCuenta.eventos.values()) {
      if (e.cerradoEn == null && e.abiertoEn != null) return e;
    }
    return null;
  }

  /* Abrir un evento no es apretar un botón y listo: hay que declarar el
     efectivo y revisar el stock. Por eso lleva a su propia pantalla, en
     vez de resolverse con un campo suelto acá. */
  /* ------------------------------------------------------------
     Unirse al evento que el sello ya tiene abierto (Fase 3c)
     ------------------------------------------------------------
     Va ARRIBA de "Abrir un evento" y no debajo, porque cuando aparece
     es la acción correcta y la de abajo es el error que viene a evitar:
     un segundo equipo que abre su propio evento parte la tocata en dos
     arqueos que no cuadran ninguno.

     Solo aparece si el evento del servidor no está en la lista de acá.
     Si ya está —porque este equipo lo abrió, o porque se unió antes y
     lo cerró— no hay nada que ofrecer. */
  function llamadaUnirse() {
    const remoto = abiertoEnElSello();
    if (!remoto) return null;
    if (lista.some((t) => t.id === remoto.id)) return null;

    const desde = new Date(remoto.abiertoEn);

    return el('div', { class: 'tarjeta bloque' }, [
      el('p', { class: 'anulacion-titulo', text: 'El sello tiene un evento abierto' }),
      /* Dos líneas y no una: la hora la escribe el navegador y en
         castellano termina en punto («04:11 a. m.»), así que cualquier
         frase pegada atrás quedaba con dos puntos seguidos. */
      el('p', { class: 'ayuda', text: `«${remoto.titulo ?? 'sin título'}» · desde las `
        + desde.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) }),
      el('p', { class: 'ayuda', text: 'Unirse trae también el catálogo.' }),

      errorUnirse ? el('p', { class: 'aviso-error', role: 'alert', text: errorUnirse }) : null,

      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn btn-primary',
          text: uniendose ? 'Uniéndose…' : 'Unirse al evento',
          disabled: uniendose,
          onclick: unirseAlEvento,
        }),
      ]),
    ].filter(Boolean));
  }

  async function unirseAlEvento() {
    // Guarda de re-entrada, como toda acción asincrónica de esta app.
    if (uniendose) return;
    uniendose = true;
    errorUnirse = null;
    pintar();

    const r = await eventosRemotos.unirse();

    uniendose = false;
    errorUnirse = r.ok ? null : r.mensaje;
    pintar();

    /* Y a vender. No hace falta refrescar esta pantalla: el evento pasa
       a ser el abierto de este equipo, así que lo que corresponde es la
       caja — igual que después de abrir uno. */
    if (r.ok) alUnirse?.();
  }

  function llamadaApertura() {
    /* El botón suelto, sin tarjeta alrededor. Cuando la tarjeta explicaba
       algo, envolverlo tenía sentido; vaciada de texto quedaba un recuadro
       grande con un botón chico arriba a la izquierda y mucho aire al
       lado, que se lee como algo a medio cargar. Es la acción principal de
       la pantalla: que ocupe el ancho y se note. */
    return el('button', {
      class: 'btn btn-primary btn-abrir-evento',
      text: 'Abrir un evento',
      onclick: () => alIrAApertura?.(),
    });
  }

  /* ------------------------------------------------------------
     La lista, mezclada
     ------------------------------------------------------------
     Una fila por evento, venga de donde venga, y lo que está en los dos
     lados aparece una sola vez (§11.3.e). Cada fila es
     { id, turno, remoto }, con uno de los dos en null cuando solo está
     de un lado.

     El orden es cronológico y sale del lado que exista. Un esqueleto del
     servidor —ventas que llegaron antes que la apertura de su evento—
     no tiene fecha, y cae al final: es un estado transitorio que se
     arregla cuando llegue la apertura, y ponerlo arriba de todo por no
     tener con qué ordenarlo sería darle una importancia que no tiene.
     ------------------------------------------------------------ */
  function filasUnificadas() {
    const remotos = enLaCuenta.estado === 'ok' ? enLaCuenta.eventos : null;
    const filas = lista.map((t) => ({ id: t.id, turno: t, remoto: remotos?.get(t.id) ?? null }));

    if (remotos) {
      const locales = new Set(lista.map((t) => t.id));
      for (const e of remotos.values()) {
        if (!locales.has(e.id)) filas.push({ id: e.id, turno: null, remoto: e });
      }
    }

    const cuando = (f) => f.turno?.openedAt ?? f.remoto?.abiertoEn ?? '';
    return filas.sort((a, b) => cuando(b).localeCompare(cuando(a)));
  }

  /* ¿Esta fila está archivada?
     ------------------------------------------------------------
     Manda lo LOCAL cuando este equipo tiene el evento, y no el servidor.
     Es la única cosa de esta pantalla donde la réplica gana, y tiene un
     motivo chico y concreto: entre que alguien aprieta Recuperar y que
     el servidor se entera pasan unos segundos, y durante esos segundos
     el evento tiene que estar donde la persona acaba de ponerlo. Los dos
     lados convergen solos —la operación sube y baja como cualquier
     otra— así que la diferencia dura lo que dura una pasada. */
  const archivada = ({ turno, remoto }) =>
    (turno ? !turnos.estaActivo(turno) : remoto?.activo === false);

  /* "Historial" y no "Eventos anteriores": el encabezado de la pantalla ya
     dice Eventos, y además acá puede aparecer uno todavía abierto —raro,
     pero la lista no lo excluye—, con lo cual "anteriores" mentiría. */
  function listaEventos() {
    const todas = filasUnificadas();
    const filas = todas.filter((f) => !archivada(f));

    if (filas.length === 0) {
      /* "Todavía no hay eventos" es mentira cuando lo que pasa es que
         están todos archivados, y la sección de abajo lo desmiente en el
         mismo golpe de vista. */
      const guardados = todas.length - filas.length;
      return el('p', { class: 'vacio', text: guardados > 0
        ? `No hay eventos en la lista. ${guardados === 1 ? 'Hay uno archivado' : `Hay ${guardados} archivados`} más abajo.`
        : 'Todavía no hay eventos. Abre el primero acá arriba.' });
    }

    const sinCuenta = enLaCuenta.estado === 'falla';

    return el('div', { class: 'tarjeta bloque' }, [
      el('div', { class: 'bloque-cabecera' }, [
        el('h3', { class: 'form-titulo', text: 'Historial' }),
        el('span', { class: 'chip', text: `${filas.length} evento${filas.length === 1 ? '' : 's'}` }),
      ]),
      /* Sin respuesta del servidor no se etiqueta nada, y hay que
         decirlo: una lista sin ningún LOCAL se lee como "está todo
         arriba", que es justo lo que no se sabe. */
      sinCuenta ? el('p', { class: 'ayuda', text: 'Sin conexión con la cuenta: esta lista es solo la de este equipo.' }) : null,
      el('ul', { class: 'lista-eventos' }, filas.map(filaUnificada)),
    ].filter(Boolean));
  }

  /* La fecha como bloque a la izquierda de cada fila.
     ------------------------------------------------------------
     Es la columna que ordena la lista, y puesta al principio de cada fila
     deja recorrer la cronología de un vistazo, sin leer una palabra —que
     es como se busca un evento: por cuándo fue—. Antes iba disuelta en la
     línea gris de abajo, entre la hora y el número de ventas.

     El año solo aparece cuando NO es el de hoy. Escrito en todas las filas
     es la parte que menos distingue una de otra; ausente, su presencia
     avisa que ese evento es de otra temporada. */
  function bloqueFecha(d) {
    const mes = d.toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
    const otroAnio = d.getFullYear() !== new Date().getFullYear();

    return el('span', { class: 'evento-fecha' }, [
      el('span', { class: 'evento-dia', text: String(d.getDate()).padStart(2, '0') }),
      el('span', { class: 'evento-mes', text: mes }),
      otroAnio ? el('span', { class: 'evento-anio', text: String(d.getFullYear()) }) : null,
    ].filter(Boolean));
  }

  function filaUnificada(fila) {
    return fila.turno ? filaLocal(fila) : filaSoloCuenta(fila);
  }

  /* Un evento que está en este equipo. Se abre, como siempre. Lo nuevo
     es el chip que dice si la cuenta lo conoce, y el botón para
     cargarlo cuando no. */
  function filaLocal({ turno, remoto }) {
    const d = new Date(turno.openedAt);
    const hora = d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    // Con la misma regla del dominio, que no es "no se cerró" sino "no se
    // cerró y se abrió": un esqueleto traído de la cuenta tiene las dos
    // fechas en null (ver turnos.estaAbierto).
    const abierto = turnos.estaAbierto(turno);

    const breve = breves.get(turno.id) ?? { totalVendido: 0, nVentas: 0 };
    const sub = `${abierto ? `Desde las ${hora}` : hora} · ${breve.nVentas} venta${breve.nVentas === 1 ? '' : 's'}`;

    /* El descuadre del cierre, si lo hubo. Es lo que uno viene a buscar
       cuando repasa eventos viejos, y hasta ahora había que entrar a cada
       uno para enterarse. Mismo color que en el detalle: ámbar, que acá
       quiere decir "mirá este". */
    const dif = turno.difference;
    const descuadre = !abierto && Number.isFinite(dif) && dif !== 0
      ? el('span', { class: 'dif-alerta', text: ` · caja ${dif > 0 ? '+' : ''}${formatearCLP(dif)}` })
      : null;

    /* Las tres cosas que puede ser un evento de este equipo respecto de
       la cuenta. Solo se decide cuando el servidor contestó: sin
       respuesta, 'sabido' es false y no se etiqueta nada. */
    const sabido = enLaCuenta.estado === 'ok';
    const ajeno = historial.esDeOtraCuenta(turno, selloActual);
    const local = sabido && !remoto && !ajeno;

    return el('li', { class: 'evento-item' }, [
      el('button', {
        class: 'evento-abrir',
        onclick: () => { estado.viendoId = turno.id; limpiarEdicion(); refrescar(); },
      }, [
        // span y no div: dentro de un <button> solo va contenido de texto.
        bloqueFecha(d),
        el('span', { class: 'evento-datos' }, [
          el('span', { class: 'evento-cabeza' }, [
            el('span', { class: 'evento-titulo', text: turnos.tituloDe(turno) }),
            abierto ? el('span', { class: 'chip chip-abierto', text: 'Abierto' }) : null,
            local ? el('span', { class: 'chip chip-local', text: 'LOCAL' }) : null,
            ajeno ? el('span', { class: 'chip', text: 'Otra cuenta' }) : null,
          ].filter(Boolean)),
          el('span', { class: 'fila-sub' }, [
            el('span', { text: sub }),
            descuadre,
          ].filter(Boolean)),
        ]),
        /* El total es su propia columna a la derecha, y no la última cosa
           de la primera línea: ahí quedaba a la altura del título mientras
           el chevron se centraba entre las dos líneas, y los dos elementos
           del extremo derecho se leían escalonados. */
        el('span', { class: 'evento-monto', text: formatearCLP(breve.totalVendido) }),
        el('span', { class: 'venta-chevron', 'aria-hidden': 'true', text: '›' }),
      ]),
      ajeno ? el('p', { class: 'evento-nota ayuda', text: 'Este evento es de otra cuenta: se carga desde un equipo del sello que lo hizo.' }) : null,
      /* Una sola tira de acciones por fila, siempre en el mismo lugar y
         con Archivar siempre al final. Cuando cada acción tenía su
         propio bloque, la fila cambiaba de forma según lo que se pudiera
         hacer con ella y no había dónde mirar. */
      tira([
        local ? accionCargar(turno) : null,
        botonArchivar(turno, abierto),
      ]),
    ].filter(Boolean));
  }

  /* La tira de acciones de una fila, o nada si no hay ninguna. Devolver
     null cuando está vacía es lo que evita el renglón en blanco debajo
     de un evento con el que no se puede hacer nada. */
  function tira(acciones) {
    const hay = acciones.filter(Boolean);
    return hay.length ? el('div', { class: 'evento-acciones' }, hay) : null;
  }

  /* Archivar no aparece en un evento ABIERTO, y no por prolijidad: la app
     entra a la caja por turnos.turnoAbierto(), que mira la base y no esta
     lista, así que un evento abierto y escondido seguiría siendo el
     evento en curso — la caja cobrando adentro de algo que no está en
     ninguna pantalla. El dominio también lo rechaza; acá no se muestra,
     que es mejor que un botón que siempre falla. */
  function botonArchivar(turno, abierto) {
    if (abierto) return null;
    const enCurso = estado.archivando === turno.id;
    return el('button', {
      class: 'btn btn-sm',
      text: enCurso ? 'Archivando…' : 'Archivar',
      title: 'Lo saca de la lista en todos los equipos. No borra nada: queda en Archivados.',
      disabled: estado.archivando != null ? true : null,
      onclick: () => archivar({ turno }, false),
    });
  }

  /* El botón que hace de esta pantalla la de la cuenta. Antes esto era
     un único "subir el historial" en Configuración, con su oferta y su
     "ahora no"; ahora es una acción por fila (§11.3.e), que es la única
     forma de contestar la pregunta que uno tiene delante: cuál falta. */
  function accionCargar(turno) {
    const subiendo = estado.subiendo === turno.id;
    const fallo = estado.errorSubida?.id === turno.id ? estado.errorSubida.mensaje : null;

    return el('div', { class: 'evento-nota' }, [
      fallo ? el('p', { class: 'aviso-error', role: 'alert', text: fallo }) : null,
      el('button', {
        class: 'btn btn-sm',
        text: subiendo ? 'Cargando…' : 'Cargar a la cuenta',
        title: 'Sube este evento con sus ventas y su bitácora. Se puede repetir sin duplicar nada.',
        disabled: subiendo || estado.subiendo != null ? true : null,
        onclick: () => cargarALaCuenta(turno),
      }),
    ].filter(Boolean));
  }

  /* Guarda de re-entrada, y una sola carga por vez aunque sean filas
     distintas: cada una drena la bandeja de salida antes de mandar, y
     dos drenajes simultáneos subirían el mismo lote dos veces. */
  async function cargarALaCuenta(turno) {
    if (estado.subiendo) return;
    estado.subiendo = turno.id;
    estado.errorSubida = null;
    estado.aviso = null;
    pintar();

    const r = await historial.subirEvento(turno.id);

    estado.subiendo = null;
    estado.errorSubida = r.ok ? null : { id: turno.id, mensaje: r.mensaje };
    pintar();

    /* Y se vuelve a preguntar: lo que hace desaparecer la etiqueta LOCAL
       es que la cuenta lo tenga, no que la subida haya contestado que
       sí. Son lo mismo, pero el que manda es el servidor. */
    if (r.ok) await refrescar();
  }

  /* Un evento que está en la cuenta y no en este equipo.
     ------------------------------------------------------------
     NO se abre, y esa es la respuesta al hueco que la Fase 4c dejó
     anotado: las ventas de un evento cerrado no bajan. Abrirlo mostraría
     un detalle vacío —un arqueo sin una sola venta adentro— que es peor
     que no abrirlo. Lo que sí se puede decir es lo que el servidor
     sabe: cuándo fue, cuántas ventas y cuánto, que es exactamente lo
     que uno viene a mirar de un evento que hizo otro equipo.

     Sin chevron y sin hover: no es un botón, y no puede parecerlo. */
  function filaSoloCuenta({ remoto }) {
    const d = remoto.abiertoEn ? new Date(remoto.abiertoEn) : null;
    const abierto = remoto.cerradoEn == null && remoto.abiertoEn != null;
    const hora = d ? d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : null;

    const sub = [
      hora ? (abierto ? `Desde las ${hora}` : hora) : 'Sin registrar la apertura',
      `${remoto.ventas} venta${remoto.ventas === 1 ? '' : 's'}`,
    ].join(' · ');

    return el('li', { class: 'evento-item' }, [
      el('div', { class: 'evento-abrir evento-remoto' }, [
        d ? bloqueFecha(d) : el('span', { class: 'evento-fecha evento-fecha-vacia', text: '—' }),
        el('span', { class: 'evento-datos' }, [
          el('span', { class: 'evento-cabeza' }, [
            el('span', { class: 'evento-titulo', text: remoto.titulo || 'Evento sin título' }),
            abierto ? el('span', { class: 'chip chip-abierto', text: 'Abierto' }) : null,
            el('span', { class: 'chip', text: 'En la cuenta' }),
          ].filter(Boolean)),
          el('span', { class: 'fila-sub', text: sub }),
        ]),
        el('span', { class: 'evento-monto', text: formatearCLP(remoto.vendido) }),
        /* El chevron va igual, invisible. No hay a dónde entrar, pero la
           columna de montos tiene que caer donde cae en las otras filas:
           un peso corrido siete pixeles arruina lo único que esta lista
           deja hacer de un vistazo, que es comparar dos eventos. */
        el('span', { class: 'venta-chevron chevron-hueco', 'aria-hidden': 'true', text: '›' }),
      ]),
      accionTraer(remoto),
    ]);
  }

  /* Traer a este equipo un evento que hizo otro notebook.
     ------------------------------------------------------------
     La fila de al lado dice qué falta y este botón lo resuelve, así que
     el texto explica QUÉ pasa al apretarlo y no qué pasa si no se
     aprieta — la ausencia del detalle ya se ve sola: no hay chevron.

     Es la única acción de esta pantalla que baja datos, y no cuesta
     advertencias: no pisa nada de acá (este equipo no tiene ese evento),
     no mueve stock y se puede repetir. */
  function accionTraer(remoto) {
    const trayendo = estado.trayendo === remoto.id;
    const fallo = estado.errorTraer?.id === remoto.id ? estado.errorTraer.mensaje : null;
    const abierto = remoto.cerradoEn == null && remoto.abiertoEn != null;

    return el('div', { class: 'evento-nota' }, [
      el('p', { class: 'ayuda', text: 'Este equipo no tiene sus ventas: se ve el resumen de la cuenta, no el detalle.' }),
      fallo ? el('p', { class: 'aviso-error', role: 'alert', text: fallo }) : null,
      el('div', { class: 'evento-acciones' }, [
        el('button', {
          class: 'btn btn-sm',
          text: trayendo ? 'Trayendo…' : 'Traer a este equipo',
          title: 'Baja este evento con sus ventas y su bitácora, para poder abrirlo e imprimir su informe.',
          disabled: trayendo || estado.trayendo != null ? true : null,
          onclick: () => traerDeLaCuenta(remoto),
        }),
        /* Archivar uno que ni siquiera está acá es el caso que más se va
           a usar: los eventos de prueba que subió otro equipo. */
        abierto ? null : el('button', {
          class: 'btn btn-sm',
          text: estado.archivando === remoto.id ? 'Archivando…' : 'Archivar',
          title: 'Lo saca de la lista en todos los equipos. No borra nada: queda en Archivados.',
          disabled: estado.archivando != null ? true : null,
          onclick: () => archivar({ remoto }, false),
        }),
      ].filter(Boolean)),
    ].filter(Boolean));
  }

  /* Guarda de re-entrada, como toda acción asincrónica de esta app. Sin
     confirmación: no hay nada que perder —acá no está ese evento— y lo
     único que pasa es que la lista deja de tener un hueco. */
  async function traerDeLaCuenta(remoto) {
    if (estado.trayendo) return;
    estado.trayendo = remoto.id;
    estado.errorTraer = null;
    estado.aviso = null;
    pintar();

    const r = await eventosRemotos.traerEvento(remoto.id);

    estado.trayendo = null;
    estado.errorTraer = r.ok ? null : { id: remoto.id, mensaje: r.mensaje };
    if (r.ok) {
      estado.aviso = `Se trajo «${turnos.tituloDe(r.turno)}» con ${r.ventas} venta${r.ventas === 1 ? '' : 's'}. Ya se puede abrir.`;
    }
    pintar();

    // Y se recarga: la fila deja de ser "En la cuenta" y pasa a ser una
    // fila normal, con su chevron y su informe.
    if (r.ok) await refrescar();
  }

  function imprimirInforme(turno) {
    informe.abrirInformeDeEvento(turno)
      .catch((err) => { estado.error = err.message; pintar(); });
  }

  /* Reabrir descarta el arqueo del cierre, así que se confirma primero: no
     es un click que uno quiera acertar de casualidad. La guarda de
     re-entrada evita que un doble click dispare dos reaperturas. */
  function reabrir(turno) {
    if (estado.reabriendo) return;
    const ok = window.confirm(
      'Vas a reabrir este evento para seguir vendiendo. Se descarta el conteo del cierre (efectivo e inventario): se vuelve a contar al cerrar de nuevo. ¿Continuás?'
    );
    if (!ok) return;

    estado.reabriendo = true;
    turnos.reabrirTurno(turno.id)
      .then(() => { estado.reabriendo = false; estado.viendoId = null; alReabrir?.(); })
      .catch((err) => { estado.reabriendo = false; estado.error = err.message; pintar(); });
  }

  /* Al entrar o salir de un detalle se descartan los mensajes y lo que
     hubiera a medio escribir: son de ese evento, no del siguiente. */
  function limpiarEdicion() {
    estado.error = null;
    estado.aviso = null;
    estado.comisionTexto = null;
    estado.errorSubida = null;
  }

  /* ---------- Detalle de un evento (casi todo, solo lectura) ---------- */

  function vistaDetalle() {
    const { turno, resumen } = detalle;
    const fecha = new Date(turno.openedAt).toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });

    return [
      el('div', { class: 'seccion-encabezado' }, [
        el('button', {
          class: 'enlace-volver', text: '‹ Volver a eventos',
          onclick: () => { estado.viendoId = null; limpiarEdicion(); refrescar(); },
        }),
        el('div', { class: 'detalle-titulo' }, [
          el('h2', { text: turnos.tituloDe(turno) }),
          turno.closedAt ? null : el('span', { class: 'chip chip-abierto', text: 'Abierto' }),
        ].filter(Boolean)),
        el('p', { class: 'fila-sub', text: fecha }),
        el('div', { class: 'form-acciones' }, [
          el('button', {
            class: 'btn btn-primary', text: 'Informe (PDF)',
            title: 'Abrir el informe para imprimir o guardar como PDF',
            onclick: () => imprimirInforme(turno),
          }),
          // Solo tiene sentido reabrir lo que está cerrado.
          turno.closedAt ? el('button', {
            class: 'btn', text: 'Reabrir evento',
            title: 'Volver a la caja para seguir vendiendo en este evento',
            onclick: () => reabrir(turno),
          }) : null,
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

  /* ---------- Comisión de tarjeta de este evento ----------
     El único campo editable del detalle, y una REPARACIÓN: la comisión se
     declara al abrir el evento, junto al efectivo inicial (ver
     vista-apertura.js). Esto existe para cuando el número declarado
     resulta estar mal —el proveedor cambió la tasa y la liquidación lo
     dice semanas después— y para los eventos abiertos antes de que la
     apertura la pidiera, que llegan acá sin porcentaje propio.

     Corregirlo no toca ninguna venta ni el arqueo —ese dinero nunca estuvo
     en el cajón—, solo cambia lo que el informe le descuenta a cada banda.
     Por eso se puede sobre un evento cerrado sin romper la regla de que un
     cierre es un hecho consumado: lo consumado es lo que se vendió y lo que
     se contó, no lo que terminó cobrando el banco.

     La alternativa era obligar a reabrir el evento, y reabrir descarta el
     conteo: habría que recontar la caja entera para cambiar un número que
     nunca estuvo en ella.

     Si no hubo ni un peso cobrado con tarjeta el bloque no se dibuja: no
     hay nada sobre qué aplicar un porcentaje. */
  function bloqueComision(turno, resumen) {
    const cobradoTarjeta = resumen.porMedio[ventasDom.TARJETA]?.cobrado ?? 0;
    if (cobradoTarjeta === 0) return null;

    const pct = detalle.pctComision;
    const comision = ajustes.comisionSobre(cobradoTarjeta, pct);
    /* null = evento abierto antes de que la apertura pidiera la comisión;
       se está mostrando el último porcentaje usado, a la espera de que
       alguien lo confirme. En los eventos nuevos nunca es null. */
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

      /* El control se va al borde derecho, donde están los montos que
         modifica. La etiqueta sigue pegada arriba de su casilla —que es
         como se pide un dato acá—, pero el bloque entero alineado a la
         izquierda dejaba la casilla debajo de la palabra "Comisión" y a
         media tarjeta del número que cambia. */
      el('div', { class: 'form-fila form-fila-derecha' }, [
        el('div', { class: 'campo' }, [
          el('label', { for: 'comision-evento', text: 'Porcentaje (%)' }),
          input,
        ]),
        el('div', { class: 'campo campo-boton' }, [
          el('button', {
            class: 'btn btn-primary',
            // "Corregir" y no "Guardar": el porcentaje ya se declaró al
            // abrir el evento, así que esto siempre está cambiando algo.
            text: 'Corregir',
            disabled: estado.guardandoComision ? true : null,
            onclick: () => guardarComision(turno, input.value),
          }),
        ]),
      ]),
    ]);
  }

  /* Guarda de re-entrada como toda escritura de la app. Después de guardar
     hay que refrescar: la comisión cambia la tabla por banda de arriba. */
  function guardarComision(turno, valor) {
    if (estado.guardandoComision) return;
    estado.guardandoComision = true;
    estado.error = null;
    estado.aviso = null;

    turnos.fijarComisionTarjeta(turno.id, valor)
      .then((actualizado) => {
        estado.guardandoComision = false;
        estado.comisionTexto = null;
        estado.aviso = `Comisión de este evento: ${ajustes.formatearPorcentaje(actualizado.cardFeePct)}. Vuelve a generar el informe para que salga con el número nuevo.`;
        return refrescar();
      })
      .catch((err) => {
        estado.guardandoComision = false;
        estado.error = err.message;
        pintar();
      });
  }

  // Los datos los pide el router al mostrar la pantalla (ver app.js).
  return { refrescar };
}
