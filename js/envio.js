/* ============================================================
   ENVIO.JS — El motor que vacía la bandeja de salida
   ------------------------------------------------------------
   Toma lo que operaciones.js fue anotando y lo sube. Corre solo, en
   segundo plano, y NUNCA bloquea la interfaz: cobrar no espera a que
   suba nada, y no puede.

   Esa es la regla de la que cuelga todo lo demás. Si vender tuviera que
   esperar al servidor, un evento sin señal sería un evento sin caja — y
   la app existe justamente para lo contrario.

   ------------------------------------------------------------
   Por qué se pregunta cada tanto en vez de subir al instante
   ------------------------------------------------------------
   Un temporizador que despierta cada quince segundos y mira si hay algo
   pendiente es una consulta a IndexedDB que cuesta nada. La alternativa
   —que ventas.js avise cuando escribe— haría que el dominio de las
   ventas conociera al de la sincronización, que es exactamente la clase
   de nudo que después no se puede desatar.

   Quince segundos de exposición es lo que se arriesga si el notebook
   muere justo ahí. Comparado con el estado anterior —donde se perdía el
   evento entero— es una mejora que no admite discusión.

   ------------------------------------------------------------
   La espera creciente
   ------------------------------------------------------------
   Si el servidor no contesta, insistir cada quince segundos no lo
   levanta: lo único que hace es gastar batería y —si el problema es que
   está sobrecargado— empujarlo más abajo. Cada fallo seguido espera más
   que el anterior, hasta cinco minutos. Un éxito vuelve a cero.
   ============================================================ */

import * as red from './red.js';
import * as sesion from './sesion.js';
import * as operaciones from './operaciones.js';

/* Cuánto se manda por vez. El servidor acepta hasta 500; se usa menos
   para que cada petición sea chica y rápida. Un lote gigante que falla
   por tiempo de espera se reintenta entero, y con lotes chicos lo que se
   reintenta es poco. */
const LOTE = 100;

// Cuando todo va bien.
const INTERVALO = 15_000;

/* La escalera de la espera creciente, en milisegundos. Termina en cinco
   minutos y se queda ahí: seguir subiendo llevaría a que un servidor que
   volvió hace media hora tarde otra media en ser descubierto. */
const ESPERAS = [15_000, 30_000, 60_000, 120_000, 300_000];

let temporizador = null;
let fallosSeguidos = 0;
/* La pasada que está en vuelo, si hay una. No es un booleano a
   propósito: ver sincronizar(). */
let enCurso = null;

/* Lo que el panel muestra. Se guarda acá y no se recalcula porque
   'ultimoError' es lo único que explica por qué un número no baja. */
const estado = {
  pendientes: 0,
  ultimaSubida: null,   // ISO de la última vez que subió algo
  ultimoError: null,    // texto para mostrar, o null
};

const oyentes = new Set();
export function alCambiar(fn) { oyentes.add(fn); return () => oyentes.delete(fn); }
const avisar = () => oyentes.forEach((fn) => fn());

export const verEstado = () => ({ ...estado });

/* ------------------------------------------------------------
   Una pasada
   ------------------------------------------------------------
   Sube todo lo que haya, de a lotes, hasta vaciar la bandeja o fallar.
   Devuelve true si terminó bien.
   ------------------------------------------------------------ */
export function sincronizar() {
  /* La guarda de re-entrada, igual que en toda acción asincrónica de
     esta app: dos pasadas a la vez subirían el mismo lote dos veces. No
     rompería nada —el servidor descarta duplicados— pero sí gastaría el
     doble de red por nada.

     Lo que devuelve cuando ya hay una en vuelo es LA PASADA QUE ESTÁ
     CORRIENDO, y no un false. La diferencia importa desde que alguien
     espera a que la bandeja quede vacía para hacer otra cosa
     (catalogo-remoto.js): con un false, ese llamador leía "no se pudo
     subir" cuando lo único que pasaba era que el reloj de acá arriba
     había despertado medio segundo antes. Un fallo intermitente que
     dependía de la hora exacta del click, que es la peor clase.

     Igual espera lo mismo que si la hubiera empezado él: es la misma
     pasada, y termina cuando termina. */
  if (enCurso) return enCurso;

  enCurso = unaPasada().finally(() => {
    enCurso = null;
    avisar();
  });
  return enCurso;
}

