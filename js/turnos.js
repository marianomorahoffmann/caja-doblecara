/* ============================================================
   TURNOS.JS — Dominio: turnos (shifts)
   ------------------------------------------------------------
   Un turno agrupa las ventas de una jornada. Sirve para dos cosas:

   1. Saber qué se vendió y cuándo (el detalle fino se lee después en el
      informe del evento; acá solo se registra).
   2. Cuadrar el efectivo: se declara cuánto dinero hay al abrir, y al
      cerrar se calcula cuánto debería haber y se compara con lo
      contado.

   El cálculo del efectivo es lo único con algo de sutileza:

     esperado = inicial + cobrado en efectivo − devuelto en efectivo

   Ojo con "cobrado en efectivo": suma TODAS las ventas, incluidas las
   que después se anularon, porque ese dinero sí entró físicamente al
   cajón. Lo que salió se descuenta aparte, según con qué medio se hizo
   cada devolución. Por eso una venta cobrada en efectivo y devuelta por
   transferencia deja el dinero en la caja, y el número igual cuadra.
   ============================================================ */

import * as db from './db.js';
import * as catalogo from './catalogo.js';
import * as ajustes from './ajustes.js';
import * as operaciones from './operaciones.js';
import * as sesion from './sesion.js';
// Alias porque 'ventas' es también el nombre natural de la variable local
// con las ventas del turno, unas líneas más abajo.
import * as dominioVentas from './ventas.js';

const STORE = db.STORES.TURNOS;

/* ------------------------------------------------------------
   Apertura y cierre
   ------------------------------------------------------------ */

/* Orden en que van a aparecer las bandas en la caja: la que más unidades
   vendió en todos los eventos anteriores, primero.

   Se fotografía al ABRIR y no se recalcula durante el evento, aunque
   alguna banda despegue en las primeras ventas. La memoria muscular se
   arma en los primeros veinte minutos: si el catálogo se reordena solo,
   el dedo va a donde estaba el producto y aprieta el de otra banda. Un
   orden estable vale más que un orden óptimo.

   Se cuenta por UNIDADES y no por dinero: lo que decide qué conviene
   tener a mano es cuántas veces hay que tocar esa banda, no cuánto sale
   lo suyo. Solo las ventas vigentes; una anulada no se vendió.

   Van los ids y no los nombres: un id no cambia si la banda se renombra
   a mitad de temporada. Una banda sin historial —o creada durante el
   evento— no está en la lista y cae al final, ordenada por nombre. */
async function ordenHistoricoDeBandas() {
  const items = await db.obtenerTodos(db.STORES.ITEMS);
  const ventas = await db.obtenerTodos(db.STORES.VENTAS);
  const anuladas = new Set(ventas.filter((v) => v.voidedAt).map((v) => v.id));

  const unidades = new Map();
  for (const item of items) {
    if (!item.bandId || anuladas.has(item.saleId)) continue;
    unidades.set(item.bandId, (unidades.get(item.bandId) ?? 0) + item.quantity);
  }

  return [...unidades.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([bandId]) => bandId);
}

/* El nombre con que llega propuesto un evento nuevo: "Evento del 13 de
   agosto". Sin año, que ya está en la fecha completa de cada pantalla.

   Existe para que el título NUNCA sea nulo. Cuando era opcional, cada
   lectura tenía que preguntarse si había uno y armar la pantalla distinto
   según la respuesta: la lista mostraba la fecha como encabezado Y como
   subtítulo, que es la misma información dos veces. Un nombre propuesto y
   editable resuelve las dos cosas — el que quiera ponerle "Feria de
   invierno" lo escribe encima. */
export function tituloPorFecha(fecha = new Date()) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  return `Evento del ${d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long' })}`;
}

/* El título de un evento, siempre. Los eventos abiertos antes de este
   cambio tienen title en null, y además un respaldo viejo puede volver a
   traerlos —restaurar escribe los almacenes tal cual—, así que el valor
   por defecto se calcula al leer y no una sola vez en la base. */
export function tituloDe(turno) {
  return turno.title || tituloPorFecha(turno.openedAt);
}

