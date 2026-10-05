/* RED.JS — la única puerta a la red. Cada pedido tiene un tiempo máximo.

   ?red=off|lenta|intermitente|corta en la URL simula una red mala, sobre el
   mismo código que corre en producción. 'corta' deja que el servidor
   procese y pierde la respuesta: es la que prueba que reintentar no
   duplica. Un fallo simulado se ve igual que uno real (un TypeError). No
   sobrevive a una recarga, así que no se puede llegar a un evento con él
   puesto. */

const ESPERA_POR_DEFECTO = 10_000;

const MODOS = ['off', 'lenta', 'intermitente', 'corta'];

const modo = (() => {
  try {
    const pedido = new URLSearchParams(location.search).get('red');
    return MODOS.includes(pedido) ? pedido : null;
  } catch {
    return null;
  }
})();

export const modoDePrueba = () => modo;

let contadorDePedidos = 0;

const falloDeRed = () => new TypeError('Failed to fetch');

const dormir = (ms) => new Promise((listo) => setTimeout(listo, ms));

export async function pedir(ruta, { espera = ESPERA_POR_DEFECTO, ...opciones } = {}) {
  contadorDePedidos += 1;

  if (modo === 'off') throw falloDeRed();
  if (modo === 'lenta') await dormir(3000);
  if (modo === 'intermitente' && contadorDePedidos % 3 === 0) throw falloDeRed();

  const respuesta = await fetch(ruta, { ...opciones, signal: AbortSignal.timeout(espera) });

  if (modo === 'corta') throw falloDeRed();

  return respuesta;
}

export const esFalloDeRed = (err) =>
  err instanceof TypeError || err?.name === 'TimeoutError' || err?.name === 'AbortError';

export async function salud() {
  try {
    const respuesta = await pedir('/api/salud');
    if (!respuesta.ok) return null;
    return await respuesta.json();
  } catch {
    return null;
  }
}
