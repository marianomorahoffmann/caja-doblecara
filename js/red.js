/* ============================================================
   RED.JS — La única puerta a la red
   ------------------------------------------------------------
   Todo pedido que salga de esta app pasa por acá. No es una regla de
   estilo: acá viven los tiempos de espera, los reintentos y —lo que
   los hace probables— la perilla que simula una red mala.

   Es el mismo principio que db.js aplica a IndexedDB. Una sola puerta
   significa que la política de red se decide en un archivo, y que
   simular una conexión pésima es tocarle una perilla al código que ya
   corre en producción, no montar un mundo paralelo que se parece.

   ------------------------------------------------------------
   LA PERILLA
   ------------------------------------------------------------
   Se activa por parámetro en la URL:

     ?red=off           sin conexión
     ?red=lenta         cada petición tarda varios segundos
     ?red=intermitente  falla una de cada tres
     ?red=corta         la petición LLEGA pero la respuesta se pierde

   Por la URL y no por una tecla escondida, porque un parámetro NO
   SOBREVIVE A UNA RECARGA. Una combinación de teclas se puede quedar
   activada sin que nadie se entere; esto se muere solo. No hay forma de
   llegar a un evento con el modo de prueba encendido — y de paso, la
   app instalada arranca desde el start_url del manifest, que no lo
   lleva. (SINCRONIZACION.md §7.)

   El importante de los cuatro es 'corta'. Los otros tres fallan ANTES
   de que el servidor se entere, o sea que no pasó nada del otro lado;
   'corta' deja que la petición se procese entera y recién ahí tira la
   respuesta a la basura. Es el único que prueba de verdad la
   idempotencia: el servidor aplicó la operación, el equipo cree que
   falló, y va a reintentar. Si esa segunda vez duplica algo, está mal.
   ============================================================ */

/* Cuánto se espera por una respuesta antes de darla por perdida.

   Diez segundos parece mucho para un chequeo de salud, y lo es para un
   servidor sano — el nuestro contesta en menos de tres. El número está
   puesto para el caso incómodo: la base de Neon se suspende sola cuando
   nadie la usa, y la primera consulta después de eso paga el despertar.
   Con un tiempo corto, ese despertar se reportaría como "el servidor no
   responde", que es una alarma falsa. Y una alarma falsa en el panel que
   existe para avisar de problemas reales es peor que esperar. */
const ESPERA_POR_DEFECTO = 10_000;

/* ------------------------------------------------------------
   El modo de prueba
   ------------------------------------------------------------
   Se lee UNA vez, al cargar el módulo. Leerlo en cada pedido no
   agregaría nada: la URL no cambia sin recargar, y recargar vuelve a
   pasar por acá.
   ------------------------------------------------------------ */

const MODOS = ['off', 'lenta', 'intermitente', 'corta'];

const modo = (() => {
  try {
    const pedido = new URLSearchParams(location.search).get('red');
    // Un valor que no es ninguno de los cuatro se ignora en vez de
    // fallar: un typo en la URL no puede dejar la app sin red.
    return MODOS.includes(pedido) ? pedido : null;
  } catch {
    return null;
  }
})();

// Para que quien quiera pueda decirlo en pantalla. Devuelve null cuando
// la red es la de verdad, que es lo normal.
export const modoDePrueba = () => modo;

// Cuántos pedidos van, para que 'intermitente' pueda fallar uno de cada
// tres de forma predecible. Con Math.random() la misma prueba daría
// distinto cada vez, que es justo lo que no se quiere de una prueba.
let contadorDePedidos = 0;

/* Un fallo de red se ve SIEMPRE igual, venga de la perilla o de la
   realidad: un TypeError, que es lo que fetch tira cuando no hay a
   quién hablarle. Inventar un error propio haría que el código de
   arriba pudiera distinguir la simulación de lo real, y entonces la
   simulación no probaría nada. */
const falloDeRed = () => new TypeError('Failed to fetch');

const dormir = (ms) => new Promise((listo) => setTimeout(listo, ms));

/* ------------------------------------------------------------
   pedir — el único fetch de la aplicación
   ------------------------------------------------------------ */
export async function pedir(ruta, { espera = ESPERA_POR_DEFECTO, ...opciones } = {}) {
  contadorDePedidos += 1;

  if (modo === 'off') throw falloDeRed();
  if (modo === 'lenta') await dormir(3000);
  if (modo === 'intermitente' && contadorDePedidos % 3 === 0) throw falloDeRed();

  /* AbortSignal.timeout corta el pedido solo. Sin esto, un servidor que
     acepta la conexión y después se queda callado deja la promesa
     colgada para siempre, y con ella la cola de envío entera.

     ⚠️ QUIEN LLAMA TIENE QUE CONSUMIR EL CUERPO, aunque no le interese
     lo que dice (un .json() alcanza). Este temporizador NO se puede
     cancelar: sigue armado hasta que vence, y si a esa altura el cuerpo
     todavía no se leyó, aborta la respuesta. La petición ya se procesó
     del otro lado, así que no se pierde nada — pero deja un
     'net::ERR_ABORTED' en la consola por cada llamada que salió bien.
     Un error falso cada cinco minutos es la mejor forma de que nadie
     mire la consola el día que haya uno de verdad.

     No se arregla acá cancelando el temporizador al llegar las
     cabeceras: fetch resuelve con las cabeceras, así que eso dejaría un
     cuerpo que se corta a mitad esperando para siempre, que es peor. */
  const respuesta = await fetch(ruta, { ...opciones, signal: AbortSignal.timeout(espera) });

  /* 'corta' va DESPUÉS del await a propósito: el servidor ya recibió y
     ya procesó. Lo que se simula no es que el pedido no llegue, sino
     que la respuesta se pierda en el camino de vuelta — que es el caso
     peligroso, porque el equipo va a reintentar algo que allá ya pasó. */
  if (modo === 'corta') throw falloDeRed();

  return respuesta;
}

/* ¿Este error es "no hubo red" o "el servidor contestó que no"?
   ------------------------------------------------------------
   La distinción es la que sostiene toda la sincronización. Un fallo de
   red se reintenta; un rechazo del servidor no —reintentar un 400 es
   pedir el mismo error para siempre.

   Que esto se pueda contestar es exactamente lo que compró la regla del
   service worker de la Fase 0. Si /api/* se cacheara, un pedido sin
   señal devolvería el 503 que sw.js fabrica: una respuesta HTTP con
   apariencia de venir del servidor. Al no interceptarlo, sin señal falla
   como falla la red de verdad y esta función puede contestar. */
export const esFalloDeRed = (err) =>
  err instanceof TypeError || err?.name === 'TimeoutError' || err?.name === 'AbortError';

/* ------------------------------------------------------------
   GET /api/salud
   ------------------------------------------------------------
   El único endpoint que existe hoy. Devuelve lo que contestó el
   servidor, o null si no contestó nadie.

   No lanza: quien pregunta por la salud del servidor quiere una
   respuesta, no una excepción que atajar. La diferencia entre "no hay
   servidor" y "el servidor dice que su base está caída" está en el
   valor devuelto, no en cómo termina la llamada.
   ------------------------------------------------------------ */
export async function salud() {
  try {
    const respuesta = await pedir('/api/salud');
    if (!respuesta.ok) return null;
    return await respuesta.json();
  } catch {
    /* Se traga el error a propósito y no lo registra: sin señal esto
       falla en cada arranque, y llenar la consola de errores esperados
       es la forma más segura de que nadie mire la consola. */
    return null;
  }
}
