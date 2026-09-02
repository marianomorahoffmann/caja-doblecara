/* ============================================================
   HISTORIAL.JS — Subir a la cuenta lo que este equipo ya tenía
   ------------------------------------------------------------
   Un notebook que estuvo cobrando durante meses tiene adentro eventos
   reales que el servidor no conoce. La primera vez que inicia sesión hay
   que ofrecerle subirlos: recién ahí el servidor es un respaldo de
   verdad (§4.21).

   ------------------------------------------------------------
   Va con confirmación, y no automática al iniciar sesión
   ------------------------------------------------------------
   Es la primera operación grande e irreversible del proyecto, y merece
   que alguien lea cuántos eventos y cuántas ventas está por subir antes
   de apretar. Lo que se sube no se puede bajar de la cuenta desde acá.

   ------------------------------------------------------------
   Y si dice que no, la oferta no se pierde ni insiste
   ------------------------------------------------------------
   Decir que no la baja de "oferta" a "botón". Las dos alternativas
   obvias son peores: si no volviera nunca, un click equivocado dejaría a
   ese equipo sin poder subir su historial jamás; si volviera en cada
   arranque, sería un cartel que se aprende a ignorar — y esta app ya
   decidió que un cartel que casi siempre dice lo mismo no justifica el
   espacio (ver el diagnóstico en CLAUDE.md).

   ------------------------------------------------------------
   Reintentar es inocuo
   ------------------------------------------------------------
   Todo entra en el servidor con ON CONFLICT DO NOTHING, así que una
   subida cortada a mitad se retoma sin duplicar nada y sin pisar lo que
   allá ya estuviera.
   ============================================================ */

import * as db from './db.js';
import * as red from './red.js';
import * as sesion from './sesion.js';
import * as envio from './envio.js';

const CLAVE_HECHO    = 'historialImportado';
const CLAVE_RECHAZO  = 'historialRechazado';

/* Cuántos eventos van por petición, y cuántas ventas como mucho. Se
   parte en varias por dos razones que apuntan al mismo lado: una función
   serverless tiene un tamaño máximo de petición, y una barra que avanza
   tranquiliza más que una que no se mueve durante dos minutos. */
const MAX_EVENTOS_POR_ENVIO = 5;
const MAX_VENTAS_POR_ENVIO  = 300;

/* ------------------------------------------------------------
   ¿Qué hay para subir?
   ------------------------------------------------------------ */

export async function resumenLocal() {
  const [eventos, ventas, movimientos, bandas, productos] = await Promise.all([
    db.contar(db.STORES.TURNOS),
    db.contar(db.STORES.VENTAS),
    db.contar(db.STORES.MOVIMIENTOS),
    db.contar(db.STORES.BANDAS),
    db.contar(db.STORES.PRODUCTOS),
  ]);
  return { eventos, ventas, movimientos, bandas, productos };
}

export const yaSeImporto  = () => db.leerConfig(CLAVE_HECHO);
export const fueRechazado = () => db.leerConfig(CLAVE_RECHAZO);

// "Ahora no". Baja la oferta a botón; no la borra.
export const rechazar = () => db.guardarConfig(CLAVE_RECHAZO, true);

/* ¿Hay que ofrecerlo? Solo con sesión iniciada, con algo que subir, y si
   no se hizo ya. Que el rechazo no entre en esta condición es a
   propósito: quien dijo que no sigue viendo el botón, solo que sin el
   bloque de confirmación encima. */
export async function hayAlgoQueSubir() {
  if (!(await sesion.hayToken())) return false;
  if (await yaSeImporto()) return false;
  const { eventos } = await resumenLocal();
  return eventos > 0;
}

/* ------------------------------------------------------------
   Armar los bloques
   ------------------------------------------------------------
   Un evento viaja entero y solo: su turno, sus ventas con las líneas de
   cada una, y su bitácora. Es autosuficiente —cada línea lleva
   fotografiados el nombre del producto, el de la banda y el precio— así
   que del otro lado no necesita el catálogo para nada.
   ------------------------------------------------------------ */

async function armarEvento(turno) {
  const ventas = await db.ventasDeTurno(turno.id);
  const conItems = await Promise.all(
    ventas.map(async (venta) => ({ venta, items: await db.itemsDeVenta(venta.id) }))
  );
  return {
    turno,
    ventas: conItems,
    movimientos: await db.movimientosDeTurno(turno.id),
  };
}

// Agrupa los eventos en envíos que no se pasen de los dos topes.
function repartir(bloques) {
  const envios = [];
  let actual = [];
  let ventasAcumuladas = 0;

  for (const bloque of bloques) {
    const cuantas = bloque.ventas.length;
    // Un evento enorme viaja solo: partirlo por dentro obligaría a que
    // el servidor supiera juntarlo, y no tiene por qué.
    const noEntra = actual.length >= MAX_EVENTOS_POR_ENVIO
      || (actual.length > 0 && ventasAcumuladas + cuantas > MAX_VENTAS_POR_ENVIO);

    if (noEntra) {
      envios.push(actual);
      actual = [];
      ventasAcumuladas = 0;
    }
    actual.push(bloque);
    ventasAcumuladas += cuantas;
  }
  if (actual.length > 0) envios.push(actual);
  return envios;
}