/* Abre un evento: declara el efectivo inicial y la comisión de tarjeta, y
   FOTOGRAFÍA el stock.

   Las dos cifras se declaran juntas porque son las dos únicas que se
   deciden al montar la caja, antes de que exista una sola venta. Separarlas
   convertía una en decisión y a la otra en un trámite que se salteaba: la
   comisión se escribía al cerrar y se corregía semanas después, así que
   cerrar un evento dejaba una tarea pendiente que era fácil de olvidar —y
   el informe ya mandado quedaba mal sin que nadie se enterara.

   La foto (openingStock) es el punto de partida contra el que se compara
   al cerrar. No hay un formulario de conteo aparte: el stock que se
   fotografía es el que quedó cargado en el inventario, que la pantalla de
   apertura muestra para revisar y corregir antes de apretar el botón.

   Se guardan los nombres junto a cada cantidad, no solo el id: si mañana
   se borra un producto, el evento pasado tiene que seguir siendo legible.
   Es el mismo criterio de los snapshots de las ventas.

   El título es solo una etiqueta para ubicarse ("Feria de invierno"); no
   participa en ningún cálculo. Nunca queda vacío: si no se escribe uno,
   entra el nombre por fecha (ver tituloPorFecha).

   Y se declara QUÉ SE LLEVA: las bandas y los productos que quedan
   fuera de esta tocata (hiddenBands / hiddenProducts, ver
   catalogo.soloVisibles). Es una propiedad del evento y no del
   producto —las mismas poleras van a una tocata, no van a la siguiente
   y vuelven a la de después—, así que vive en el turno, al lado del
   bandOrder y del openingStock.

   Lo que queda fuera NO entra al openingStock: no se trajo, así que no
   hay nada que contar al cerrar. Esa es toda la razón por la que la
   foto se saca DESPUÉS de podar el árbol y no antes. Con las tallas en
   cero pasa lo mismo y por el mismo motivo (ver abajo). */
export async function abrirTurno({
  openingFloat = 0, title = '', cardFeePct,
  hiddenBands = [], hiddenProducts = [],
} = {}) {
  const monto = Number(openingFloat);
  if (!Number.isFinite(monto) || monto < 0) {
    throw new Error('El efectivo inicial debe ser un número mayor o igual a 0.');
  }

  /* Sin comisión declarada se usa la última que se haya usado, que es
     justamente con la que llega precargado el campo de la apertura. El
     caso existe para los eventos abiertos por código viejo, no para el
     uso normal: la pantalla siempre manda un número. */
  const pct = cardFeePct === undefined
    ? await ajustes.leerUltimaComision()
    : ajustes.normalizarComision(cardFeePct);

  /* La foto: el catálogo podado a lo que se lleva, y sin las tallas en
     CERO. Una talla en cero está fuera de juego (§11.3.c) y no se lleva
     a ningún lado, igual que un producto que se quedó en la casa: no
     entra a la foto, así que no aparece en el conteo del cierre ni en la
     hoja de inventario del informe.

     Sin este filtro, desde la Fase 4a —donde vaciar una talla deja de
     borrarla y la fila sobrevive en cero— cada producto arrastraría a
     cada evento un renglón muerto por cada talla que alguna vez tuvo,
     pidiendo que alguien lo cuente. La que sí se llevó y se agotó
     vendiendo es otra cosa y se queda: confirmar ese cero es justamente
     para lo que se cuenta. */
  const ocultos = { hiddenBands, hiddenProducts };
  const inventario = catalogo
    .aplanar(catalogo.soloVisibles(await catalogo.arbol(), ocultos))
    .filter((v) => v.stock > 0);
  const bandOrder = await ordenHistoricoDeBandas();
  const openedAt = new Date();

  const turno = {
    id: db.crearId(),
    /* De quién es este evento, estampado al nacer (§11.3.e). «Una vez
       cargados pertenecen única y exclusivamente a esa cuenta» es una
       frase con dientes recién cuando el evento sabe contestar de quién
       es: sin esto, un respaldo .json restaurado en un equipo de otro
       sello se podría subir allá, y las ventas de una tocata ajena
       entrarían a una cuenta que no las vivió (§4.22).

       Sin sesión queda en null, que es lo que tienen los eventos
       anteriores a este cambio: «no se sabe», y eso se lee como «de
       quien esté entrando ahora». Es la lectura correcta, porque son de
       la época en que este equipo no pertenecía a nadie. */
    selloId: await sesion.selloId(),
    openedAt: openedAt.toISOString(),
    closedAt: null,        // null = abierto
    title: title.trim() || tituloPorFecha(openedAt),
    openingFloat: monto,
    // El orden de las bandas en la caja, congelado acá (ver arriba).
    bandOrder,
    /* Lo que NO se lleva a esta tocata. Se guardan los ids de lo
       oculto y no de lo visible: así lo que se cree durante el evento
       nace visible (ver catalogo.soloVisibles). */
    hiddenBands: [...hiddenBands],
    hiddenProducts: [...hiddenProducts],
    countedCash: null,     // efectivo contado al cerrar
    difference: null,      // contado − esperado
    /* Comisión de tarjeta de ESTE evento, declarada recién ahí arriba.
       Se guarda desde el minuto cero y no al cerrar: la tasa es la misma
       durante meses y se sabe antes de la tocata, así que no hay nada que
       esperar. Corregirla después existe (fijarComisionTarjeta) pero es
       una reparación, no el camino normal.
       Queda en null solo en eventos abiertos antes de este cambio; ahí el
       ?? de cerrarTurno y comisionDeTurno hace de red. */
    cardFeePct: pct,
    openingStock: inventario.map((v) => ({
      variantId: v.variantId,
      bandName: v.bandName,
      productName: v.productName,
      talla: v.etiquetaTalla,
      cantidad: v.stock,
    })),
    closingStock: null,    // se llena al cerrar
  };
  /* El evento y su operación, en la misma transacción (§4.5). Sin esto el
     servidor tenía las ventas de un evento y no el evento: cada venta
     llevaba su shiftId y ese id no apuntaba a nada, así que con el
     notebook muerto se podía reconstruir qué se vendió pero no el
     arqueo. */
  await db.escribirLote([
    { store: STORE, guardar: [turno] },
    operaciones.paraLote([operaciones.deAperturaDeEvento(turno)]),
  ]);

  /* Y la comisión queda como el valor precargado del próximo evento. Va
     DESPUÉS de guardar el turno, por el mismo motivo que en
     fijarComisionTarjeta: si se perdiera el precargado se vuelve a
     escribir en la próxima apertura, pero un evento sin su porcentaje
     deja el informe mintiendo. */
  await ajustes.recordarComision(pct);
  return turno;
}

