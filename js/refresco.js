/* ============================================================
   REFRESCO.JS — El motor que baja lo que hicieron los otros equipos
   ------------------------------------------------------------
   El espejo de envio.js, y la pieza que convierte dos notebooks en una
   sola caja (§4.6, Fase 5). Cada treinta segundos le pregunta al
   servidor "¿qué pasó desde la operación N?" y aplica lo que venga.

   Hasta acá lo único que un equipo podía traerse era el ESTADO ya
   resuelto: el catálogo (Fase 3b) y el evento abierto (3c), en valores
   absolutos y apretando un botón. Eso alcanza para MONTAR la segunda
   caja y no alcanza para nada más, porque un absoluto pisa: bajarlo a
   mitad de la tocata cambiaría unidades bajo el dedo de quien está
   cobrando (§11.4). Un delta no pisa, se suma. Por eso lo que baja acá
   son operaciones y no filas — la misma decisión que gobierna la
   subida, leída al revés (§4.2).

   ------------------------------------------------------------
   El cursor, y por qué no puede empezar en cero
   ------------------------------------------------------------
   Se guarda hasta qué 'seq' se aplicó. Vive en 'config', que no entra
   al respaldo, y eso es lo correcto: es la posición de ESTE equipo en
   una conversación, no un dato del evento. Restaurar un .json en otra
   máquina no puede traerle una posición ajena.

   Un equipo sin cursor NO baja el log entero: se pone en hora. Su
   catálogo ya vino en absoluto, con el stock descontado, así que
   aplicarle encima los deltas que produjeron ese mismo stock lo
   descontaría dos veces. El log no es el estado inicial de nadie.

   La contracara —y conviene saberla para no leerla como una falla— es
   que un equipo que se pone en hora a mitad de un evento no se entera
   de lo que se vendió ANTES. Lo que corrige eso es traer el catálogo,
   que es deliberado y por eso no pasa solo.

   ------------------------------------------------------------
   Aplicar dos veces tiene que dar lo mismo que aplicar una
   ------------------------------------------------------------
   La misma regla que del otro lado (servidor/aplicar.mjs), y se sostiene
   en dos cosas:

     - El cursor se escribe en la MISMA transacción que lo aplicado
       (db.aplicarBajada). O entran las dos cosas o no entra ninguna, así
       que un lote no se puede aplicar dos veces.
     - Una venta que ya está acá no se vuelve a insertar Y NO MUEVE
       STOCK. Es la misma frase que los CTE del servidor: el stock se
       mueve solo por lo que esta pasada insertó de verdad.

   Y las operaciones propias no vuelven: las filtra el servidor por
   device_id (ver /api/cambios). Para las ventas habría alcanzado con el
   id; para un delta de stock no hay más candado que ése.

   ------------------------------------------------------------
   Si un lote no se puede aplicar, el cursor NO avanza
   ------------------------------------------------------------
   Y entonces este equipo deja de estar al día, en silencio, que es
   justo lo que no puede pasar. Por eso 'ultimoContacto' se mueve
   únicamente cuando la pasada terminó ENTERA: la pantalla de venta
   avisa "sin señal hace rato" mirando ese reloj, así que un aplicador
   trabado se ve igual que un cable desenchufado. Que es lo que es.
   ============================================================ */

import * as db from './db.js';
import * as red from './red.js';
import * as sesion from './sesion.js';
import { TIPOS } from './tipos-de-operacion.js';

/* Treinta segundos, que es el número del §4.6. La alternativa era una
   conexión permanente, y lo que compraría es ver bajar el stock en el
   segundo exacto: en una mesa donde las dos personas se ven las manos,
   eso no cambia ninguna decisión. */
const INTERVALO = 30_000;

/* La espera creciente, como en envio.js y por lo mismo: si el servidor
   no contesta, insistir cada treinta segundos no lo levanta. Arranca
   más arriba que la de allá porque allá lo que espera son ventas sin
   subir y acá es información que ya está a salvo del otro lado. */
const ESPERAS = [30_000, 60_000, 120_000, 300_000];

/* Cuántas vueltas seguidas por pasada. El servidor manda de a 200 y
   avisa si hay más; el tope está para que una cola enorme no bloquee
   una pestaña recién abierta durante minutos. Lo que sobre lo trae la
   pasada siguiente. */
