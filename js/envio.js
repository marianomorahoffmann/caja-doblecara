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
   'ultimoError' es lo único que explica por qué un número no baja.

   'bloqueo' es la parte que no se arregla esperando, y por eso está
   aparte del texto: una cola trabada no es un error más, es una deuda
   que alguien tiene que terminar (§11.3.a). Lleva de qué clase es
   —'rechazo' o 'sesion'— y, cuando el servidor supo decirlo, CUÁL es la
   operación que sobra, para que la pantalla pueda ofrecer sacarla en vez
   de pedirle a alguien que adivine. */
const estado = {
  pendientes: 0,
  ultimaSubida: null,   // ISO de la última vez que subió algo
  ultimoError: null,    // texto para mostrar, o null
  bloqueo: null,        // { clase, mensaje, operacion } o null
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
        const rechazo = await explicarRechazo(respuesta, lote);
        estado.ultimoError = rechazo.mensaje;
        estado.bloqueo = rechazo.bloqueo;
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
      estado.bloqueo = null;
      avisar();
    }

    /* La bandeja quedó vacía: si había algo trabado, ya no está. Se
       limpia acá y no en el catch porque un fallo de red no destraba
       nada — deja todo como estaba, esperando señal. */
    estado.bloqueo = null;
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
   no se va a arreglar solo". Devuelve { mensaje, bloqueo }: el mensaje
   es para el panel de Configuración y el bloqueo es para la pantalla
   principal, que es donde una deuda tiene que verse (§11.3.a). */
async function explicarRechazo(respuesta, lote) {
  const cuerpo = await respuesta.json().catch(() => null);

  if (respuesta.status === 401) {
    /* Un equipo revocado, o una sesión que ya no vale. No hay nada que
       esta pantalla pueda hacer —el token lo emite el servidor— pero
       tampoco se arregla solo, así que cuenta como bloqueo: si no se
       mostrara, el contador de "sin subir" quedaría creciendo para
       siempre sin explicación. */
    const mensaje = 'La sesión de este equipo ya no vale. Hay que volver a iniciar sesión.';
    return { mensaje, bloqueo: { clase: 'sesion', mensaje, operacion: null } };
  }
  if (respuesta.status === 429) {
    return { mensaje: null, bloqueo: null };   // hay que esperar, y la espera creciente ya lo hace
  }
  if (respuesta.status >= 500) {
    return { mensaje: null, bloqueo: null };   // problema del servidor: se reintenta, no hay nada que hacer acá
  }

  /* Un 400 es distinto de todos los demás: significa que ESTE equipo
     mandó algo que el servidor no acepta, o sea un error nuestro. No se
     arregla esperando, y reintentar para siempre dejaría la cola
     trabada — y las operaciones suben en orden, así que detrás de esa
     se queda todo lo demás.

     ACÁ NO SE DESCARTA NADA, y eso no cambió: descartar en silencio
     sería perder una venta sin que nadie se entere, que es lo único que
     esta app no puede hacer. Lo que cambió es que la operación trabada
     deja de ser un texto y pasa a ser algo que se puede señalar: el
     servidor dice cuál es, y la pantalla principal la muestra con lo
     que dice adentro y ofrece sacarla. Sacarla es una decisión de una
     persona que la está leyendo, no del equipo (§11.3.a) — y lo que se
     pierde es el aviso, no la venta: el evento sigue acá y se carga
     entero desde su fila. */
  const indice = Number.isInteger(cuerpo?.indice) ? cuerpo.indice : null;
  const culpable = indice != null ? lote[indice] : null;

  const mensaje = `El servidor rechazó lo que este equipo mandó: ${cuerpo?.error ?? respuesta.status}. Las ventas están guardadas acá, pero no van a subir hasta que se corrija.`;
  return {
    mensaje,
    bloqueo: {
      clase: 'rechazo',
      mensaje: cuerpo?.error ?? `El servidor contestó ${respuesta.status}.`,
      /* Sin índice no hay a quién señalar —un rechazo que no vino de la
         validación por operación— y la pantalla lo dice así: se sabe que
         está trabada, no cuál la traba. */
      operacion: culpable
        ? { orden: culpable.orden, tipo: culpable.tipo, shiftId: culpable.shiftId ?? null, createdAt: culpable.createdAt }
        : null,
    },
  };
}

