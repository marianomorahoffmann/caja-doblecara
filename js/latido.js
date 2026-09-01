/* ============================================================
   LATIDO.JS — Cómo está este equipo, contado al servidor
   ------------------------------------------------------------
   Cada tanto, un equipo con sesión iniciada avisa que sigue vivo y cómo
   está: qué versión corre, cuánto espacio le queda, cuántas operaciones
   no logró subir y cómo le fue al diagnóstico.

   No sirve para nada acá adentro. Sirve del otro lado: es la revisión de
   antes de salir a un evento, leída desde el celular (SINCRONIZACION.md
   §4.25). "Las dos cajas están al día, la de la barra tiene la versión
   vieja y le quedan 200 MB" es lo que uno quiere saber el sábado a las
   siete, no el domingo a las tres de la mañana.

   ------------------------------------------------------------
   Por qué es una petición aparte y no un campo en /api/operaciones
   ------------------------------------------------------------
   Porque el equipo que más hace falta mirar es justo el que NO tiene
   nada para subir. /api/operaciones solo habla cuando hay cola; con el
   estado colgado de ahí, un notebook al día y un notebook muerto se
   verían igual: los dos callados.

   Que las otras peticiones también toquen 'visto_en' no sobra ni se
   contradice con esto. Lo que dice "hace cuánto se lo vio" es lo último
   que pasó, sea un latido o una venta; el latido es lo que cubre el
   silencio.

   ------------------------------------------------------------
   No corre el diagnóstico: lee el último
   ------------------------------------------------------------
   Rehacer los siete chequeos cada cinco minutos sería registrar el
   service worker de nuevo, volver a medir el espacio y —lo más
   absurdo— preguntar por red si el servidor responde, adentro de una
   petición que ya llegó al servidor.

   Por eso mismo el séptimo chequeo se descarta antes de reportar. Si
   este equipo arrancó sin señal, ese chequeo quedó en "el servidor no
   responde", y mandarlo tal cual sería contarle al servidor una
   advertencia que la propia llegada del mensaje desmiente. Los otros
   seis contestan la pregunta que sí vale: ¿aguanta un evento sin señal?

   ------------------------------------------------------------
   Fallar es normal y no se anuncia
   ------------------------------------------------------------
   Un latido perdido no es un problema: es un equipo sin señal, o sea el
   estado que esta app está hecha para aguantar. No hay reintento, no hay
   espera creciente y no hay cartel — en cinco minutos se manda otro, y
   el que se perdió no tenía nada que nadie extrañe.

   Es toda la diferencia con envio.js, que insiste porque lo que lleva
   son ventas. Acá lo que viaja es "estoy bien", y un "estoy bien" viejo
   no vale la pena reintentarlo: vale la pena reemplazarlo.

   El 401 tampoco se anuncia, aunque signifique algo serio (este equipo
   fue revocado). Lo dice envio.js, que habla del mismo token: dos avisos
   distintos del mismo hecho es peor que uno.
   ============================================================ */

import * as red from './red.js';
import * as sesion from './sesion.js';
import * as envio from './envio.js';
import * as dispositivo from './dispositivo.js';
import * as diagnostico from './diagnostico.js';
import * as operaciones from './operaciones.js';

/* Cinco minutos. El envío va cada quince segundos porque lleva ventas, y
   cada una que espera es plata que por ahora solo existe en un notebook.
   Esto lleva un estado que se mira antes de salir: que diga "visto hace
   tres minutos" en vez de "hace veinte segundos" no cambia ninguna
   decisión, y a quince segundos serían 240 peticiones por hora por
   equipo para una pantalla que casi nunca está abierta. */
const INTERVALO = 5 * 60_000;

let temporizador = null;
let latiendo = false;

/* ------------------------------------------------------------
   Qué se cuenta
   ------------------------------------------------------------ */

/* El diagnóstico, resumido a lo que se lee de un vistazo: cuántos
   chequeos dieron bien y cuáles no, con su nombre.

   Va el resumen y no la lista entera porque los 'detalle' son párrafos
   escritos para la pantalla de Configuración — explican qué hacer en
   ESTE equipo, que es justamente lo que no se puede hacer desde un
   celular a treinta cuadras. Lo que sirve allá es cuál falló.

   Null si nunca corrió: es un dato que todavía no existe, y decir cero
   problemas sería inventar que está todo bien. */
