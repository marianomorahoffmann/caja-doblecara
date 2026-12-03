/* INSTALAR.JS — la oferta de instalar la PWA. El evento lo captura un
   script en index.html, que corre antes que este módulo. */

const suscriptores = new Set();

window.addEventListener('instalacion-disponible', () => {
  suscriptores.forEach((cb) => cb());
});

export function disponible() {
  return !!window.__eventoInstalacion;
}

// Safari no ofrece instalar desde la página: en iPhone se hace a mano.
export function iphoneSinInstalar() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalada = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  return ios && !instalada;
}

export const PASOS_IPHONE = 'En iPhone: botón Compartir → «Agregar a inicio».';

export function alCambiar(cb) {
  suscriptores.add(cb);
  return () => suscriptores.delete(cb);
}

export async function pedir() {
  const evento = window.__eventoInstalacion;
  if (!evento) return false;

  evento.prompt();
  const { outcome } = await evento.userChoice;

  window.__eventoInstalacion = null;
  suscriptores.forEach((cb) => cb());

  return outcome === 'accepted';
}
