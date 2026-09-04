/* ============================================================
   HISTORIAL.JS — Cargar un evento a la cuenta
   ------------------------------------------------------------
   Un notebook que estuvo cobrando durante meses tiene adentro eventos
   reales que el servidor no conoce. Esto es lo que los sube.

   ------------------------------------------------------------
   ES UNA TRANSICIÓN, no una función del producto (§11.2)
   ------------------------------------------------------------
   Existe para rescatar lo que se hizo antes de que hubiera cuenta.
   Desde que la hay, un evento sube solo: la bandeja de salida escribe
   su EVENTO_ABIERTO en la misma transacción que el evento (§4.5) y el
   motor de envío la vacía sin que nadie apriete nada.

   Lo que queda para este archivo es el pasado —los eventos anteriores
   al login obligatorio— y el presente incómodo: un evento cuya
   operación se perdió antes de que la bandeja existiera. Cuando no
   queden equipos con historial sin subir, este archivo sobra. Vale
   saberlo para no construirle encima.

   ------------------------------------------------------------
   DE A UN EVENTO, y no "subir todo" (§11.3.e)
   ------------------------------------------------------------
   Hubo un botón que subía el historial entero, con su oferta y su
   "ahora no". Se partió en una acción por fila de la lista de eventos,
   y el cambio no es de comodidad: la pantalla principal pasó a ser la
   de la CUENTA, con lo local etiquetado LOCAL (js/vista-eventos.js).
   Ahí cada evento dice si llegó o no llegó, y el que no llegó se sube
   desde su propia fila. Un botón único que decía "subir todo" no podía
   contestar la pregunta que uno tiene: ¿cuál falta?

   ------------------------------------------------------------
   Un evento no se sube a una cuenta que no es la suya
   ------------------------------------------------------------
   Desde 4b cada evento se estampa con su sello al nacer
   (turnos.abrirTurno). Si este equipo está en otra cuenta, ese evento
   NO sube: sería regalarle a un sello las ventas de otro. Es el caso
   que llega por un respaldo .json restaurado en la máquina equivocada
   (§4.22), y se contesta acá porque acá es donde se subiría.

   Los eventos sin estampa —los de antes de este cambio— sí suben: "no
   se sabe de quién es" se lee como "de quien esté entrando ahora", que
   es la verdad de la época en que este equipo no pertenecía a nadie.

   ------------------------------------------------------------
   Reintentar es inocuo
   ------------------------------------------------------------
   Todo entra en el servidor con ON CONFLICT DO NOTHING, así que una
   subida cortada a mitad se retoma sin duplicar nada y sin pisar lo que
   allá ya estuviera. Por eso el botón se puede apretar de nuevo sin
   pensarlo dos veces.
   ============================================================ */

import * as db from './db.js';
import * as red from './red.js';
import * as sesion from './sesion.js';
import * as envio from './envio.js';

/* El catálogo viaja UNA vez y el servidor decide si lo acepta: si el
   sello ya tiene catálogo lo ignora, porque hay un solo stock físico y
   dos equipos importándolo dejarían todo duplicado con el mismo nombre
   y distinto id (§4.21). Esta clave recuerda que esa pregunta ya se
   contestó, para no mandar el catálogo entero colgando de cada evento.

   'historialImportado' es la marca del botón viejo, el que subía todo
   junto. Se sigue LEYENDO —y no se escribe nunca más— porque un equipo
   que ya lo usó ya mandó su catálogo: sin esto volvería a mandarlo con
   el primer evento que suba. */
const CLAVE_CATALOGO = 'catalogoImportado';
const CLAVE_HECHO_VIEJA = 'historialImportado';

/* Hubo acá un resumenLocal() que contaba lo que hay en este equipo, para
   que el panel de Configuración lo pusiera al lado de los números del
   servidor. Se fue con el botón de "subir el historial": esos conteos ya
   los da exportar.resumenDatos(), que es de quien son —lo que hay
   guardado— y no de este archivo, que es el que sube. */

async function catalogoYaResuelto() {
  return Boolean(await db.leerConfig(CLAVE_CATALOGO))
      || Boolean(await db.leerConfig(CLAVE_HECHO_VIEJA));
}

/* ------------------------------------------------------------
   ¿Este evento se puede cargar a la cuenta que está entrando?
   ------------------------------------------------------------
   Se pregunta desde la pantalla para poder DECIRLO en la fila, en vez
   de que el botón exista y falle al apretarlo. La comprobación se
   repite igual adentro de subirEvento: una guarda de interfaz es
   comodidad, no una garantía.
   ------------------------------------------------------------ */
export function esDeOtraCuenta(turno, selloActual) {
  return Boolean(turno?.selloId && selloActual && turno.selloId !== selloActual);
}