async function unaPasada() {
  try {
    const laLlave = await sesion.token();
    estado.pendientes = await operaciones.cuantasPendientes();

    /* Sin sesión no hay a dónde subir, y eso NO es un error: es un
       equipo que todavía no entró. La bandeja se sigue llenando y va a
       subir entera el día que alguien inicie sesión. */
    if (!laLlave) {
      estado.ultimoError = null;
      return true;
    }

    while (true) {
      const cola = await operaciones.pendientes();
      if (cola.length === 0) break;

      const lote = cola.slice(0, LOTE);

      const respuesta = await red.pedir('/api/operaciones', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${laLlave}`,
        },
        // 'orden' es la posición en la cola de este equipo y no viaja:
        // el orden oficial lo decide el servidor cuando recibe (§5.1).
        body: JSON.stringify({
          operaciones: lote.map(({ orden, ...operacion }) => operacion),
        }),
      });

      if (!respuesta.ok) {
        estado.ultimoError = await explicarRechazo(respuesta);
        return false;
      }

      /* Y si salió bien también se lee, aunque el número de aceptadas no
         se use para nada: el cuerpo sin consumir termina abortado por el
         temporizador de red.js (ver la advertencia de allá), y cada lote
         que sube bien dejaría un error en la consola. */
      await respuesta.json().catch(() => null);

      /* Recién ahora se borran, y solo las que se mandaron. Si el
         proceso muere entre la respuesta y este borrado, esas
         operaciones se vuelven a mandar en la próxima pasada y el
         servidor las descarta por id (§5.1). El orden es el que es
         porque el error tolerable es subir dos veces, no perder. */
        await operaciones.descartar(lote.map((o) => o.orden));

      estado.pendientes = await operaciones.cuantasPendientes();
      estado.ultimaSubida = new Date().toISOString();
      estado.ultimoError = null;
      avisar();
    }

    return true;
  } catch (err) {
    estado.ultimoError = red.esFalloDeRed(err)
      ? null   // sin señal no es un error que haya que anunciar: es el estado normal de un evento
      : 'No se pudo subir: ' + err.message;
    return false;
  }
}

/* Traduce un rechazo del servidor a algo que sirva leer.

   La distinción que importa es entre "esperá y volvé a intentar" y "esto
   no se va a arreglar solo". */
async function explicarRechazo(respuesta) {
  const cuerpo = await respuesta.json().catch(() => null);

  if (respuesta.status === 401) {
    return 'La sesión de este equipo ya no vale. Hay que volver a iniciar sesión.';
  }
  if (respuesta.status === 429) {
    return null;   // hay que esperar, y la espera creciente ya lo hace
  }
  if (respuesta.status >= 500) {
    return null;   // problema del servidor: se reintenta, no hay nada que hacer acá
  }

  /* Un 400 es distinto de todos los demás: significa que ESTE equipo
     mandó algo que el servidor no acepta, o sea un error nuestro. No se
     arregla esperando, y reintentar para siempre dejaría la cola
     trabada sin que nadie se entere.

     No se descarta la operación. Descartarla sería perder una venta en
     silencio, que es lo único que esta app no puede hacer. Se deja
     trabada y se dice por qué: el contador de "sin subir" no baja, el
     panel explica el motivo, y alguien lo puede arreglar. Un problema
     visible es mejor que un dato perdido. */
  return `El servidor rechazó lo que este equipo mandó: ${cuerpo?.error ?? respuesta.status}. Las ventas están guardadas acá, pero no van a subir hasta que se corrija.`;
}

/* ------------------------------------------------------------
   El reloj
   ------------------------------------------------------------ */

function programar(ms) {
  clearTimeout(temporizador);
  temporizador = setTimeout(ciclo, ms);
}

async function ciclo() {
  const salioBien = await sincronizar();

  if (salioBien) {
    fallosSeguidos = 0;
    programar(INTERVALO);
  } else {
    // Math.min y no un módulo: al llegar al último escalón se queda ahí.
    const espera = ESPERAS[Math.min(fallosSeguidos, ESPERAS.length - 1)];
    fallosSeguidos += 1;
    programar(espera);
  }
}

/* Arranca el motor. Se llama una vez, desde app.js.

   No se espera (await) a la primera pasada: si el servidor tarda diez
   segundos en contestar, el arranque de la app no tiene por qué mirar
   para otro lado mientras tanto. */
export function arrancar() {
  if (temporizador) return;   // memoizado: dos relojes subirían todo dos veces

  // Entrar dispara una pasada enseguida, en vez de esperar el ciclo: lo
  // primero que uno quiere ver después de iniciar sesión es el contador
  // bajando.
  sesion.alCambiar(() => programar(0));

  programar(0);
}