function resumenDeChequeos() {
  const todos = (diagnostico.ultimoResultado() ?? []).filter(Boolean);
  if (todos.length === 0) return null;

  const checks = todos.filter((c) => c.id !== 'servidor' && c.estado !== 'pending');
  if (checks.length === 0) return null;

  const cuantos = (estado) => checks.filter((c) => c.estado === estado).length;

  return {
    ok: cuantos('ok'),
    warn: cuantos('warn'),
    error: cuantos('error'),
    problemas: checks
      .filter((c) => c.estado !== 'ok')
      .map((c) => ({ id: c.id, estado: c.estado, titulo: c.titulo })),
  };
}

async function comoEsta() {
  const sinc = envio.verEstado();

  return {
    /* El reloj de ESTE equipo. El servidor anota el suyo aparte
       ('visto_en'), y tener los dos es lo que delata un equipo con la
       hora mal puesta — que es la explicación de por qué sus ventas
       aparecen fuera de orden en un informe cronológico. */
    en: new Date().toISOString(),
    instalada: dispositivo.estaInstalada(),
    espacio: await dispositivo.espacio(),

    /* Se cuenta en la base y no se toma de envio.verEstado(), que lleva
       la foto de su última pasada. Es una consulta que no cuesta nada y
       este número es el de ahora. */
    pendientes: await operaciones.cuantasPendientes(),

    /* Lo único de todo el latido que es una alarma: la cola trabada.
       Significa que el servidor rechazó algo de este equipo y que el
       contador de arriba no va a bajar solo. */
    trabada: sinc.ultimoError,
  };
}

/* ------------------------------------------------------------
   Un latido
   ------------------------------------------------------------
   Devuelve true si llegó. Nadie mira el resultado salvo el reloj.
   ------------------------------------------------------------ */
export async function latir() {
  // Guarda de re-entrada, como toda acción asincrónica de esta app.
  if (latiendo) return false;
  latiendo = true;

  try {
    const laLlave = await sesion.token();
    // Solo reportan los equipos con sesión iniciada (§4.25): un contador
    // de curiosos que abrieron la URL pública es ruido.
    if (!laLlave) return false;

    const respuesta = await red.pedir('/api/latido', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${laLlave}`,
      },
      body: JSON.stringify({
        version: await dispositivo.versionDeLaApp(),
        plataforma: navigator.userAgentData?.platform ?? navigator.platform ?? null,
        chequeos: resumenDeChequeos(),
        ...(await comoEsta()),
      }),
      /* Corta y sin reintento. Si el servidor tarda más que esto, el
         latido siguiente ya está cerca y va a llevar algo más fresco. */
      espera: 8_000,
    });

    /* Se consume el cuerpo aunque no interese lo que dice: ver la
       advertencia en red.js. Es un {ok:true} de veinte bytes. */
    await respuesta.json().catch(() => null);
    return respuesta.ok;
  } catch {
    /* Sin señal, con el servidor caído, con el token revocado: los tres
       terminan acá y los tres se callan. Ver el encabezado. */
    return false;
  } finally {
    latiendo = false;
  }
}

/* ------------------------------------------------------------
   El reloj
   ------------------------------------------------------------ */

export function arrancar() {
  if (temporizador) return;   // memoizado, igual que el motor de envío

  /* setInterval y no una cadena de setTimeout como en envio.js, y la
     diferencia es a propósito: allá cada espera depende de cómo fue la
     anterior (la espera creciente), acá no hay nada que se adapte. Un
     latido que falla no cambia cuándo toca el próximo. */
  temporizador = setInterval(latir, INTERVALO);

  /* Uno enseguida, para que un equipo recién abierto aparezca en el
     panel ahora y no dentro de cinco minutos. Y otro al entrar, por lo
     mismo: lo primero que se quiere ver después de un login es el equipo
     ahí. */
  sesion.alCambiar(() => { latir(); });
  latir();
}