/* ------------------------------------------------------------
   Pedirle al SERVIDOR que drene lo suyo
   ------------------------------------------------------------
   Un lote vacío es la forma de decir "no tengo nada nuevo, pero aplicá
   lo que te quedó pendiente". El endpoint lo sabe atender desde la Fase
   3a, y hasta acá no lo usaba nadie: la capacidad estaba construida y
   sin conectar.

   Hace falta en un solo lugar, y es el que más duele. Del otro lado,
   aplicar el log puede quedar a medias sin que nada falle: si una
   sentencia rebota, la subida igual contesta que sí —son dos promesas
   de tamaños distintos (ver servidor/aplicar.mjs)— y si la cola es más
   larga que el techo de pasadas, lo que sobra espera a la próxima. En
   los dos casos las tablas del estado quedan atrasadas respecto del
   log, y el catálogo que entrega /api/catalogo es viejo.

   Ahí está el problema: bajar el catálogo PISA el stock local. Un
   equipo con la bandeja vacía cree que está al día, baja, y se lleva
   unidades de antes de la última venta del otro equipo — en silencio,
   que es la única forma en que esta app no puede equivocarse.

   Y no alcanzaba con sincronizar(): con la bandeja vacía no manda
   ninguna petición, así que no hay nada que dispare el drenaje del otro
   lado. Justo el caso en que hace falta.

   No se llama desde el reloj. Preguntarlo cada quince segundos sería
   una petición permanente para que casi siempre conteste cero; esto se
   pide cuando alguien va a bajar el catálogo, que es cuando importa.
   ------------------------------------------------------------ */
export async function drenarEnElServidor() {
  const laLlave = await sesion.token();
  if (!laLlave) return { ok: false };

  try {
    const respuesta = await red.pedir('/api/operaciones', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${laLlave}` },
      body: JSON.stringify({ operaciones: [] }),
      // Del otro lado puede haber cientos de operaciones esperando.
      espera: 30_000,
    });
    const cuerpo = await respuesta.json().catch(() => null);
    return { ok: respuesta.ok, aplicadas: cuerpo?.aplicadas ?? 0 };
  } catch {
    /* Sin señal no hay nada que pedir, y quien llama va a fallar solo
       en su propia petición un renglón más abajo, con un mensaje que
       habla de lo que la persona estaba haciendo. */
    return { ok: false };
  }
}

/* ------------------------------------------------------------
   Destrabar la cola
   ------------------------------------------------------------
   Saca de la bandeja la operación que el servidor no acepta, para que
   pueda pasar todo lo que quedó detrás. Lo aprieta una persona que
   acaba de leer qué dice esa operación, en la pantalla principal: el
   equipo nunca descarta por su cuenta (§11.3.a).

   Lo que se pierde es el AVISO, no el hecho. La venta, el movimiento o
   el cierre siguen guardados acá; lo que deja de viajar es la anotación
   que los contaba. El camino de vuelta es cargar el evento entero desde
   su fila (historial.subirEvento), que manda exactamente los mismos
   datos por el otro carril y entra con ON CONFLICT DO NOTHING.
   ------------------------------------------------------------ */
export async function destrabar(orden) {
  await operaciones.descartar([orden]);
  estado.bloqueo = null;
  estado.ultimoError = null;
  estado.pendientes = await operaciones.cuantasPendientes();
  avisar();
  // Y se vuelve a intentar enseguida: lo que uno quiere ver después de
  // destrabar es el contador bajando, no esperar al próximo ciclo.
  programar(0);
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
