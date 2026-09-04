/* ============================================================
   EVENTOS-REMOTOS.JS — Unirse al evento que ya está en curso
   ------------------------------------------------------------
   La Fase 3c. Un segundo notebook llega a la mesa a mitad de la tocata,
   inicia sesión y se une al evento abierto del sello en vez de abrir uno
   propio.

   Que abriera el suyo no es un detalle estético: serían dos arqueos con
   dos efectivos iniciales, dos informes, y un cierre que no cuadra en
   ninguno de los dos porque la mitad de las ventas está en el otro.

   ------------------------------------------------------------
   Unirse es TRES cosas, y en este orden
   ------------------------------------------------------------
     1. Vaciar la bandeja y traer el catálogo. Sin catálogo, el evento
        que baja habla de variantes que este equipo no tiene: la caja
        aparecería vacía y el conteo del cierre no podría existir.
     2. Traer el evento abierto.
     3. Guardarlo tal cual, sin tocar nada más.

   El orden importa por lo mismo que en catalogo-remoto.js: el paso 1 es
   el que exige que no queden operaciones sin subir, y ese es el único
   momento en que este equipo puede estar en desacuerdo con el servidor.

   ------------------------------------------------------------
   No se une un equipo que ya tiene su propio evento abierto
   ------------------------------------------------------------
   Dos eventos abiertos en la misma base romperían turnos.turnoAbierto(),
   que devuelve el primero que encuentra: la app entraría a vender en
   cualquiera de los dos, sin decir en cuál. Así que se rechaza y se
   explica. Si el equipo ya está en ESE evento, unirse es traerlo de
   nuevo, que es inofensivo y sirve para refrescar lo que se sumó.

   ------------------------------------------------------------
   Guardar el evento NO deja operación en la bandeja
   ------------------------------------------------------------
   Igual que la fusión del catálogo: esto no es una decisión de este
   equipo, es la copia de una ajena que ya está anotada del otro lado. Si
   dejara operación, unirse a un evento sería contarle al servidor que se
   abrió — y ese EVENTO_ABIERTO, aplicado sobre el evento real, no
   rompería nada (el upsert solo rellena) pero estaría mintiendo sobre
   quién lo abrió y cuándo.
   ============================================================ */

import * as db from './db.js';
import * as red from './red.js';
import * as sesion from './sesion.js';
import * as turnos from './turnos.js';
import * as catalogoRemoto from './catalogo-remoto.js';

/* ------------------------------------------------------------
   ¿Hay un evento abierto del otro lado?
   ------------------------------------------------------------
   Solo pregunta; no escribe nada. La usa la pantalla de Eventos al
   dibujarse, así que falla en silencio: sin señal esto no se puede
   contestar, y sin señal es el estado que esta app está hecha para
   aguantar.

   Devuelve { ok: true, evento } —con evento en null si no hay ninguno—
   o { ok: false, mensaje }.
   ------------------------------------------------------------ */
export async function eventoAbierto() {
  const laLlave = await sesion.token();
  if (!laLlave) return { ok: false, mensaje: 'Este equipo no tiene sesión iniciada.' };

  let respuesta;
  try {
    respuesta = await red.pedir('/api/eventos', {
      headers: { authorization: `Bearer ${laLlave}` },
    });
  } catch (err) {
    return {
      ok: false,
      sinSenal: red.esFalloDeRed(err),
      mensaje: red.esFalloDeRed(err)
        ? 'Sin conexión: no se pudo preguntar por el evento del sello.'
        : 'No se pudo preguntar por el evento del sello.',
    };
  }

  /* Se consume el cuerpo siempre, aunque la respuesta sea un error: ver
     la advertencia de red.js sobre el temporizador que no se cancela. */
  const cuerpo = await respuesta.json().catch(() => null);

  if (!respuesta.ok) {
    return { ok: false, mensaje: cuerpo?.error ?? 'El servidor no pudo contestar.' };
  }
  return { ok: true, evento: cuerpo?.evento ?? null };
}