const MAX_VUELTAS = 10;

/* Cuánto vale un "está cerrando" (§4.18). Contar una caja entera lleva
   un rato largo, pero no media hora; pasado eso, lo más probable es que
   quien empezó haya cambiado de idea y el aviso esté mintiendo. */
const VENCE_CERRANDO = 30 * 60_000;

const CLAVE_CURSOR = 'cursorDeCambios';

let temporizador = null;
let fallosSeguidos = 0;
let enCurso = null;

/* Lo que las pantallas leen. 'ultimoContacto' es el único reloj de la
   app que dice "este equipo está al día"; ver la cabecera. */
const estado = {
  ultimoContacto: null,   // ISO de la última pasada completa
  aplicadas: 0,           // cuántas cambiaron algo, en la última pasada
  cursor: null,
};

/* Quién está contando la caja, por evento. Vive en memoria y no en la
   base a propósito: no es un hecho del evento sino un aviso entre dos
   personas que están en la misma mesa. Si la app se recarga, el aviso
   se pierde y vuelve con el próximo — que no es un problema, porque lo
   que hay del otro lado es alguien contando durante varios minutos. */
const cerrando = new Map();   // shiftId -> { deviceId, nombre, en }

const oyentes = new Set();
export function alCambiar(fn) { oyentes.add(fn); return () => oyentes.delete(fn); }
const avisar = () => oyentes.forEach((fn) => fn());

export const verEstado = () => ({ ...estado });

/* Cuánto hace que este equipo no logra hablar con el servidor, en
   milisegundos. Lo mira la pantalla de venta para avisar "sin señal
   hace rato" (§6, Fase 5).

   Sin contacto todavía se mide desde que ARRANCÓ la app, y no desde
   1970 ni desde "nunca": lo que la pregunta quiere saber es hace cuánto
   que esta caja está a ciegas, y una app recién abierta no lo está —
   está por preguntar. Con el reloj en cero, un equipo que abre sin
   señal empezaría gritando antes de haber intentado nada.

   Es además el único reloj que cubre las dos formas de quedar a ciegas:
   no llegar al servidor, y llegar pero no poder aplicar lo que trae
   (ver la cabecera). Las dos dejan a esta caja sin enterarse de lo que
   vende la otra, así que las dos tienen que avisar igual. */
const arrancoEn = Date.now();
export function silencio() {
  const desde = estado.ultimoContacto ? new Date(estado.ultimoContacto).getTime() : arrancoEn;
  return Date.now() - desde;
}

/* ¿Hay otro equipo contando la caja de este evento? Devuelve el aviso o
   null. La pantalla de cierre lo muestra y no lo obedece: el §4.18 dice
   que esto se hace VISIBLE, no que se impida. */
export function quienEstaCerrando(shiftId) {
  const aviso = cerrando.get(shiftId);
  if (!aviso) return null;
  if (Date.now() - new Date(aviso.en).getTime() > VENCE_CERRANDO) {
    cerrando.delete(shiftId);
    return null;
  }
  return aviso;
}

/* ------------------------------------------------------------
   El cursor
   ------------------------------------------------------------ */

/* Se lee de la base CADA vez, en vez de recordarlo en memoria. Es un
   get por clave que no cuesta nada, y lo que compra es que no exista una
   copia que pueda quedar vieja: el cursor lo mueven dos escritores —esta
   pasada y la fusión del catálogo (catalogo-remoto.js)— y un cursor en
   memoria atrasado significa aplicar dos veces los mismos deltas, que es
   exactamente el error que este archivo entero existe para no cometer. */
async function leerCursor() {
  estado.cursor = await db.leerConfig(CLAVE_CURSOR) ?? null;
  return estado.cursor;
}

/* La anotación del cursor, para que otro la escriba DENTRO de su propia
   transacción. La usa la fusión del catálogo, que necesita que el estado
   absoluto y el "hasta acá" entren juntos o no entren.

   Se devuelve el registro en vez de exportar la clave porque el nombre
   de la clave es asunto de este archivo: quien la escribe no tiene por
   qué saber cómo se llama, igual que operaciones.paraLote no obliga a
   nadie a nombrar el almacén de la bandeja. */