/* Todos los eventos, del más reciente al más viejo. Es lo que se lista en
   la primera pantalla para poder revisar un evento pasado.

   Un ESQUELETO —la fila que llega con 'openedAt' en null, ver
   estaAbierto()— no tiene con qué ordenarse: cae al final, con la misma
   regla que ya usa filasUnificadas() en vista-eventos.js para los
   esqueletos remotos. Sin este resguardo, un solo evento así rompía el
   sort entero y tumbaba la pantalla completa. */
export async function listarTurnos() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.sort((a, b) => (b.openedAt ?? '').localeCompare(a.openedAt ?? ''));
}

export const obtenerTurno = (id) => db.obtener(STORE, id);

/* Devuelve el turno abierto, o null si no hay ninguno.

   Ojo: esto NO abre un turno solo, y nada más en la app lo hace. Hubo una
   turnoActual() que abría uno con efectivo inicial en cero si la caja
   intentaba cobrar sin evento, para no bloquear una venta con gente
   esperando. Se eliminó: ese evento nacía roto —el efectivo inicial es
   inmutable, así que jamás iba a cuadrar— y era alcanzable con dos
   ventanas abiertas y un click. La apertura es un acto deliberado, que es
   donde se declara el efectivo y se fotografía el stock. */
export async function turnoAbierto() {
  const turnos = await db.obtenerTodos(STORE);
  return turnos.find(estaAbierto) ?? null;
}

/* Un evento está EN CURSO si no se cerró y además se abrió. La segunda
   mitad parece de más y no lo es: desde que un evento de la cuenta se
   puede traer a este equipo (eventos-remotos.traerEvento), lo que baja
   puede ser un ESQUELETO — la fila que el servidor crea cuando una venta
   llega antes que la apertura de su evento, con todo en null, incluido
   'cerrado_en'.

   Sin este filtro, traerse un esqueleto convertiría a la app en una caja
   vendiendo adentro de un evento que nunca se abrió: sin efectivo
   inicial, sin foto del stock y sin arqueo posible. Es exactamente el
   filtro que /api/eventos aplica del otro lado ('abierto_en is not
   null'), y por la misma razón. */
export const estaAbierto = (turno) =>
  Boolean(turno) && turno.closedAt == null && turno.openedAt != null;