/* ------------------------------------------------------------
   Armar el bloque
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

/* ------------------------------------------------------------
   Cargar UN evento
   ------------------------------------------------------------
   Devuelve { ok, resumen } o { ok: false, mensaje }. No lanza: esto lo
   dispara un botón de una fila y lo que hace falta es un texto para
   mostrar ahí mismo.
   ------------------------------------------------------------ */
export async function subirEvento(turnoId) {
  const laLlave = await sesion.token();
  if (!laLlave) return { ok: false, mensaje: 'Hay que iniciar sesión primero.' };

  const turno = await db.obtener(db.STORES.TURNOS, turnoId);
  if (!turno) return { ok: false, mensaje: 'Ese evento ya no está en este equipo.' };

  const selloActual = await sesion.selloId();
  if (esDeOtraCuenta(turno, selloActual)) {
    return {
      ok: false,
      mensaje: 'Este evento es de otra cuenta y no se puede cargar acá. '
        + 'Se carga desde un equipo del sello que lo hizo.',
    };
  }

  /* Antes de mandar nada, se vacía la bandeja de salida. El orden
     importa y no es cosmético.

     Un cambio de stock sube como DELTA ("+2") y esta carga manda el
     stock ABSOLUTO ("hay 12"), que es la foto de ahora e incluye ese
     +2. Si la foto llegara primero, el delta se sumaría encima y
     quedarían 14. Al revés no: el delta se aplica contra una variante
     que el servidor todavía no tiene, no encuentra a quién sumarle, y
     la foto que llega después trae el número bueno.

     Si el drenaje falla, se sigue igual. Casi siempre falla por lo mismo
     que va a hacer fallar a la carga —no hay señal—, y trabarla por
     precaución sería cambiar un riesgo raro por uno seguro. */
  try {
    await envio.sincronizar();
  } catch {
    // Sin señal no hay nada que drenar; la carga va a decirlo sola.
  }

  /* El catálogo va colgado del PRIMER evento que cargue este equipo, y
     de ninguno más. El servidor decide si lo acepta (ver arriba). */
  const mandarCatalogo = !(await catalogoYaResuelto());
  const catalogo = mandarCatalogo ? {
    bandas:    await db.obtenerTodos(db.STORES.BANDAS),
    productos: await db.obtenerTodos(db.STORES.PRODUCTOS),
    variantes: await db.obtenerTodos(db.STORES.VARIANTES),
  } : null;

  let respuesta;
  try {
    respuesta = await red.pedir('/api/historial', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${laLlave}` },
      body: JSON.stringify({
        eventos: [await armarEvento(turno)],
        ...(catalogo ? { catalogo } : {}),
      }),
      // Más generoso que el resto: acá viaja un evento entero con todas
      // sus ventas, y del otro lado se insertan de una.
      espera: 30_000,
    });
  } catch (err) {
    return {
      ok: false,
      mensaje: red.esFalloDeRed(err)
        ? 'Sin conexión: el evento no se pudo cargar. Volvé a intentar con señal.'
        : 'No se pudo cargar el evento.',
    };
  }

  /* Se consume el cuerpo siempre, aunque la respuesta sea un error: ver
     la advertencia de red.js sobre el temporizador que no se cancela. */
  const cuerpo = await respuesta.json().catch(() => null);
  if (!respuesta.ok) {
    return { ok: false, mensaje: cuerpo?.error ?? 'El servidor rechazó el evento.' };
  }

  if (mandarCatalogo && cuerpo?.catalogo && cuerpo.catalogo !== 'no-enviado') {
    await db.guardarConfig(CLAVE_CATALOGO, { en: new Date().toISOString(), resultado: cuerpo.catalogo });
  }

  /* Y queda estampado: de acá en adelante este evento es de esta cuenta
     y de ninguna otra (§11.3.e). Se escribe con db.guardar directo, sin
     pasar por turnos.js, porque NO deja operación en la bandeja: el
     sello no es un dato que el servidor tenga que recibir —allá sale del
     token (§4.11)— sino la anotación de este equipo sobre a quién le
     entregó el evento.

     Solo si no tenía. Un evento ya estampado está resuelto, y pisarlo
     sería justamente la puerta que la estampa cierra. */
  if (!turno.selloId && selloActual) {
    await db.guardar(db.STORES.TURNOS, { ...turno, selloId: selloActual });
  }

  return {
    ok: true,
    resumen: {
      eventos: cuerpo?.eventos ?? 0,
      ventas: cuerpo?.ventas ?? 0,
      items: cuerpo?.items ?? 0,
      movimientos: cuerpo?.movimientos ?? 0,
      catalogo: cuerpo?.catalogo ?? 'no-enviado',
    },
  };
}