export const entradaDeCursor = (seq) =>
  (Number.isFinite(seq) ? { clave: CLAVE_CURSOR, valor: seq } : null);

/* ------------------------------------------------------------
   Una pasada
   ------------------------------------------------------------
   Devuelve true si terminó bien. Como en envio.js, cuando ya hay una en
   vuelo devuelve ESA y no un false: quien espera a estar al día para
   hacer otra cosa —el cierre— necesita esperar la pasada de verdad, no
   enterarse de que el reloj despertó medio segundo antes.
   ------------------------------------------------------------ */
export function sincronizar() {
  if (enCurso) return enCurso;
  enCurso = unaPasada().finally(() => { enCurso = null; avisar(); });
  return enCurso;
}

async function unaPasada() {
  try {
    const laLlave = await sesion.token();
    // Sin sesión no hay a quién preguntarle, y no es un error: es un
    // equipo que todavía no entró.
    if (!laLlave) return true;

    /* Se pone en cero al empezar y no al terminar: las pantallas se
       repintan cuando esto es mayor que cero, así que una pasada que
       falla tiene que decir cero y no dejar colgado el número de la
       anterior. */
    estado.aplicadas = 0;
    let aplicadas = 0;

    for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
      const desde = await leerCursor();

      /* Sin cursor se pregunta SIN 'desde', y el servidor contesta el
         tope y ninguna operación: ponerse en hora (ver la cabecera). */
      const url = desde == null ? '/api/cambios' : `/api/cambios?desde=${desde}`;

      const respuesta = await red.pedir(url, {
        headers: { authorization: `Bearer ${laLlave}` },
      });

      /* Se consume el cuerpo siempre, aunque la respuesta sea un error:
         ver la advertencia de red.js sobre el temporizador que no se
         cancela. */
      const cuerpo = await respuesta.json().catch(() => null);

      if (!respuesta.ok) {
        /* No se dice nada. Un 401 lo cuenta envio.js, que habla del
           mismo token; un 500 se reintenta solo. Lo que sí pasa es que
           'ultimoContacto' no se mueve, y eso ya se ve en la caja. */
        return false;
      }

      const lote = Array.isArray(cuerpo?.operaciones) ? cuerpo.operaciones : [];
      aplicadas += await aplicar(lote, cuerpo?.hasta);

      if (!cuerpo?.hayMas) break;
    }

    estado.aplicadas = aplicadas;
    estado.ultimoContacto = new Date().toISOString();
    /* No se avisa acá: sincronizar() avisa al terminar, pase lo que
       pase. Hacerlo en los dos lugares repintaría dos veces la pantalla
       donde se cobra por una sola novedad. */
    return true;
  } catch {
    /* Sin señal es el estado normal de un evento y no se anuncia. Lo
       que lo cuenta es el reloj que no avanza. */
    return false;
  }
}

/* ------------------------------------------------------------
   Aplicar un lote
   ------------------------------------------------------------
   Devuelve cuántas se aplicaron. Todo el lote entra en UNA transacción
   junto con el cursor: si algo falla no entra nada, el cursor no avanza
   y la próxima pasada lo reintenta entero.

   Las lecturas de acá van ANTES, fuera de la transacción, y sirven para
   DECIDIR: ¿esta venta ya la tengo?, ¿este slug está tomado?, ¿esta
   talla ya existe? Son preguntas de sí o no, y una respuesta que
   envejece medio segundo no cambia el resultado.

   El STOCK es lo único que no se decide así, y por eso no se lee acá: se
   lee y se escribe adentro de la transacción (db.aplicarBajada), que es
   donde una suma tiene que vivir. Leerlo afuera sería el mismo error que
   db.guardarVenta arregló de este lado — dos escrituras que leen el
   mismo número y guardan la misma resta.
   ------------------------------------------------------------ */