/* Cierra el evento: guarda el efectivo contado y el conteo del inventario,
   con sus diferencias.

   Sobre el stock esperado: no hace falta calcularlo sumando ventas y
   devoluciones. El stock de cada variante YA se descuenta al vender y se
   devuelve al anular, así que lo que hay guardado en este momento ES lo
   esperado. Contra eso se compara lo contado.

   Después de cerrar, el stock de cada variante queda en lo CONTADO, no en
   lo esperado: lo que hay en la caja es lo que hay, y ese es el punto de
   partida real del próximo evento. Y ese ajuste SUBE, como delta (ver
   abajo): si se quedara acá, el servidor seguiría creyendo en lo
   esperado para siempre.

   conteoFinal: [{ variantId, contado }]. */
export async function cerrarTurno(id, { countedCash, conteoFinal = [] }) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (turno.closedAt) throw new Error('El evento ya está cerrado.');

  const contado = Number(countedCash);
  if (!Number.isFinite(contado) || contado < 0) {
    throw new Error('El efectivo contado debe ser un número mayor o igual a 0.');
  }

  const resumen = await resumenTurno(turno);

  // --- Reconciliación del inventario ---
  const inventario = await catalogo.variantesPlanas();
  const porId = new Map(inventario.map((v) => [v.variantId, v]));

  const closingStock = [];
  const variantesActualizadas = [];

  for (const linea of conteoFinal) {
    const info = porId.get(linea.variantId);
    if (!info) continue;   // la variante se borró mientras tanto

    const unidades = Number(linea.contado);
    if (!Number.isInteger(unidades) || unidades < 0) {
      throw new Error(`La cantidad contada de ${info.productName} (${info.etiquetaTalla}) debe ser un número entero mayor o igual a 0.`);
    }

    closingStock.push({
      variantId: info.variantId,
      bandName: info.bandName,
      productName: info.productName,
      talla: info.etiquetaTalla,
      esperado: info.stock,
      contado: unidades,
      diferencia: unidades - info.stock,
    });

    // El stock real pasa a ser el contado.
    const variante = await db.obtener(db.STORES.VARIANTES, info.variantId);
    if (variante) variantesActualizadas.push({ ...variante, stock: unidades });
  }

  const comisionTarjeta = await ajustes.leerUltimaComision();

  const cerrado = {
    ...turno,
    closedAt: new Date().toISOString(),
    countedCash: contado,
    difference: contado - resumen.efectivoEsperado,
    closingStock,
    /* El porcentaje ya viene declarado desde la apertura, así que cerrar
       no lo toca: el ?? solo respeta lo que haya, y el valor de reserva
       es la red para los eventos abiertos ANTES de que la comisión se
       pidiera al abrir. Esos habrían llegado al cierre con null, y sin
       número propio el informe de un evento pasado se reescribiría solo
       cada vez que cambie la tasa. Es el mismo criterio que los
       snapshots de nombre y precio en cada SaleItem; y como los eventos
       SÍ entran al respaldo, el número viaja con el evento aunque
       'config' no. */
    cardFeePct: turno.cardFeePct ?? comisionTarjeta,
  };

  /* El evento cerrado, el stock ajustado y las operaciones entran juntos
     o no entran.

     LOS AJUSTES DEL CONTEO TAMBIÉN SUBEN, y durante mucho tiempo no lo
     hicieron: era la única escritura de la app que no dejaba su
     operación en la bandeja (§4.5). Costaba caro y en silencio. El
     servidor guardaba el closingStock —el acta del conteo, en
     'evento.stock_cierre'— pero su tabla 'variante' se quedaba en lo
     ESPERADO, o sea en la suma de los deltas que le habían llegado. La
     diferencia de cada talla no se corregía nunca y cada evento la
     acumulaba.

     Con una sola caja que nunca baja el catálogo eso no se nota, y ahí
     estaba la trampa: el día que el catálogo baje al entrar (§11.4), la
     fusión pisaría el stock contado con el del servidor —gana el
     servidor, §11.3.a— y el conteo de anoche se descartaría en silencio.
     Contar es lo único que esta app le pide a una persona.

     Va como DELTA y no como el número contado, por el §4.2: un absoluto
     se pisa entre dos cajas y un delta se suma. Y va agrupado por
     producto porque así es la operación VARIANTES que ya existe; no hizo
     falta un tipo nuevo.

     Y se llama 'ajustesDeConteo' y no 'ajustes' porque este archivo ya
     importa el módulo ajustes.js, que esta misma función usa unas líneas
     más arriba para la comisión. Un const con ese nombre lo tapa en TODA
     la función —la zona muerta del let/const empieza al principio del
     bloque, no en la línea donde se declara—, así que cerrar un evento
     tiraba "Cannot access 'ajustes' before initialization". */
  const ajustesDeConteo = new Map();
  for (const linea of closingStock) {
    if (linea.diferencia === 0) continue;
    const info = porId.get(linea.variantId);
    const lista = ajustesDeConteo.get(info.productId) ?? [];
    lista.push({ id: linea.variantId, delta: linea.diferencia });
    ajustesDeConteo.set(info.productId, lista);
  }

  await db.escribirLote([
    { store: STORE, guardar: [cerrado] },
    { store: db.STORES.VARIANTES, guardar: variantesActualizadas },
    operaciones.paraLote([
      operaciones.deCierreDeEvento(cerrado),
      ...[...ajustesDeConteo].map(([productId, deltas]) =>
        operaciones.deVariantes({ productId, altas: [], deltas })),
    ]),
  ]);
  return { turno: cerrado, resumen };
}