/* ------------------------------------------------------------
   Subir
   ------------------------------------------------------------
   alAvanzar({ hechos, total }) se llama después de cada envío, para que
   la pantalla pueda mostrar por dónde va.

   Devuelve { ok, resumen } o { ok: false, mensaje }. No lanza: esto se
   dispara desde un botón y lo que hace falta es un texto para mostrar.
   ------------------------------------------------------------ */
export async function subir(alAvanzar) {
  const token = await sesion.token();
  if (!token) return { ok: false, mensaje: 'Hay que iniciar sesión primero.' };

  const turnos = await db.obtenerTodos(db.STORES.TURNOS);
  if (turnos.length === 0) return { ok: false, mensaje: 'No hay eventos para subir.' };

  /* Del más viejo al más nuevo. No es obligatorio —cada evento es
     independiente— pero si la subida se corta a mitad, lo que quedó
     arriba es un prefijo de la historia y no un pedazo salteado. */
  turnos.sort((a, b) => String(a.openedAt).localeCompare(String(b.openedAt)));

  const bloques = await Promise.all(turnos.map(armarEvento));
  const envios = repartir(bloques);

  /* Antes de mandar el catálogo, se vacía la bandeja de salida. El
     orden importa y no es cosmético.

     Desde la Fase 3b un cambio de stock sube como DELTA ("+2"), y la
     importación manda el stock ABSOLUTO ("hay 12"), que es la foto de
     ahora e incluye ese +2. Si la foto llegara primero, el delta se
     sumaría encima y quedarían 14. Al revés no: el delta se aplica
     contra una variante que el servidor todavía no tiene, no encuentra
     a quién sumarle, y la foto que llega después trae el número bueno.

     Si el drenaje falla, se sigue igual. Casi siempre falla por lo mismo
     que va a hacer fallar a la importación —no hay señal—, y trabar la
     subida del historial por precaución sería cambiar un riesgo raro por
     uno seguro. */
  try {
    await envio.sincronizar();
  } catch {
    // Sin señal no hay nada que drenar; la importación va a decirlo sola.
  }

  /* El catálogo va SOLO en el primer envío, y el servidor decide si lo
     acepta: si el sello ya tiene catálogo lo ignora, porque hay un solo
     stock físico y dos equipos importándolo dejarían todo duplicado con
     el mismo nombre y distinto id (§4.21). */
  const catalogo = {
    bandas:    await db.obtenerTodos(db.STORES.BANDAS),
    productos: await db.obtenerTodos(db.STORES.PRODUCTOS),
    variantes: await db.obtenerTodos(db.STORES.VARIANTES),
  };

  const total = { eventos: 0, ventas: 0, items: 0, movimientos: 0, catalogo: 'no-enviado' };

  for (const [i, envio] of envios.entries()) {
    let respuesta;
    try {
      respuesta = await red.pedir('/api/historial', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        // Los envíos siguientes no lo mandan: ya se resolvió en el primero.
        body: JSON.stringify({ eventos: envio, ...(i === 0 ? { catalogo } : {}) }),
        // Más generoso que el resto: acá viaja un evento entero con todas
        // sus ventas, y del otro lado se insertan de una.
        espera: 30_000,
      });
    } catch (err) {
      return {
        ok: false,
        mensaje: red.esFalloDeRed(err)
          ? `Se cortó la conexión. Subieron ${total.eventos} de ${turnos.length} evento(s); volvé a intentar y sigue desde ahí.`
          : 'No se pudo subir el historial.',
      };
    }

    const cuerpo = await respuesta.json().catch(() => null);
    if (!respuesta.ok) {
      return { ok: false, mensaje: cuerpo?.error ?? 'El servidor rechazó el historial.' };
    }

    total.eventos     += cuerpo.eventos ?? 0;
    total.ventas      += cuerpo.ventas ?? 0;
    total.items       += cuerpo.items ?? 0;
    total.movimientos += cuerpo.movimientos ?? 0;
    if (i === 0) total.catalogo = cuerpo.catalogo;

    alAvanzar?.({ hechos: i + 1, total: envios.length });
  }

  /* Se anota recién al terminar todo. Si se anotara por envío, una
     subida cortada a mitad quedaría marcada como hecha y la mitad que
     faltaba no se subiría nunca. */
  await db.guardarConfig(CLAVE_HECHO, {
    en: new Date().toISOString(),
    ...total,
  });

  return { ok: true, resumen: total };
}