async function aplicar(operaciones, hasta) {
  /* Lo que se va a escribir, indexado por id para que dos operaciones
     sobre la misma cosa se acumulen en vez de pisarse. Pasa siempre:
     una venta y su anulación pueden venir en el mismo lote. */
  const ventas = new Map();
  const turnos = new Map();
  const bandas = new Map();
  const productos = new Map();
  const variantes = new Map();
  const movimientos = [];
  const items = [];
  const deltas = [];

  /* Cuántas operaciones cambiaron algo de verdad. No es lo mismo que
     cuántas bajaron: la mayoría de los lotes traen cosas que este
     equipo ya tiene o que no le tocan, y repintar la caja por una de
     ésas sería mover la pantalla donde alguien está cobrando sin que
     haya pasado nada. */
  let tocadas = 0;

  // Cachés de lo que ya hay acá, para no leer lo mismo dos veces.
  const cache = new Map();
  const leer = async (store, id) => {
    const clave = `${store}:${id}`;
    if (!cache.has(clave)) cache.set(clave, await db.obtener(store, id));
    return cache.get(clave);
  };

  /* La venta tal como quedará: la del lote si ya la tocamos, la local
     si existe, o null. */
  const venta = async (id) => ventas.get(id) ?? await leer(db.STORES.VENTAS, id) ?? null;

  /* El turno, igual. Un evento que este equipo no tiene no se crea: no
     nos unimos a un evento por enterarnos de que existe (§4.15), y una
     cáscara sin ventas sería peor que nada. */
  const turno = async (id) => turnos.get(id) ?? await leer(db.STORES.TURNOS, id) ?? null;

  /* ¿Está tomado este slug por OTRA fila? El slug es índice único en
     IndexedDB, así que una colisión no rebota esa fila: aborta la
     transacción entera. Y como el cursor va adentro, este equipo se
     quedaría trabado para siempre repitiendo el mismo lote.

     Pasa de verdad: dos equipos que crean «Zarpa» cada uno por su lado
     antes de sincronizar. Se salta esa fila, igual que en la fusión del
     catálogo (catalogo-remoto.js), que además es donde se explica qué
     hacer al respecto. */
  async function slugTomado(store, fila) {
    if (!fila.slug) return false;
    const iguales = await db.buscarPorIndice(store, 'slug', fila.slug);
    return iguales.some((x) => x.id !== fila.id);
  }

  /* Un upsert de catálogo: lo que manda el otro equipo, con lo de acá
     por debajo. 'createdAt' no se pisa nunca si acá ya hay uno — es el
     ancla del tono de cada banda, así que moverlo es una banda que
     cambia de color sola. */
  const fundido = (local, remoto) => ({
    ...(local ?? {}),
    ...remoto,
    createdAt: local?.createdAt ?? remoto.createdAt ?? null,
  });

  for (const op of operaciones) {
    const p = op.payload ?? {};

    switch (op.tipo) {
      /* ---------- Lo que se vendió ---------- */

      case TIPOS.VENTA: {
        const v = p.venta;
        if (!v?.id) break;
        // Ya está: ni la venta ni su stock. Ver la cabecera.
        if (await venta(v.id)) break;

        /* Y queda marcada con el equipo que la registró (§4.17). La
           marca es lo que permite que la lista muestre todas las ventas
           del evento y que solo se pueda anular la propia: devolver
           plata de un cobro que hizo otro, con un cajón que no se está
           mirando, es lo que esa regla evita. */
        ventas.set(v.id, { ...v, deviceId: op.deviceId, deviceName: op.deviceNombre });
        tocadas += 1;

        for (const item of (Array.isArray(p.items) ? p.items : [])) {
          if (!item?.id) continue;
          items.push(item);
          if (item.variantId) deltas.push({ variantId: item.variantId, delta: -item.quantity });
        }
        break;
      }

      case TIPOS.ANULACION: {
        const original = p.saleId ? await venta(p.saleId) : null;
        // Una venta que no está acá, o que ya se anuló: no hay stock
        // que devolver. El segundo caso es la idempotencia.
        if (!original || original.voidedAt) break;

        ventas.set(original.id, {
          ...original,
          voidedAt: p.voidedAt ?? new Date().toISOString(),
          voidReason: p.voidReason ?? null,
          refunds: p.refunds ?? [],
        });

        /* Las líneas pueden estar acá desde antes o haber llegado en
           este mismo lote (una venta anulada enseguida). Se juntan las
           dos fuentes o la anulación devolvería stock de menos. */
        tocadas += 1;
        const suyas = [
          ...await db.itemsDeVenta(original.id),
          ...items.filter((i) => i.saleId === original.id),
        ];
        for (const item of suyas) {
          if (item.variantId) deltas.push({ variantId: item.variantId, delta: +item.quantity });
        }
        break;
      }

      /* ---------- La bitácora ---------- */

      case TIPOS.MOVIMIENTO: {
        const m = p.movimiento;
        if (!m?.id) break;
        if (await leer(db.STORES.MOVIMIENTOS, m.id)) break;
        movimientos.push(m);
        tocadas += 1;
        break;
      }

      /* ---------- La vida del evento ----------

         EVENTO_ABIERTO no está, y no es un olvido: unirse a un evento
         es un acto deliberado que trae el catálogo primero
         (eventos-remotos.js). Copiarse un evento por haberse enterado
         de que existe dejaría a este equipo adentro de una tocata que
         nadie eligió, y sin el catálogo que la nombra. */

      case TIPOS.EVENTO_CERRADO: {
        const t = await turno(op.shiftId);
        if (!t || t.closedAt) break;
        turnos.set(t.id, {
          ...t,
          closedAt: p.closedAt ?? new Date().toISOString(),
          countedCash: p.countedCash ?? null,
          difference: p.difference ?? null,
          closingStock: p.closingStock ?? [],
          // La comisión solo se rellena si el evento no la traía: el
          // cierre la manda para los que se abrieron sin ninguna.
          cardFeePct: t.cardFeePct ?? p.cardFeePct ?? null,
        });
        tocadas += 1;
        break;
      }

      case TIPOS.EVENTO_REABIERTO: {
        const t = await turno(op.shiftId);
        if (!t || !t.closedAt) break;
        turnos.set(t.id, {
          ...t, closedAt: null, countedCash: null, difference: null, closingStock: null,
        });
        tocadas += 1;
        break;
      }

      case TIPOS.EVENTO_COMISION: {
        const t = await turno(op.shiftId);
        if (!t || p.cardFeePct == null) break;
        turnos.set(t.id, { ...t, cardFeePct: p.cardFeePct });
        tocadas += 1;
        break;
      }

      case TIPOS.EVENTO_VISIBLES: {
        const t = await turno(op.shiftId);
        if (!t) break;
        // Las listas viajan enteras y se pisan: un conjunto no tiene
        // delta (ver operaciones.deVisiblesDeEvento).
        turnos.set(t.id, {
          ...t,
          hiddenBands: p.hiddenBands ?? [],
          hiddenProducts: p.hiddenProducts ?? [],
        });
        tocadas += 1;
        break;
      }

      /* Archivar y recuperar (sql/09). Un evento que este equipo no
         tiene no se crea: archivar no es una razón para copiarse un
         evento, y menos uno que alguien acaba de sacar de la lista. */
      case TIPOS.EVENTO_ARCHIVADO: {
        const t = await turno(op.shiftId);
        if (!t) break;
        const activo = p.active !== false;
        if ((t.active !== false) === activo) break;   // ya estaba así
        turnos.set(t.id, { ...t, active: activo });
        tocadas += 1;
        break;
      }

      /* No escribe nada: es un aviso, no un hecho (§4.18). Se guarda en
         memoria para que la pantalla de cierre pueda decir quién está
         contando la caja. */
      case TIPOS.EVENTO_CERRANDO: {
        if (!op.shiftId) break;
        cerrando.set(op.shiftId, {
          deviceId: op.deviceId,
          nombre: op.deviceNombre || 'Otro equipo',
          en: p.en ?? op.createdAt,
        });
        tocadas += 1;
        break;
      }

      /* ---------- El catálogo ----------

         Un absoluto que se pisa, que acá es lo correcto: un nombre no
         tiene delta, y con dos cajas editando la misma banda gana la
         última en subir (§4.2). Lo único que se acumula es el stock, y
         por eso las variantes van aparte. */

      case TIPOS.BANDA: {
        const b = p.banda;
        if (!b?.id) break;
        const local = bandas.get(b.id) ?? await leer(db.STORES.BANDAS, b.id);
        if (!local && await slugTomado(db.STORES.BANDAS, b)) break;
        bandas.set(b.id, fundido(local, b));
        tocadas += 1;
        break;
      }

      case TIPOS.PRODUCTO: {
        const pr = p.producto;
        if (!pr?.id) break;
        const local = productos.get(pr.id) ?? await leer(db.STORES.PRODUCTOS, pr.id);
        if (!local && await slugTomado(db.STORES.PRODUCTOS, pr)) break;
        productos.set(pr.id, fundido(local, pr));
        tocadas += 1;
        break;
      }

      case TIPOS.VARIANTES: {
        /* Un alta lleva su stock ENTERO, así que solo entra si la
           variante no está: escribirla encima de una que ya existe
           pisaría el stock con el que tenía al nacer. El id acaba de
           nacer del otro lado, así que "no está" es lo normal.

           Los deltas se suman, que es toda la razón de que esto sea una
           operación y no una fila. */
        for (const alta of (Array.isArray(p.altas) ? p.altas : [])) {
          if (!alta?.id) continue;
          if (variantes.has(alta.id) || await leer(db.STORES.VARIANTES, alta.id)) continue;
          variantes.set(alta.id, { ...alta });
          tocadas += 1;
        }
        for (const d of (Array.isArray(p.deltas) ? p.deltas : [])) {
          if (d?.id && Number.isFinite(Number(d.delta))) {
            deltas.push({ variantId: d.id, delta: Number(d.delta) });
            tocadas += 1;
          }
        }
        break;
      }

      /* Un tipo que esta versión no conoce es un equipo más nuevo. Se
         saltea y el cursor avanza igual: dejarlo trabando la cola sería
         peor, porque detrás vienen las ventas. */
      default:
        break;
    }
  }

  const escrituras = [
    { store: db.STORES.VENTAS,      guardar: [...ventas.values()] },
    { store: db.STORES.ITEMS,       guardar: items },
    { store: db.STORES.MOVIMIENTOS, guardar: movimientos },
    { store: db.STORES.TURNOS,      guardar: [...turnos.values()] },
    { store: db.STORES.BANDAS,      guardar: [...bandas.values()] },
    { store: db.STORES.PRODUCTOS,   guardar: [...productos.values()] },
    { store: db.STORES.VARIANTES,   guardar: [...variantes.values()] },
  ].filter((e) => e.guardar.length > 0);

  /* Un lote vacío igual mueve el cursor: la mayoría de las pasadas no
     traen nada, y sin esto el equipo volvería a preguntar por el mismo
     tramo del log para siempre. */
  const cursor = Number.isFinite(hasta) ? { clave: CLAVE_CURSOR, valor: hasta } : null;

  await db.aplicarBajada({ escrituras, deltas, cursor });

  return tocadas;
}