/* Reabre un evento cerrado para volver a la fase de venta —seguir
   registrando ventas o corregir algo que se cerró de más.

   Descarta el arqueo del cierre (efectivo contado, diferencia y conteo de
   inventario): ese cierre deja de valer, y se vuelve a contar al cerrar de
   nuevo. El stock NO se toca: al cerrar quedó en lo contado, que es el
   inventario real, así que la venta continúa desde la realidad y no desde
   un número viejo. Y como el cierre usa el stock vivo como "esperado" (no
   el openingStock), el próximo arqueo cuadra igual.

   Solo puede haber un evento abierto a la vez. En la práctica a la lista de
   eventos solo se llega sin ninguno abierto, pero es la clase de invariante
   que conviene defender en la base y no confiar a la pantalla. */
export async function reabrirTurno(id) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (!turno.closedAt) throw new Error('El evento ya está abierto.');

  const otro = await turnoAbierto();
  if (otro) throw new Error('Hay otro evento abierto. Ciérralo antes de reabrir este.');

  const reabierto = {
    ...turno,
    closedAt: null,
    countedCash: null,
    difference: null,
    closingStock: null,
    /* cardFeePct NO se descarta, a diferencia del resto del cierre. Lo que
       se descarta es el CONTEO, que hay que volver a hacer; la comisión no
       se contó, es la tasa que rigió ese día —y puede haberse corregido a
       mano—. Borrarla obligaría a volver a fijarla después de cada
       reapertura, para llegar al mismo número. */
  };
  await db.escribirLote([
    { store: STORE, guardar: [reabierto] },
    operaciones.paraLote([operaciones.deReaperturaDeEvento(reabierto)]),
  ]);
  return reabierto;
}

/* Suma al evento en curso una banda o un producto que se había dejado
   fuera al abrir.
   ------------------------------------------------------------
   Va en un solo sentido: se suma, nunca se saca. No es una limitación
   pendiente de resolver, es la regla. Sacar algo a mitad de evento lo
   dejaría fuera del conteo del cierre, y entonces un faltante se podría
   hacer desaparecer escondiendo el producto —exactamente el agujero que
   la bitácora existe para tapar (ver movimientos.js)—. Lo que se dejó
   fuera al abrir no se trajo; lo que se trajo se cuenta.

   openingStock NO se toca. Es lo que se DECLARÓ al abrir, y esto es una
   declaración posterior: en el inventario del evento esa talla aparece
   con un guión del lado de la apertura, igual que un producto creado esa
   misma noche. Que es, mirado desde la caja, exactamente lo que pasó.

   Sube como cualquier otra escritura, desde la Fase 3c. Durante mucho
   tiempo fue la única que no lo hacía, porque el servidor no tenía dónde
   ponerla; ahora sí (sql/08) y hace falta de verdad: con dos cajas en un
   evento, un producto que una suma a mitad de noche no existiría para la
   otra. */
export async function sumarAlEvento(id, { bandId = null, productId = null } = {}) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (turno.closedAt) throw new Error('El evento ya está cerrado.');

  const actualizado = {
    ...turno,
    hiddenBands: (turno.hiddenBands ?? []).filter((x) => x !== bandId),
    hiddenProducts: (turno.hiddenProducts ?? []).filter((x) => x !== productId),
  };

  // El dato y su operación, en la misma transacción (§4.5).
  await db.escribirLote([
    { store: STORE, guardar: [actualizado] },
    operaciones.paraLote([operaciones.deVisiblesDeEvento(actualizado)]),
  ]);
  return actualizado;
}

