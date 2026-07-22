/* ============================================================
   INSTALAR.JS — la oferta de instalar la app
   ------------------------------------------------------------
   Chrome avisa que la app se puede instalar disparando el evento
   'beforeinstallprompt'. Lo dispara UNA sola vez y muy temprano, asi
   que quien lo escucha es un script inline en el <head> de
   index.html: para cuando los modulos terminan de cargar, el evento
   ya paso. Ese script solo lo guarda en window.__eventoInstalacion.

   Este modulo es la puerta a ese evento guardado. Existe porque hay
   dos lugares que ofrecen instalar (la vista de Eventos y el panel de
   estado) y ninguno de los dos deberia saber como funciona esto por
   dentro. Ademas app.js importa a vista-eventos.js, asi que si la
   logica viviera en app.js la vista no podria usarla sin un import
   circular.

   No se puede llamar a prompt() por las nuestras: el navegador exige
   una interaccion real del usuario de por medio. Por eso el evento se
   guarda y se usa recien dentro del click.
   ============================================================ */

const suscriptores = new Set();

/* Hay dos momentos posibles y los dos importan: el evento pudo llegar
   ANTES de que este modulo cargara (queda en la variable global), o
   puede llegar despues (llega por el evento 'instalacion-disponible',
   que dispara el script del <head>). */
window.addEventListener('instalacion-disponible', () => {
  suscriptores.forEach((cb) => cb());
});

export function disponible() {
  return !!window.__eventoInstalacion;
}

/* Avisa cuando el estado cambia, para que quien muestre un boton lo
   pueda mostrar u ocultar. Devuelve una funcion para desuscribirse. */
export function alCambiar(cb) {
  suscriptores.add(cb);
  return () => suscriptores.delete(cb);
}

/* Abre el dialogo del navegador. Devuelve true si el usuario acepto.

   El evento sirve una sola vez: usado o descartado, ya no vale. Si el
   usuario dice que no, Chrome lo vuelve a disparar mas adelante por su
   cuenta y los suscriptores se enteran por el camino de siempre. */
export async function pedir() {
  const evento = window.__eventoInstalacion;
  if (!evento) return false;

  evento.prompt();
  const { outcome } = await evento.userChoice;

  window.__eventoInstalacion = null;
  suscriptores.forEach((cb) => cb());

  return outcome === 'accepted';
}