/* ------------------------------------------------------------
   El reloj
   ------------------------------------------------------------ */

function programar(ms) {
  clearTimeout(temporizador);
  temporizador = setTimeout(ciclo, ms);
}

async function ciclo() {
  /* Con la pestaña escondida no se pregunta. Es lo único que separa a
     esto de envio.js en materia de reloj, y la razón es que las dos
     cosas no son simétricas: allá lo que espera son ventas que solo
     existen en este notebook —hay que subirlas aunque nadie mire—, acá
     lo que se trae es información para una pantalla. Un equipo olvidado
     abierto en una pestaña de fondo no tiene por qué preguntar dos mil
     veces por día.

     Al volver a mirar se pregunta enseguida (ver arrancar), así que no
     se paga ninguna espera por esto. */
  if (document.visibilityState === 'hidden') {
    programar(INTERVALO);
    return;
  }

  const salioBien = await sincronizar();

  if (salioBien) {
    fallosSeguidos = 0;
    programar(INTERVALO);
  } else {
    const espera = ESPERAS[Math.min(fallosSeguidos, ESPERAS.length - 1)];
    fallosSeguidos += 1;
    programar(espera);
  }
}

/* Arranca el motor. Se llama una vez, desde app.js. */
export function arrancar() {
  if (temporizador) return;   // memoizado, igual que el de envío

  // Volver a la pestaña es el momento en que más importa estar al día:
  // lo primero que se mira es el stock.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') programar(0);
  });

  // Y entrar, por lo mismo que en envio.js.
  sesion.alCambiar(() => programar(0));

  programar(0);
}