/* ------------------------------------------------------------
   Archivar un evento (y recuperarlo)
   ------------------------------------------------------------
   Lo saca de la lista principal y lo deja en la sección plegada del
   final. NO BORRA NADA: el evento, sus ventas y su bitácora siguen
   enteros, y Recuperar lo devuelve tal cual estaba.

   Es la misma baja lógica de las bandas y los productos —'active' es un
   campo más de la fila— y por eso comparte hasta el nombre del campo. Un
   evento sin el campo cuenta como activo, igual que allá: los que ya
   están en la base son de antes de esto y no hay nada que migrar.

   Existe por lo que la Fase 4 destapó: la lista dejó de ser la de este
   notebook y pasó a ser la de la CUENTA, así que los eventos de prueba
   —los que uno abre para ver si algo anda— aparecen en la pantalla de
   todos los equipos y no había forma de sacarlos.

   Por eso sube (§4.5): archivarlo acá y que siguiera apareciendo en el
   notebook de al lado no resolvería nada.

   Un evento ABIERTO no se archiva. No es una regla nueva sino la misma
   de siempre dicha en otro lado: la app entra a la caja por
   turnoAbierto(), que busca en la base y no en la lista, así que un
   evento abierto y escondido seguiría siendo el evento en curso — la
   caja cobrando adentro de algo que no está en ninguna pantalla. */
export async function archivarTurno(id, activo = false) {
  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');
  if (estaAbierto(turno) && !activo) {
    throw new Error('Este evento está abierto: ciérralo antes de archivarlo.');
  }

  const actualizado = { ...turno, active: activo };

  // El dato y su operación, en la misma transacción (§4.5).
  await db.escribirLote([
    { store: STORE, guardar: [actualizado] },
    operaciones.paraLote([operaciones.deArchivadoDeEvento(actualizado)]),
  ]);
  return actualizado;
}

/* Si este evento sigue en la lista principal. Se compara contra false y
   no contra true, igual que bandas.estaActiva: lo que no tiene el campo
   es de antes de que existiera, y eso cuenta como activo. */
export function estaActivo(turno) {
  return turno?.active !== false;
}

/* Avisa que ESTE equipo empezó a contar la caja (§4.18).
   ------------------------------------------------------------
   No escribe nada del evento: deja una operación en la bandeja y nada
   más. Es la única escritura de este archivo que no tiene un dato al
   lado, y no rompe el §4.5 —"el dato y su operación en la misma
   transacción"— porque no hay dato: lo que se manda es un aviso.

   La regla del cierre es que lo haga uno solo, y la app no la impone
   por la fuerza: la hace visible. El otro equipo ve "la caja de la
   barra está cerrando" y decide. No hay bloqueo, no hay temporizador
   que libere nada y no hay forma de arrebatarle el turno a nadie — dos
   personas en la misma mesa se hablan, y una app que las trata como
   adversarias inventa un problema y después la maquinaria para
   resolverlo.

   Si igual cierran las dos, gana la que confirme primero, y eso ya
   funciona sin escribir nada: cerrarTurno lanza "El evento ya está
   cerrado" a la segunda. */
export async function avisarCierreEnCurso(id) {
  const turno = await db.obtener(STORE, id);
  if (!turno || turno.closedAt) return;
  await db.escribirLote([operaciones.paraLote([operaciones.deCierreEnCurso(turno)])]);
}

/* CORRIGE la comisión de tarjeta de UN evento, incluso ya cerrado.
   ------------------------------------------------------------
   Es una reparación, no el camino normal: la comisión se declara al abrir
   (abrirTurno), junto al efectivo inicial. Esto existe para el caso en que
   el número declarado resulte estar mal —el proveedor cambió la tasa y la
   liquidación lo dice semanas después—, y para los eventos abiertos antes
   de que la apertura la pidiera.

   Se puede sobre un evento cerrado, y no rompe la regla de que un cierre es
   un hecho consumado: cambiar esto no toca ninguna venta ni el arqueo,
   porque la comisión nunca salió del cajón (ver ajustes.js). Solo cambia lo
   que el informe le descuenta a cada banda, así que reimprimirlo alcanza.
   Lo consumado es lo que se vendió y lo que se contó, no lo que cobró el
   banco.

   La alternativa era obligar a reabrir el evento para corregir un
   porcentaje, y reabrir descarta el conteo: habría que recontar la caja
   entera para cambiar un número que no estaba en ella. */