/* ------------------------------------------------------------
   Unirse
   ------------------------------------------------------------
   Devuelve { ok, turno, catalogo } o { ok: false, mensaje }. No lanza:
   esto lo dispara un botón y lo que hace falta es un texto para mostrar.
   ------------------------------------------------------------ */
export async function unirse() {
  const laLlave = await sesion.token();
  if (!laLlave) return { ok: false, mensaje: 'Hay que iniciar sesión primero.' };

  /* Se pregunta ANTES de bajar nada. Si este equipo ya tiene su propio
     evento abierto, no hay nada que traer y bajar el catálogo encima
     sería trabajo hecho para nada. */
  const mio = await turnos.turnoAbierto();

  const remoto = await eventoAbierto();
  if (!remoto.ok) return { ok: false, mensaje: remoto.mensaje };
  if (!remoto.evento) {
    return { ok: false, mensaje: 'El sello no tiene ningún evento abierto.' };
  }
  if (mio && mio.id !== remoto.evento.id) {
    return {
      ok: false,
      mensaje: `Este equipo tiene su propio evento abierto («${mio.title}»). `
        + 'Ciérralo antes de unirte al del sello: dos eventos abiertos a la vez '
        + 'serían dos arqueos para la misma tocata.',
    };
  }

  /* El catálogo primero (ver la cabecera). Si falla, se corta acá: un
     evento sin el catálogo que nombra es una caja vacía, y es mejor no
     entrar que entrar a algo que no se puede vender. */
  const catalogo = await catalogoRemoto.bajar();
  if (!catalogo.ok) return { ok: false, mensaje: catalogo.mensaje };

  /* Se pide otra vez, y no es de más: entre la primera pregunta y ahora
     pasó una subida entera y una bajada de catálogo. En ese rato el
     evento pudo haberse cerrado desde la otra caja, y unirse a un evento
     cerrado dejaría a este equipo vendiendo dentro de un arqueo que ya
     se hizo. */
  const alDia = await eventoAbierto();
  if (!alDia.ok) return { ok: false, mensaje: alDia.mensaje };
  if (!alDia.evento || alDia.evento.id !== remoto.evento.id) {
    return { ok: false, mensaje: 'El evento se cerró mientras se traía el catálogo.' };
  }

  /* Y se estampa con el sello al que este equipo está unido (§11.3.e).
     Acá no hay duda posible sobre de quién es: acaba de bajar de esa
     cuenta. Sin el estampado, un evento traído de un sello y un evento
     abierto acá se verían iguales el día que este equipo mire un
     respaldo restaurado. */
  const turno = fundirEvento(await db.obtener(db.STORES.TURNOS, alDia.evento.id), alDia.evento);
  turno.selloId = await sesion.selloId();
  await db.guardar(db.STORES.TURNOS, turno);

  return { ok: true, turno, catalogo: catalogo.resumen };
}


/* Lo que se guarda: el evento del servidor, con lo de acá por debajo.
   ------------------------------------------------------------
   Casi siempre no hay nada de acá y esto es una copia. El caso que
   justifica la fusión es volver a unirse al MISMO evento —para ver lo
   que la otra caja sumó—, y ahí lo local puede tener campos que el
   servidor no manda porque no los tiene todavía.

   Los campos del cierre se conservan desde el lado local por eso mismo:
   /api/eventos devuelve el abierto, así que los manda en null. Si el
   null pisara, un evento que este equipo ya cerró y todavía no subió
   perdería su conteo. */
function fundirEvento(local, remoto) {
  if (!local) return { ...remoto };
  return {
    ...local,
    ...remoto,
    closedAt: local.closedAt ?? remoto.closedAt ?? null,
    countedCash: local.countedCash ?? remoto.countedCash ?? null,
    difference: local.difference ?? remoto.difference ?? null,
    closingStock: local.closingStock ?? remoto.closingStock ?? null,
  };
}