export async function fijarComisionTarjeta(id, valor) {
  // Se valida ANTES de leer el evento: si el número no sirve, no hay razón
  // para tocar la base.
  const pct = ajustes.normalizarComision(valor);

  const turno = await db.obtener(STORE, id);
  if (!turno) throw new Error('El evento ya no existe.');

  const actualizado = { ...turno, cardFeePct: pct };
  await db.escribirLote([
    { store: STORE, guardar: [actualizado] },
    operaciones.paraLote([operaciones.deComisionDeEvento(actualizado)]),
  ]);

  /* Y queda como el valor con el que llega precargado el próximo evento.
     La tasa suele ser la misma varios eventos seguidos, así que escribirla
     una vez es suficiente; el que se acuerde de esto es la app y no quien
     está cerrando la caja. Va DESPUÉS de guardar el evento: si el precargado
     se perdiera, se vuelve a escribir; si se perdiera el del evento, el
     informe queda mintiendo. */
  await ajustes.recordarComision(pct);
  return actualizado;
}

/* El inventario completo de un evento: una fila por talla, con lo que
   había al abrir y —si ya cerró— lo que se contó al cerrar.

   Son dos fotos de momentos distintos y el catálogo pudo cambiar entre
   medio, así que recorrer una sola perdería filas: un producto creado a
   mitad de evento está únicamente en la del cierre, y uno borrado
   únicamente en la de la apertura. Manda el orden del cierre, que es el
   catálogo tal como quedó, y lo que dejó de existir se agrega al final
   —que es donde corresponde que esté algo que ya no se puede contar—
   con la cantidad del otro extremo en null, no en cero: "no existía" y
   "había cero" no son lo mismo.

   Vive acá y no en la pantalla que la dibuja porque la miran tres: el
   detalle del evento, la fase de venta y la hoja del informe. Cuando
   cada una fusionara por su cuenta, el PDF y la pantalla podrían llegar
   a listas distintas del mismo evento. */
export function inventarioDeTurno(turno) {
  const apertura = turno.openingStock ?? [];
  const cierre = turno.closingStock ?? [];
  const alAbrir = new Map(apertura.map((s) => [s.variantId, s.cantidad]));
  const soloApertura = (s) => ({ ...s, inicial: s.cantidad, contado: null, diferencia: 0 });

  if (cierre.length === 0) return apertura.map(soloApertura);

  const contadas = new Set(cierre.map((s) => s.variantId));
  return [
    ...cierre.map((s) => ({ ...s, inicial: alAbrir.get(s.variantId) ?? null })),
    ...apertura.filter((s) => !contadas.has(s.variantId)).map(soloApertura),
  ];
}

/* Qué comisión rige para un evento: la suya, que desde ahora se declara al
   abrirlo. El fallback a la última usada es para los eventos abiertos antes
   de ese cambio, que tienen cardFeePct en null.

   El ?? y no un || es a propósito: un 0 guardado significa "sin comisión",
   no "falta el dato". Lo comparten el informe y la pantalla de detalle,
   para que no puedan discrepar. */
export async function comisionDeTurno(turno) {
  return turno.cardFeePct ?? await ajustes.leerUltimaComision();
}

/* ------------------------------------------------------------
   resumenTurno — los números del turno
   ------------------------------------------------------------
   Devuelve todo lo que la pantalla necesita mostrar:
     ventas / anuladas   — las ventas del turno, separadas
     totalVendido        — neto, sin contar las anuladas
     porMedio            — { METODO: { cobrado, devuelto, neto } }
     efectivoEsperado    — cuánto dinero debería haber en el cajón
   ------------------------------------------------------------ */
export async function resumenTurno(turno) {
  const cabeceras = await db.ventasDeTurno(turno.id);
  // Más recientes primero: al anular buscás la última, no la primera.
  cabeceras.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  /* A cada venta le colgamos sus líneas, para poder desplegar el detalle
     de qué se vendió sin volver a consultar al abrirlo. Se piden en
     paralelo; son consultas locales por índice, así que es barato. */
  const todas = await Promise.all(cabeceras.map(async (venta) => ({
    ...venta,
    items: await db.itemsDeVenta(venta.id),
  })));

  const activas = todas.filter((v) => !v.voidedAt);
  const anuladas = todas.filter((v) => v.voidedAt);

  /* Las anuladas son de dos clases y no se pueden sumar juntas (ver
     ventas.MOTIVOS_ANULACION):

       devueltas   — pasaron: el dinero entró y volvió a salir.
       correcciones — nunca pasaron: se registraron por error.

     Una corrección queda fuera de TODOS los totales de dinero. Si sumara
     al cobrado, el arqueo esperaría en el cajón un billete que nadie
     entregó, y al contar aparecería un faltante inventado. */
  const correcciones = anuladas.filter((v) => dominioVentas.esErrorDeRegistro(v));
  const devueltas = anuladas.filter((v) => !dominioVentas.esErrorDeRegistro(v));
  const ocurridas = todas.filter((v) => !dominioVentas.esErrorDeRegistro(v));

  const porMedio = {};
  const sumar = (metodo, campo, monto) => {
    porMedio[metodo] ??= { cobrado: 0, devuelto: 0, neto: 0 };
    porMedio[metodo][campo] += monto;
  };

  // Cobrado: de todas las ventas que ocurrieron, incluidas las que
  // después se devolvieron (ese dinero sí entró al cajón).
  for (const venta of ocurridas) {
    for (const pago of venta.payments ?? []) sumar(pago.method, 'cobrado', pago.amount);
  }
  // Devuelto: según el medio de cada devolución. Una corrección no tiene.
  for (const venta of devueltas) {
    for (const dev of venta.refunds ?? []) sumar(dev.method, 'devuelto', dev.amount);
  }
  for (const metodo of Object.keys(porMedio)) {
    porMedio[metodo].neto = porMedio[metodo].cobrado - porMedio[metodo].devuelto;
  }

  const efectivo = porMedio.EFECTIVO ?? { cobrado: 0, devuelto: 0, neto: 0 };

  /* Ventas por banda (solo activas): unidades y bruto de cada una, de la
     que más vendió a la que menos. Es lo que se le liquida a cada banda,
     así que hace falta al revisar el evento, no solo en el informe. Se
     calcula acá, donde ya están los ítems colgados de cada venta, para que
     la pantalla y el informe partan del mismo número.

     'baseTarjeta' es cuánto de ese bruto se pagó con tarjeta, que es sobre
     lo que corre la comisión. Una venta puede llevar merch de varias bandas
     y pagarse con medios mezclados, y nadie declara qué producto pagó con
     qué: la parte con tarjeta se prorratea entre las líneas según lo que
     pesa cada una en el total de la venta. Se acumula sin redondear; el
     redondeo al peso ocurre una sola vez, al calcular la comisión. */
  const bandas = new Map();
  for (const venta of activas) {
    const fraccionTarjeta = venta.total > 0 ? dominioVentas.montoConTarjeta(venta) / venta.total : 0;

    for (const item of venta.items ?? []) {
      const nombre = item.bandName ?? 'Sin banda';
      const acc = bandas.get(nombre) ?? { bandName: nombre, unidades: 0, total: 0, baseTarjeta: 0 };
      const subtotal = item.unitPrice * item.quantity;
      acc.unidades += item.quantity;
      acc.total += subtotal;
      acc.baseTarjeta += subtotal * fraccionTarjeta;
      bandas.set(nombre, acc);
    }
  }
  const porBanda = [...bandas.values()].sort((a, b) => b.total - a.total);

  const sumaDe = (lista) => lista.reduce((s, v) => s + v.total, 0);

  return {
    ventas: activas,
    anuladas,
    devueltas,
    correcciones,
    todas,
    totalVendido: sumaDe(activas),
    totalDevuelto: sumaDe(devueltas),
    totalCorregido: sumaDe(correcciones),
    porMedio,
    porBanda,
    efectivoCobrado: efectivo.cobrado,
    efectivoDevuelto: efectivo.devuelto,
    efectivoEsperado: turno.openingFloat + efectivo.cobrado - efectivo.devuelto,
  };
}

/* Resumen liviano para la LISTA de eventos: total vendido y nº de ventas,
   sin traer los ítems de cada venta. resumenTurno cuelga los ítems de todas
   las ventas —lo que necesita el detalle—, pero pedir eso para cada evento
   solo para mostrar un total en una fila sería caro. Acá alcanza con las
   cabeceras de venta, que ya traen el total. */
export async function resumenBreve(turnoId) {
  const ventas = await db.ventasDeTurno(turnoId);
  const activas = ventas.filter((v) => !v.voidedAt);
  return {
    totalVendido: activas.reduce((s, v) => s + v.total, 0),
    nVentas: activas.length,
  };
}
